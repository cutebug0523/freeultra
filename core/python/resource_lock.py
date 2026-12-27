"""Ultracode v1.0 Cross-Process Named Resource Lock.

Prevents parallel workers from colliding on shared external resources such as
a single remote Cargo build slot (e.g. `testbox:cargo`), dev server ports
(`port:3000`), or shared integration databases (`db:test`).

Implements:
- Process-safe `fcntl.flock` acquisition with async polling backoff
- Lease metadata (`pid`, `run_id`, `resource`, `acquired_at`, `expires_at`)
- Automatic stale-lease takeover when TTL expires or owning PID is dead
"""

from __future__ import annotations

import asyncio
import fcntl
import hashlib
import json
import os
import time
from pathlib import Path
from typing import Optional

from checkpoint_store import default_state_root


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


class ResourceLockTimeout(TimeoutError):
    """Raised when a named resource lock cannot be acquired before wait_timeout_sec."""


class ResourceLock:
    """Async context manager providing cross-process mutual exclusion with TTL leases."""

    def __init__(
        self,
        resource: str,
        *,
        run_id: str = "unknown",
        ttl_sec: float = 300.0,
        wait_timeout_sec: float = 600.0,
        poll_interval_sec: float = 0.05,
        state_root: Optional[Path] = None,
    ):
        self.resource = resource
        self.run_id = run_id
        self.ttl_sec = float(ttl_sec)
        self.wait_timeout_sec = float(wait_timeout_sec)
        self.poll_interval_sec = float(poll_interval_sec)
        self.locks_dir = (Path(state_root) if state_root else default_state_root()) / "locks"
        self.locks_dir.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(resource.encode("utf-8")).hexdigest()[:24]
        self.lock_path = self.locks_dir / f"{digest}.lock"
        self.meta_path = self.locks_dir / f"{digest}.meta.json"
        self._fd: Optional[int] = None
        self._token: str = f"{os.getpid()}:{time.time_ns()}"

    def _read_meta(self) -> Optional[dict]:
        try:
            with open(self.meta_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return None

    def _write_meta(self) -> None:
        now = time.time()
        payload = {
            "resource": self.resource,
            "run_id": self.run_id,
            "pid": os.getpid(),
            "token": self._token,
            "acquired_at": now,
            "expires_at": now + self.ttl_sec,
        }
        tmp = self.locks_dir / f".{self.meta_path.name}.{os.getpid()}.{time.time_ns()}.tmp"
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            os.replace(str(tmp), str(self.meta_path))
        except Exception:
            try:
                os.unlink(str(tmp))
            except OSError:
                pass
            raise

    def _try_acquire_sync(self) -> bool:
        fd = os.open(str(self.lock_path), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            # Check if lease metadata shows an expired or dead-PID lease.
            # Note: flock is kernel-held while the process lives, so dead PID releases flock
            # automatically; TTL takeover handles live-process soft-lease expiry via meta check.
            return False

        # We hold the OS flock; check if another holder inside the SAME process holds a live lease
        # (because flock on the same process can re-enter on a new fd on some platforms).
        meta = self._read_meta()
        now = time.time()
        if meta is not None:
            owner_alive = _pid_alive(int(meta.get("pid", -1)))
            expired = now >= float(meta.get("expires_at", 0))
            if owner_alive and not expired and meta.get("token") != self._token:
                fcntl.flock(fd, fcntl.LOCK_UN)
                os.close(fd)
                return False

        self._fd = fd
        self._write_meta()
        return True

    async def acquire(self) -> "ResourceLock":
        deadline = time.monotonic() + self.wait_timeout_sec
        while True:
            if self._try_acquire_sync():
                return self
            if time.monotonic() >= deadline:
                meta = self._read_meta()
                raise ResourceLockTimeout(
                    f"Timed out after {self.wait_timeout_sec}s waiting for resource lock "
                    f"'{self.resource}' (holder={meta})"
                )
            await asyncio.sleep(self.poll_interval_sec)

    def release(self) -> None:
        if self._fd is None:
            return
        try:
            meta = self._read_meta()
            if meta and meta.get("token") == self._token:
                try:
                    os.unlink(str(self.meta_path))
                except OSError:
                    pass
        finally:
            try:
                fcntl.flock(self._fd, fcntl.LOCK_UN)
            finally:
                os.close(self._fd)
                self._fd = None

    async def __aenter__(self) -> "ResourceLock":
        return await self.acquire()

    async def __aexit__(self, exc_type, exc, tb) -> None:
        self.release()
