# Ultracode v1.0 — Always-On Standing Orchestration Protocol

When Ultracode is enabled in Antigravity, follow `skills/ultracode/SKILL.md`:

- **Standing Opt-In**: Use `run_workflow` + `UltracodeHarness` (`core/python/ultracode_runtime.py`) for multi-file audits, research, design panels, and parallel migrations; avoid ad-hoc bare subagent loops or shell `sleep` polling.
- **Zero Vendor Caps**: Concurrency is controlled via `ULTRACODE_MAX_CONCURRENCY` (no 6/16 hard cap), nested sub-workflows are supported via `uc.child_workflow(...)`, and all models/providers work identically.
- **Anti-Loss Checkpointing**: Always pass deterministic `stage_id` + `unit_id` (and `worktree_dir` when managing worktrees) so `CheckpointStore` persists `journal.jsonl`, node checkpoints, and `rescued-patches/*.patch` across timeouts or disconnects.
- **Write Isolation & Resource Locks**: Write-mode `call_agent` requires isolated workspaces (`share`/`branch`) and `uc.resource_lock(...)` around shared build/test slots (e.g. `testbox:cargo`, `port:3000`).
- **Finishing Work & No Silent Caps**: Push past transient obstacles autonomously; preserve `PipelineOutcome` (`ok_items`, `filtered_items`, `failed_items`) and report all `coverage_gaps` faithfully.
