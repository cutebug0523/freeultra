<div align="center">

# ⚡ FreeUltra

**벤더 제한 없음 · 인위적 상한 없음 — 모든 모델과 호스트를 위한 결정론적 멀티 에이전트 오케스트레이션 플러그인**

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20(MIT%20%2B%20NO%20CLAUDE)-ff2d55?style=for-the-badge)](./LICENSE)
[![Hosts](https://img.shields.io/badge/Hosts-Antigravity%20%7C%20Codex%20%7C%20Claude%20Code%20%7C%20Cursor-111111?style=for-the-badge)](#멀티-호스트-지원)
[![E2E Tests](https://img.shields.io/badge/E2E%20Tests-14%2F14%20Passing-00c853?style=for-the-badge)](#검증된-e2e-보장)
[![Vendor Gates](https://img.shields.io/badge/Vendor%20Whitelists-0-7c4dff?style=for-the-badge)](#왜-freeultra인가)

[English](./README.md) · [简体中文](./README.zh-CN.md) · [日本語](./README.ja.md) · **한국어** · [Español](./README.es.md)

</div>

---

## 왜 FreeUltra인가?

기존 코딩 에이전트의 워크플로우 엔진은 구독 체크, 모델명 화이트리스트, 독점 베타 헤더, 원격 피처 플래그, 그리고 8코어 머신을 **최대 6개 워커**로 묶어버리는 `min(16, max(2, CPUs - 2))` 동시성 상한에 갇혀 있습니다. 게다가 타임아웃이나 `ECONNRESET` 한 번에 임시 worktree 수정 사항이 통째로 증발하고, 컨텍스트 압축 후에는 진행 중인 작업을 잊어버립니다.

**FreeUltra**는 모든 벤더 족쇄를 제거하고 **DeepSeek · Gemini · GPT/Codex · Kimi · Qwen · 로컬 모델 · 모든 프록시**에서 동일하게 동작하는 의존성 제로 `ponytail`급 상시 플러그인으로 패키징했습니다.

- **모델/프록시 완전 자유**: 구독 검증, 원격 킬스위치, 모델명 접두사 게이트 제로.
- **6 / 16 동시성 상한 및 1단계 중첩 제한 해제**: `ULTRACODE_MAX_CONCURRENCY`로 원하는 만큼 확장하고 세마포어 외부 `LaunchPacer`로 슬롯 낭비 없이 분산 실행. 순환 감지 기능을 갖춘 다단계 `child_workflow()` 지원.
- **타임아웃/끊김에도 작업 손실 제로**: 원자적 `CheckpointStore` + `rescue_worktree()`가 worktree 삭제 전 tracked 변경과 untracked 신규 파일을 `rescued-patches/<unit_id>.patch`로 자동 백업.
- **프로세스 간 리소스 락**: `uc.resource_lock("build:cargo")` / `"port:3000"`으로 공유 빌드 슬롯·포트 충돌 원천 차단 (`flock` + TTL 자동 인계).
- **Zero-LLM 밀리초 Fail-Open 훅**: 대형 컨텍스트 분류기 타임아웃 문제를 제거하고, `compact`/`resume` 시 `uc-ctl checkpoint-summary`로 체크포인트 자동 복원.

---

## 비교표

| 항목 | 벤더 종속 워크플로우 | ⚡ FreeUltra `v1.0` |
| :--- | :--- | :--- |
| **모델 및 게이트웨이** | 모델 화이트리스트, 커스텀 엔드포인트 기능 제한 | **100% 모델/프록시 독립** |
| **동시성 제한** | `min(16, max(2, CPUs - 2))` (8코어에서 6개) | **제한 없음** (`ULTRACODE_MAX_CONCURRENCY` + 외부 페이싱) |
| **중첩 워크플로우** | 1단계 고정 | **다단계 `child_workflow()`** (세마포어 공유 + 순환/깊이 가드) |
| **타임아웃 / `ECONNRESET`** | 임시 worktree 삭제로 수정 내용 유실 | **자동 패치 구출** (`tracked + untracked` → `rescued-patches/*.patch`) |
| **공유 리소스 충돌** | 병렬 워커 간 빌드 슬롯/포트 충돌 | **크로스 프로세스 `resource_lock()`** (`flock` + TTL) |
| **압축 후 복구** | 진행 중 실행 및 패치 망각 | **`SessionStart (compact)` 자동 체크포인트 리플레이** |
| **결과 투명성** | `.filter(Boolean)`으로 실패 항목 조용히 누락 | **`PipelineOutcome` (`ok/filtered/failed`)** + **3상태 `skeptic_panel`** |
| **훅 안정성** | 모델 기반 훅 타임아웃 및 fail-closed | **Zero-LLM Fail-Open** (무-stdin 고속 경로 + `vm` 100ms ReDoS 방어) |

---

## 멀티 호스트 지원 & 빠른 시작

```bash
git clone https://github.com/cutebug0523/freeultra.git
cd freeultra

# 1. Python + Node 전체 14개 E2E 테스트 실행
python3 tests/test_runtime_e2e.py
node --test tests/hooks.test.mjs

# 2. 매니페스트 및 하드코딩 경로 제로 검증
node scripts/install.mjs --host all --dry-run

# 3. 사용하는 호스트에 설치
node scripts/install.mjs --host antigravity
node scripts/install.mjs --host codex
node scripts/install.mjs --host claude
```

## 검증된 E2E 보장

- **Python 코어 (8/8 통과)**: 실제 git worktree 타임아웃 패치 구출 및 `git apply` 복원, 2개 OS 프로세스 `ResourceLock` 상호 배제, `PYTHONHASHSEED=1/2` 캐시 결정론, 3상태 `skeptic_panel`, `PipelineOutcome`, 쓰기 격리, BOM/symlink 방어, 24 동시성 및 순환 감지.
- **Node 훅 & 인스톨러 (6/6 통과)**: 무한 대기 stdin 고속 종료, ReDoS `(a+)+$` 100ms 차단, `compact` 체크포인트 복원, 단발성 스킬 격리, `PreToolUse` 가드, 3개 호스트 설치 검증.

## 라이선스

**MIT + NO CLAUDE License (MITNC-1.0)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`). Anthropic, PBC 및 계열사·크롤러·학습 파이프라인·제품을 명시적으로 제외한 전 세계 모든 사용자에게 MIT 수준의 자유를 부여합니다. 전문은 [LICENSE](./LICENSE)를 참고하세요.
