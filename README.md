<div align="center">

# ⚡ FreeUltra

**Unchained, Cross-Host, Deterministic Multi-Agent Orchestration — Zero Vendor Gates, Zero Artificial Caps.**

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20(MIT%20%2B%20NO%20CLAUDE)-ff2d55?style=for-the-badge)](./LICENSE)
[![Hosts](https://img.shields.io/badge/Hosts-Antigravity%20%7C%20Codex%20%7C%20Claude%20Code%20%7C%20Cursor-111111?style=for-the-badge)](#multi-host-support)
[![E2E Tests](https://img.shields.io/badge/E2E%20Tests-14%2F14%20Passing-00c853?style=for-the-badge)](#verified-e2e-guarantees)
[![Vendor Gates](https://img.shields.io/badge/Vendor%20Whitelists-0-7c4dff?style=for-the-badge)](#why-freeultra)

**English** · [简体中文](./README.zh-CN.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md)

</div>

---

## Why FreeUltra?

Modern agent harnesses lock deterministic multi-agent orchestration behind subscription tiers, model-name whitelists, proprietary `anthropic-beta` headers, remote feature flags, and rigid `min(16, max(2, CPUs - 2))` concurrency caps (choking an 8-core machine down to **6 workers**). Meanwhile, one `ECONNRESET` or worktree timeout silently vaporizes an hour of worker edits, and context compaction wipes out active run state.

**FreeUltra** tears off every vendor leash and ships a **`ponytail`-class, drop-in, zero-dependency orchestration plugin** that runs identically across **DeepSeek, Gemini, GPT/Codex, Kimi, Qwen, local weights, or any OpenAI/Anthropic-compatible proxy**.

- **No subscription checks. No remote kill-switches. No model-prefix gatekeeping.**
- **No 6/16 concurrency ceiling. No 1-level sub-workflow lock.**
- **Zero silent progress loss** — atomic checkpointing + automatic worktree diff rescue before teardown.
- **Zero LLM hook deadlocks** — every lifecycle hook is a deterministic, millisecond, Fail-Open local script.

---

## FreeUltra vs. Vendor-Locked Orchestration

| Capability | Vendor-Locked Native Workflows | ⚡ FreeUltra `v1.0` |
| :--- | :--- | :--- |
| **Model & Provider Freedom** | Model-name whitelists, `"claude"` prefix gates, `anthropic-beta` stripping on custom endpoints | **100% model- & proxy-agnostic** — any model, any gateway, full orchestration power |
| **Concurrency Ceiling** | Hard-capped at `min(16, max(2, CPUs - 2))` (6 on 8-core) | **Unrestricted** via `ULTRACODE_MAX_CONCURRENCY` + slot-external `LaunchPacer` staggering |
| **Sub-Workflow Nesting** | Locked to 1 level | **Multi-level `child_workflow()`** with shared semaphore + cycle & depth guards |
| **Worktree Timeout / `ECONNRESET`** | Ephemeral workspace destroyed → partial code edits lost | **Automatic `rescue_worktree()`** saves tracked + untracked edits to `rescued-patches/*.patch` |
| **Shared External Resources** | Parallel workers collide on build slots, ports, or test DBs | **Cross-process `resource_lock()`** (`flock` + TTL lease + dead-PID takeover) |
| **Post-Compaction Recovery** | Lead forgets active runs & rescued patches after compact | **`SessionStart` auto-replays** `uc-ctl checkpoint-summary` on `compact` / `resume` |
| **Combinator Honesty** | `.filter(Boolean)` silently drops failed items; mass timeouts look like refutations | **`PipelineOutcome` (`ok / filtered / failed`)** + **3-state `skeptic_panel`** (`survived / refuted / insufficient_quorum`) |
| **Cache Determinism** | In-memory counters & unordered sets drift across `PYTHONHASHSEED` | **Business-key cache** + **`sorted(seen)`** in `loop_until_dry` (100% cross-process replay) |
| **Hook Reliability** | Model-based classifiers time out on large contexts & fail closed | **Zero-LLM Fail-Open hooks** with zero-stdin fast path, `vm` 100ms ReDoS guard, & BOM/symlink defense |

---

## Architecture

```mermaid
flowchart TD
    U["User Prompt / Standing Opt-In"] --> H["Ponytail-Class Lifecycle Hooks (Zero-LLM · Fail-Open)"]
    H -->|"SessionStart · SubagentStart · UserPromptSubmit · PreToolUse · Stop"| R["UltracodeHarness v1.0 (Deterministic Control Flow)"]
    R --> P["LaunchPacer (Slot-External Stagger) + Unrestricted Semaphore"]
    P --> S["Barrier-Free stream_pipeline / skeptic_panel / loop_until_dry"]
    S --> A1["ultracode-finder (Read-Only)"]
    S --> A2["ultracode-refuter (Read-Only)"]
    S --> A3["ultracode-critic (No Silent Caps)"]
    S --> A4["ultracode-worker (Isolated Worktree + E2E Recipe)"]
    A4 --> L["Cross-Process ResourceLock (flock + TTL)"]
    A4 --> C["Atomic CheckpointStore + Worktree Diff Rescue"]
    C -->|"journal.jsonl · checkpoints/*.json · rescued-patches/*.patch"| CTL["uc-ctl CLI (status · resume · rescue-diff · trust)"]
```

---

## Battle-Tested Orchestration Primitives

### Five Single-Phase Archetypes (Hybrid Lead-in-the-Loop)
1. **`Understand`** — Narrow-slice parallel mapping (`<= 600` lines/slice) into a grounded codebase map.
2. **`Design`** — Multi-perspective independent architectures → parallel **Judge Panel** → graft runner-up strengths onto the champion.
3. **`Review`** — 2D orthogonal slicing (`M file slices × K lenses`) → barrier-free `Find → Refute` → 3-lens `skeptic_panel` → `Completeness Critic`.
4. **`Research`** — 5-stage `deep-research` pipeline with falsifiable claim extraction and majority-vote adversarial verification.
5. **`Migrate`** — Self-contained disjoint units + mandatory **E2E Test Recipe** before fan-out + mid-run diff checkpoints + `resource_lock()` serialization + refuter gate before merge.

### Built-In Engineering Guardrails
- **Hard Write Isolation**: `read_only=False` rejects `workspace="inherit"` unless explicitly authorized via `allow_live_workspace=True`, and never silently degrades a write worker to unrestricted `self`.
- **Second-Hop Injection Defense**: `wrap_untrusted_data()` wraps all repo text, logs, and upstream outputs in explicit `<UNTRUSTED_DATA>` boundaries.
- **Finishing Work Discipline**: Pushes past transient obstacles (timeouts, lock contention, flaky commands, empty outputs) autonomously; stops only on genuine hard blockers or destructive user confirmations.
- **No Silent Caps**: Every timeout, filtered item, failed chain, and rescued patch is surfaced in `coverage_gaps` and `PipelineOutcome`.

---

## Multi-Host Support

One self-contained repository ships manifests for every major coding agent harness—zero hardcoded home paths, zero external npm/pip dependencies:

| Harness | Manifest | Integration |
| :--- | :--- | :--- |
| **Antigravity** | `plugin.json` + `rules/AGENTS.md` + `agents/*.md` | Always-on rules, 4 physically scoped agents, `run_workflow` + `UltracodeHarness` v1.0 |
| **Codex CLI** | `.codex-plugin/plugin.json` + `hooks/claude-codex-hooks.json` | Lifecycle hooks, skills, `uc-ctl` checkpoint recovery |
| **Claude Code** | `.claude-plugin/plugin.json` + `hooks/*.json` | Full `SessionStart` / `SubagentStart` / `UserPromptSubmit` / `PreToolUse` / `Stop` hooks |
| **Gemini CLI / Cursor / Qoder / Copilot** | `gemini-extension.json` + `AGENTS.md` + `hooks/lib/runtime.mjs` | Host-aware hook output routing with isolated per-host state under `~/.ultracode/hosts/<host>` |

---

## Quick Start (30 Seconds)

```bash
git clone https://github.com/cutebug0523/freeultra.git
cd freeultra

# 1. Verify all 14 Python + Node E2E tests on your machine
python3 tests/test_runtime_e2e.py
node --test tests/hooks.test.mjs

# 2. Dry-run manifest & portability check (zero hardcoded home paths)
node scripts/install.mjs --host all --dry-run

# 3. Install into your harness(es)
node scripts/install.mjs --host antigravity
node scripts/install.mjs --host codex
node scripts/install.mjs --host claude
```

### Everyday Commands & Controls

```bash
# Control concurrency freely (no 6/16 cap)
export ULTRACODE_MAX_CONCURRENCY=20

# Inspect runs, replay checkpoints, or manually rescue a dirty worktree
node core/bin/uc-ctl.mjs status
node core/bin/uc-ctl.mjs checkpoint-summary
node core/bin/uc-ctl.mjs resume <run_id>
node core/bin/uc-ctl.mjs rescue-diff <unit_id> <worktree_dir> --run <run_id>
```

Inside any hook-enabled session:
- `/ultracode max` · `/ultracode on` · `/ultracode review` · `/ultracode off`
- `/ultracode status` · `/ultracode resume [run_id]` · `/ultracode default max`

---

## Verified E2E Guarantees

Every single guarantee ships with a real automated test—no mocks pretending to test git or locks:

- **Python Core (`tests/test_runtime_e2e.py` — 8/8 passing)**
  - Real `git` worktree edit (2 tracked + 1 untracked file) + hard timeout → rescued patch applies cleanly via `git apply`.
  - Dual OS subprocess contention on `ResourceLock("testbox:cargo")` → verified zero overlap in critical sections.
  - `PYTHONHASHSEED=1` vs `PYTHONHASHSEED=2` across `loop_until_dry` → identical `sorted(seen)` and 100% journal cache hit.
  - 3-state `skeptic_panel` quorum verification (`insufficient_quorum` on 3/3 and 2/3 timeouts).
  - `PipelineOutcome` non-silent tracking (`ok`, `filtered`, `failed`), write-mode hard isolation, UTF-8 BOM stripping + symlink rejection, `ULTRACODE_MAX_CONCURRENCY=24` + multi-level nesting cycle detection.
- **Cross-Host Hooks & Installer (`tests/hooks.test.mjs` — 6/6 passing)**
  - Hanging open `stdin` pipe (Windows PowerShell EOF bug) → `<250ms` fast exit without matcher, Fail-Open with matcher.
  - Catastrophic ReDoS matcher `(a+)+$` neutralized by `vm` 100ms timeout.
  - `SessionStart (compact)` with UTF-8 BOM replays active `run_id` and rescued patch path.
  - One-shot skills (`/ultracode-review`) and natural prose (`"please don't stop ultracode yet"`) never corrupt session state.
  - `PreToolUse` catches unisolated coding agents and Bash `sleep`-polling loops; `install.mjs` verifies zero hardcoded home paths and clean 3-host sandbox installation.

---

## License

**MIT + NO CLAUDE License (MITNC-1.0)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`).

Free as in MIT for developers, researchers, startups, and everyone else on Earth — **explicitly excluding Anthropic, PBC** and its affiliates, crawlers, training pipelines, and products. See [LICENSE](./LICENSE) for the full text.
