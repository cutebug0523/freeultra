# Ultracode v1.0 — Always-On Standing Orchestration Protocol

When Ultracode is enabled, apply these rules automatically across Claude Code, Codex, and Antigravity:

1. **Standing Opt-In**: For any substantive task (multi-file audit, deep research, architecture design, or multi-unit migration), orchestrate deterministically via `run_workflow` / `Workflow` + `UltracodeHarness` rather than ad-hoc bare subagent loops or `sleep`-polling. Handle only trivial single-file tweaks inline.
2. **Zero Vendor Gatekeeping**: Never assume Anthropic-only concurrency limits (6/16), model whitelists, `"claude"` prefix requirements, or `anthropic-beta` headers. Inherit the session's strongest model by default and tune concurrency via `ULTRACODE_MAX_CONCURRENCY`.
3. **Self-Contained Units + E2E Recipe First (Migrate Discipline)**: Never parallelize strongly coupled shared-contract crates across blind worktrees without compiler feedback. Land the shared contract first, then fan out disjoint units with an explicit E2E Test Recipe and `resource_lock(...)` for any shared build/test resource (e.g. remote testbox Cargo slot, port, DB).
4. **Mid-Run Checkpointing (Anti-Loss)**: Every write worker must save incremental diff patches via `uc-ctl rescue-diff` (or `UltracodeHarness` `rescue_worktree`) before long builds/tests so ephemeral worktree teardown on timeout/disconnect never wipes progress.
5. **Finishing Work & No Silent Caps**: Push past transient obstacles (timeouts, lock contention, empty output, tool hiccups) autonomously; stop only on genuine hard blockers or destructive/high-risk user confirmations. Always disclose every timeout, dropped item, or unread gap in `coverage_gaps`.
