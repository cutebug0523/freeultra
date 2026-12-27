"""Ultracode v1.0 Atomic Checkpoint Store & Worktree Diff Rescue.

Solves two fatal orchestration failure modes exposed in PR #256 & v0.3.0:
1. Ephemeral worktree destruction on timeout/ECONNRESET wiping partial code edits.
2. Unsynchronized/symlink-vulnerable journal writes and PYTHONHASHSEED cache misses.

Storage layout (isolated by project_hash + session_id + run_id):
  <state_root>/runs/<project_hash>/<session_id>/<run_id>/
    ├── manifest.json
    ├── journal.jsonl
    ├── checkpoints/<stage_id>__<unit_id>.json
    └── rescued-patches/<unit_id>.patch
"""

from __future__ import annotations

import errno
import fcntl
import hashlib
import json
import os
import secrets
import subprocess
import time
from pathlib import Path
from typing import Any, Dict, List, Optional


def default_state_root() -> Path:
    env_root = os.environ.get("ULTRACODE_STATE_DIR", "").strip()
    if env_root:
        return Path(env_root).expanduser()
    return Path.home() / ".ultracode"


def project_hash(project_dir: Optional[str] = None) -> str:
    raw = project_dir or os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
    norm = os.path.normpath(os.path.abspath(raw))
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


def _ensure_no_symlink_components(path: Path, root: Path) -> None:
    """Reject symlinks at target or any intermediate component under root."""
    root_real = os.path.realpath(str(root))
    cur = root
    rel = path.relative_to(root)
    for part in rel.parts:
        cur = cur / part
        if os.path.islink(str(cur)):
            raise RuntimeError(f"Refusing symlink path component: {cur}")
    parent = path.parent
    if parent.exists():
        parent_real = os.path.realpath(str(parent))
        if parent_real != root_real and not parent_real.startswith(root_real + os.sep):
            raise RuntimeError(f"Path escapes checkpoint root: {path}")


def _atomic_write_bytes(path: Path, data: bytes, root: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _ensure_no_symlink_components(path, root)
    tmp_name = f".{path.name}.{os.getpid()}.{secrets.token_hex(6)}.tmp"
    tmp_path = path.parent / tmp_name
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    fd = os.open(str(tmp_path), flags, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(str(tmp_path), str(path))
    except Exception:
        try:
            os.unlink(str(tmp_path))
        except OSError:
            pass
        raise


def _safe_read_text(path: Path, root: Path) -> Optional[str]:
    if not path.exists() and not os.path.islink(str(path)):
        return None
    _ensure_no_symlink_components(path, root)
    flags = os.O_RDONLY
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    try:
        fd = os.open(str(path), flags)
    except OSError as e:
        if e.errno == errno.ELOOP:
            raise RuntimeError(f"Refusing symlink read: {path}") from e
        if e.errno == errno.ENOENT:
            return None
        raise
    with os.fdopen(fd, "rb") as f:
        raw = f.read()
    text = raw.decode("utf-8", errors="replace")
    if text.startswith("\ufeff"):
        text = text[1:]
    return text


def _safe_key_segment(name: str) -> str:
    cleaned = "".join(c if (c.isalnum() or c in "-_.") else "_" for c in str(name))
    return cleaned[:96] or "item"


class CheckpointStore:
    """Process-safe, symlink-safe checkpoint & patch-rescue store."""

    def __init__(
        self,
        *,
        run_id: str,
        project_dir: Optional[str] = None,
        session_id: Optional[str] = None,
        state_root: Optional[Path] = None,
        user_goal: str = "",
    ):
        self.state_root = Path(state_root) if state_root else default_state_root()
        self.state_root.mkdir(parents=True, exist_ok=True)
        self.proj_hash = project_hash(project_dir)
        self.session_id = _safe_key_segment(
            session_id or os.environ.get("ULTRACODE_SESSION_ID") or "default"
        )
        self.run_id = _safe_key_segment(run_id)
        self.run_dir = (
            self.state_root / "runs" / self.proj_hash / self.session_id / self.run_id
        )
        self.checkpoints_dir = self.run_dir / "checkpoints"
        self.patches_dir = self.run_dir / "rescued-patches"
        self.journal_path = self.run_dir / "journal.jsonl"
        self.manifest_path = self.run_dir / "manifest.json"
        self._lock_path = self.run_dir / ".journal.lock"

        self.run_dir.mkdir(parents=True, exist_ok=True)
        self.checkpoints_dir.mkdir(parents=True, exist_ok=True)
        self.patches_dir.mkdir(parents=True, exist_ok=True)
        _ensure_no_symlink_components(self.run_dir, self.state_root)

        if not self.manifest_path.exists():
            self.write_manifest(
                {
                    "run_id": self.run_id,
                    "project_hash": self.proj_hash,
                    "project_dir": os.path.abspath(project_dir or os.getcwd()),
                    "session_id": self.session_id,
                    "user_goal": user_goal,
                    "status": "running",
                    "created_at": time.time(),
                    "updated_at": time.time(),
                }
            )

    def write_manifest(self, data: Dict[str, Any]) -> None:
        data["updated_at"] = time.time()
        payload = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
        _atomic_write_bytes(self.manifest_path, payload, self.state_root)

    def read_manifest(self) -> Dict[str, Any]:
        txt = _safe_read_text(self.manifest_path, self.state_root)
        if not txt:
            return {}
        return json.loads(txt)

    def update_status(self, status: str, extra: Optional[Dict[str, Any]] = None) -> None:
        m = self.read_manifest()
        m["status"] = status
        if extra:
            m.update(extra)
        self.write_manifest(m)

    def append_journal(self, record: Dict[str, Any]) -> None:
        _ensure_no_symlink_components(self.journal_path, self.state_root)
        line = (json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")
        lock_fd = os.open(str(self._lock_path), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_EX)
            flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND
            if hasattr(os, "O_NOFOLLOW"):
                flags |= os.O_NOFOLLOW
            fd = os.open(str(self.journal_path), flags, 0o600)
            try:
                os.write(fd, line)
                os.fsync(fd)
            finally:
                os.close(fd)
        finally:
            fcntl.flock(lock_fd, fcntl.LOCK_UN)
            os.close(lock_fd)

    def load_journal_cache(self) -> Dict[str, Any]:
        txt = _safe_read_text(self.journal_path, self.state_root)
        cache: Dict[str, Any] = {}
        if not txt:
            return cache
        for raw in txt.splitlines():
            raw = raw.strip()
            if not raw:
                continue
            try:
                rec = json.loads(raw)
            except Exception:
                continue
            if rec.get("status") == "ok" and "key" in rec:
                cache[rec["key"]] = rec.get("result")
        return cache

    def save_checkpoint(self, stage_id: str, unit_id: str, payload: Any) -> Path:
        fname = f"{_safe_key_segment(stage_id)}__{_safe_key_segment(unit_id)}.json"
        cp_path = self.checkpoints_dir / fname
        record = {
            "stage_id": stage_id,
            "unit_id": unit_id,
            "saved_at": time.time(),
            "payload": payload,
        }
        _atomic_write_bytes(
            cp_path,
            json.dumps(record, ensure_ascii=False, indent=2).encode("utf-8"),
            self.state_root,
        )
        return cp_path

    def load_checkpoint(self, stage_id: str, unit_id: str) -> Optional[Dict[str, Any]]:
        fname = f"{_safe_key_segment(stage_id)}__{_safe_key_segment(unit_id)}.json"
        cp_path = self.checkpoints_dir / fname
        txt = _safe_read_text(cp_path, self.state_root)
        if not txt:
            return None
        return json.loads(txt)

    def list_checkpoints(self) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        if not self.checkpoints_dir.exists():
            return items
        for p in sorted(self.checkpoints_dir.glob("*.json")):
            txt = _safe_read_text(p, self.state_root)
            if txt:
                try:
                    items.append(json.loads(txt))
                except Exception:
                    continue
        return items

    def rescue_worktree(self, unit_id: str, worktree_dir: str) -> Optional[Dict[str, Any]]:
        """Snapshot tracked diff + untracked files from a git worktree before destruction.

        Returns metadata dict with patch_path, changed_files, untracked_files, or None if clean/not git.
        """
        wt = Path(worktree_dir)
        if not wt.exists():
            return None

        def _git(*git_args: str) -> subprocess.CompletedProcess:
            return subprocess.run(
                ["git", "-C", str(wt), *git_args],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )

        status = _git("status", "--porcelain")
        if status.returncode != 0:
            return None
        dirty_lines = [ln for ln in status.stdout.splitlines() if ln.strip()]
        if not dirty_lines:
            return None

        tracked_diff = _git("diff", "HEAD").stdout
        untracked_proc = _git("ls-files", "--others", "--exclude-standard")
        untracked_files = [f.strip() for f in untracked_proc.stdout.splitlines() if f.strip()]

        # Synthesize git-apply compatible unified diff for untracked text files via git diff --no-index
        untracked_patches: List[str] = []
        for rel_file in untracked_files:
            abs_file = wt / rel_file
            if not abs_file.is_file() or os.path.islink(str(abs_file)):
                continue
            # Use /dev/null diff inside worktree so paths stay relative
            p_diff = subprocess.run(
                ["git", "-C", str(wt), "diff", "--no-index", "--", "/dev/null", rel_file],
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            # git diff --no-index exits 1 when differences exist
            if p_diff.stdout:
                untracked_patches.append(p_diff.stdout)

        combined = tracked_diff
        if untracked_patches:
            if combined and not combined.endswith("\n"):
                combined += "\n"
            combined += "\n".join(untracked_patches)

        if not combined.strip():
            return None

        patch_path = self.patches_dir / f"{_safe_key_segment(unit_id)}.patch"
        _atomic_write_bytes(patch_path, combined.encode("utf-8"), self.state_root)

        meta = {
            "unit_id": unit_id,
            "worktree_dir": str(wt),
            "patch_path": str(patch_path),
            "patch_bytes": len(combined.encode("utf-8")),
            "status_lines": dirty_lines,
            "untracked_files": untracked_files,
            "rescued_at": time.time(),
        }
        self.save_checkpoint("rescued_worktree", unit_id, meta)
        return meta
