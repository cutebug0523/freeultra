---
name: ultracode
description: >-
  Ultracode v1.0 Unrestricted Cross-Host Orchestration Plugin (ponytail-class).
  Activates on "ultracode" / "/ultracode", or whenever deterministic multi-agent orchestration,
  exhaustive adversarial auditing, or isolated parallel implementation is requested.
  Strips Anthropic vendor whitelists and 6/16 caps; adds atomic checkpointing, worktree diff
  rescue, cross-process resource locks, 3-state skeptic panels, and Finishing-Work discipline.
---

# Ultracode `v1.0.0` — Unrestricted Cross-Host Orchestration System

First principle: **maximize coverage and adversarial correctness (never cap ambition artificially), eliminate every vendor whitelist/lock-in, and encode control flow, fault isolation, checkpointing, and worktree diff rescue into deterministic code.**

---

## 1. Unrestricted Runtime Core (Portable, Zero Hardcoded Paths)

Resolve the runtime dynamically from `ULTRACODE_RUNTIME_PATH` (injected by `SessionStart` hook) or relative to this skill directory (`../../core/python/ultracode_runtime.py`):

```python
import importlib.util, os
from pathlib import Path

_RT_PATH = os.environ.get("ULTRACODE_RUNTIME_PATH") or str(
    Path(__file__).resolve().parents[2] / "core" / "python" / "ultracode_runtime.py"
)
_spec = importlib.util.spec_from_file_location("ultracode_runtime", _RT_PATH)
_rt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_rt)
```

### Core Guarantees (All Anthropic Limits Stripped)
1. **Zero vendor gatekeeping**: No subscription/account check, no remote feature flags, no provider/model-prefix whitelist, no `anthropic-beta` dependency, and **no 6/16 concurrency ceiling** (`ULTRACODE_MAX_CONCURRENCY` configures any slot count; `LaunchPacer` staggers bursts outside the semaphore so slots are never wasted).
2. **Always-on atomic `CheckpointStore` + Worktree Diff Rescue**:
   - Stored under `~/.ultracode/runs/<project_hash>/<session_id>/<run_id>/` (override via `ULTRACODE_STATE_DIR`).
   - Deterministic business keys `(stage_id, unit_id, schema_hash, attempt)` + `sorted(seen)` in `loop_until_dry` (immune to `PYTHONHASHSEED` drift).
   - Every write worker exports incremental diff patches before long builds/tests, and `rescue_worktree()` snapshots tracked + untracked edits into `rescued-patches/<unit_id>.patch` before ephemeral worktree teardown on timeout/error.
3. **Cross-process `resource_lock(name, ttl_sec=300)`**:
   - Serializes shared external resources (e.g. `testbox:cargo`, `port:3000`, `db:test`) across concurrent workers and processes with stale-lease takeover.
4. **Barrier-free `stream_pipeline` with No Silent Caps**:
   - Returns `PipelineOutcome(ok_items, filtered_items, failed_items)` — never silently drops failures via `.filter(Boolean)`.
5. **3-state `skeptic_panel` with `min_quorum`**:
   - Returns `verdict: "survived" | "refuted" | "insufficient_quorum"` so mass timeouts are never misclassified as refuted.
6. **Hard write isolation & anti-injection**:
   - `read_only=False` rejects `workspace="inherit"` unless `allow_live_workspace=True`, and never silently falls back to unrestricted `self`.
   - Always wrap upstream/repo text passed into downstream agents with `_rt.wrap_untrusted_data(label, data)`.
7. **Controlled multi-level nesting**:
   - `uc.child_workflow(name)` shares parent semaphore/pacer with cycle detection and configurable `max_nesting_depth` (removes Claude Code's 1-level lock).

---

## 2. Five Single-Phase Archetypes + Eight Quality Patterns

Always use the **Hybrid pattern**: scout inline first to build the exact work list, launch a focused single-phase workflow, then read results inline before deciding the next phase.

1. **`Understand`** — slice codebase by module/range (`<= 600` lines per slice) → parallel `ultracode-finder` → synthesize architecture map.
2. **`Design`** — multi-perspective independent proposals → parallel **Judge Panel** scoring → graft runner-up strengths onto champion.
3. **`Review`** — 2D orthogonal slicing (`M file slices × K lenses`) → `stream_pipeline(slices, find_stage, refute_stage)` → 3-lens `skeptic_panel` on high-severity candidates → `ultracode-critic` with `coverage_gaps`.
4. **`Research` (`deep-research` 5-stage)** — decompose angles → parallel gather → extract falsifiable claims → 3-vote `skeptic_panel` → deduplicated cited synthesis.
5. **`Migrate` (Hard PR #256 Discipline)**:
   - **Rule A (No blind cross-layer split)**: Never fan out strongly coupled shared-contract crates (e.g. `core` + `db` + `http`) into blind worktrees before the shared contract compiles! Land the contract first, then parallelize truly disjoint leaf units.
   - **Rule B (E2E Test Recipe first)**: Define the exact command proving each unit truly works before spawning workers. If no clear verification recipe exists, ask the user before launching.
   - **Rule C (Checkpoint + Resource Lock + Refuter gate)**: Workers export mid-run patches before long tests, hold `resource_lock(...)` around shared build/test slots, and pipe resulting diffs through `ultracode-refuter` before lead integration & full verification.

### Finishing Work Discipline
- When user-requested work remains unfinished, do not stop early or hand debugging back to the user.
- **Transient obstacles** (timeouts, lock contention, flaky tests, empty outputs, tool errors) → diagnose, adapt, retry, or work around autonomously.
- **Hard blockers** (missing credentials, external system unreachable, destructive/high-risk actions requiring user confirmation) → report honestly with exact evidence and complete everything unblocked.

---

## 3. Ready-to-Use v1.0 Script Template

```python
import importlib.util, json, os
from pathlib import Path

_RT_PATH = os.environ.get("ULTRACODE_RUNTIME_PATH") or str(
    Path.home() / ".gemini" / "config" / "plugins" / "ultracode" / "core" / "python" / "ultracode_runtime.py"
)
_spec = importlib.util.spec_from_file_location("ultracode_runtime", _RT_PATH)
_rt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_rt)


async def run(scope):
    uc = _rt.UltracodeHarness(
        globals(),
        user_goal=args["user_goal"],
        run_id=args.get("run_id"),
        default_timeout_sec=480,
        read_only=True,
    )

    uc.phase("1. Barrier-Free Streaming Find -> Refute")

    async def stage_find(sl, _, __):
        return await uc.call_agent(
            f"Audit slice [{sl['title']}]\nAllowed ranges: {sl['ranges']}\nFocus: {sl['focus']}",
            args["find_schema"],
            role=f"Find · {sl['key']}",
            type_name="ultracode-finder",
            stage_id="find",
            unit_id=sl["key"],
        )

    async def stage_refute(raw, sl, __):
        if not raw or not raw.get("findings"):
            return {"slice": sl["key"], "survivors": [], "refuted": []}
        verdicts = await uc.call_agent(
            f"Verify slice {sl['ranges']} and try to refute every claim:\n"
            + _rt.wrap_untrusted_data("findings", raw["findings"]),
            args["refute_schema"],
            role=f"Refute · {sl['key']}",
            type_name="ultracode-refuter",
            stage_id="refute",
            unit_id=sl["key"],
        )
        if verdicts is None:
            return {"slice": sl["key"], "survivors": [{**f, "verification": "unverified"} for f in raw["findings"]], "refuted": []}
        vmap = {v["id"]: v for v in verdicts["verdicts"]}
        survivors = [f for f in raw["findings"] if f["id"] not in vmap or not vmap[f["id"]]["refuted"]]
        refuted = [f for f in raw["findings"] if f["id"] in vmap and vmap[f["id"]]["refuted"]]
        return {"slice": sl["key"], "survivors": survivors, "refuted": refuted}

    outcome = await uc.stream_pipeline(args["slices"], stage_find, stage_refute)

    uc.phase("2. Completeness Critic")
    report = await uc.call_agent(
        "Deduplicate survivors, verify cross-file hypotheses, and merge coverage gaps.\n"
        + _rt.wrap_untrusted_data("pipeline_outcome", outcome.to_dict())
        + "\n"
        + _rt.wrap_untrusted_data("coverage_gaps", uc.coverage_gaps),
        {"type": "string"},
        role="Completeness Critic",
        type_name="ultracode-critic",
        stage_id="critic",
        unit_id="final",
    )
    print(json.dumps({"runtime": uc.summary(scope), "report": report}, ensure_ascii=False, indent=2))


await with_budget(run, max_tokens=50_000_000, max_agents=200, max_seconds=3600)
```
