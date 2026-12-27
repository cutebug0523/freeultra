# FreeUltra (`ultracode` v1.0)

> Unrestricted, cross-host, `ponytail`-style deterministic multi-agent orchestration plugin for **Antigravity / Codex / Claude Code** — with zero vendor whitelists, zero 6/16 concurrency ceilings, atomic checkpointing, worktree diff rescue, and cross-process resource locks.

**License:** `MIT + NO CLAUDE License (MITNC-1.0)` (`LicenseRef-MITNC-1.0`) — see [LICENSE](./LICENSE).

---

## Why FreeUltra?

First-party coding agent harnesses often gate deterministic workflow orchestration behind subscription checks, model-name whitelists, proprietary beta headers, or rigid `min(16, max(2, CPUs-2))` concurrency caps (choking 8-core machines to 6 workers), while silently discarding ephemeral worktree edits on timeout or `ECONNRESET`.

**FreeUltra** packages the full deterministic multi-agent orchestration stack as a self-contained, model-agnostic plugin:

- **Zero vendor gatekeeping**: Works identically across DeepSeek, Gemini, GPT/Codex, Kimi, Qwen, local models, or custom proxies. No subscription gates, no remote feature flags, no `"claude"` model-prefix requirements, no `anthropic-beta` dependency.
- **Unrestricted concurrency + smart pacing**: Set any slot count via `ULTRACODE_MAX_CONCURRENCY`; `LaunchPacer` staggers bursts outside the semaphore so slots are never wasted. Multi-level nested workflows via `child_workflow()` with cycle & depth guards.
- **Anti-loss atomic checkpointing & worktree diff rescue** (`core/python/checkpoint_store.py`): Stores `manifest.json`, `journal.jsonl`, node checkpoints, and `rescued-patches/<unit_id>.patch` under `~/.ultracode/runs/<project_hash>/<session_id>/<run_id>/`. Automatically snapshots tracked + untracked edits before ephemeral worktree teardown on timeout/disconnect.
- **Cross-process named resource locks** (`core/python/resource_lock.py`): `async with uc.resource_lock("build:cargo")` / `"port:3000"` serializes shared external resources across parallel workers with `flock` + stale-lease takeover.
- **Hardened combinators & write isolation** (`core/python/ultracode_runtime.py`):
  - Barrier-free `stream_pipeline` returning `PipelineOutcome(ok_items, filtered_items, failed_items)` (**No Silent Caps**).
  - 3-state `skeptic_panel` (`survived | refuted | insufficient_quorum`) with `min_quorum`.
  - Deterministic `loop_until_dry` using `sorted(seen)` (immune to `PYTHONHASHSEED` drift).
  - Hard write isolation (`read_only=False` rejects `workspace="inherit"` unless `allow_live_workspace=True`) and `wrap_untrusted_data()` DATA boundaries.
- **Always-on `ponytail`-style lifecycle hooks** (`hooks/`):
  - `SessionStart`: Single-source `SKILL.md` injection + post-compact checkpoint replay via `uc-ctl checkpoint-summary`.
  - `SubagentStart`: Zero-stdin fast path + `vm` 100ms ReDoS guard + Fail-Open contract injection.
  - `UserPromptSubmit`: `/ultracode [on|max|review|off|status|resume|default]`, isolated from one-shot skills and natural prose.
  - `PreToolUse` & `Stop`: Zero-LLM millisecond guardrails against unisolated coding subagents, shell `sleep`-polling loops, and premature stops (`# Finishing work`).

---

## Directory Layout

```text
freeultra/
├── .claude-plugin/plugin.json       # Claude Code plugin manifest
├── .codex-plugin/plugin.json        # Codex CLI plugin manifest
├── plugin.json                      # Antigravity plugin manifest
├── gemini-extension.json            # Gemini CLI extension manifest
├── AGENTS.md / rules/AGENTS.md      # Always-on standing orchestration rules
├── core/
│   ├── python/
│   │   ├── checkpoint_store.py      # Atomic store + worktree diff rescue
│   │   ├── resource_lock.py         # Cross-process flock + TTL lease lock
│   │   └── ultracode_runtime.py     # Unrestricted UltracodeHarness v1.0
│   └── bin/uc-ctl.mjs               # Local CLI (status/resume/rescue-diff/trust)
├── hooks/                           # Multi-host lifecycle hooks (Fail-Open)
├── agents/                          # 4 scoped agents (finder/refuter/critic/worker)
├── skills/ultracode/SKILL.md        # Single source of truth orchestration guide
├── scripts/install.mjs              # Cross-host installer & validator
└── tests/                           # Python runtime E2E + Node hooks E2E (14/14)
```

---

## Install

```bash
git clone https://github.com/cutebug0523/freeultra.git
cd freeultra

# Validate manifests & zero hardcoded paths (dry run)
node scripts/install.mjs --host all --dry-run

# Install into your harness(es)
node scripts/install.mjs --host antigravity
node scripts/install.mjs --host codex
node scripts/install.mjs --host claude
```

## Verify (Unit + E2E)

```bash
python3 tests/test_runtime_e2e.py
node --test tests/hooks.test.mjs
```

## License

Licensed under the **MIT + NO CLAUDE License (MITNC-1.0)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`). See [LICENSE](./LICENSE) for full terms.
