<div align="center">

# ⚡ FreeUltra

**Orquestación Multi-Agente Determinista y Multi-Host — Sin Listas Blancas de Proveedores, Sin Límites Artificiales.**

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20(MIT%20%2B%20NO%20CLAUDE)-ff2d55?style=for-the-badge)](./LICENSE)
[![Hosts](https://img.shields.io/badge/Hosts-Antigravity%20%7C%20Codex%20%7C%20Claude%20Code%20%7C%20Cursor-111111?style=for-the-badge)](#soporte-multi-host)
[![E2E Tests](https://img.shields.io/badge/E2E%20Tests-14%2F14%20Passing-00c853?style=for-the-badge)](#garantías-e2e-verificadas)
[![Vendor Gates](https://img.shields.io/badge/Vendor%20Whitelists-0-7c4dff?style=for-the-badge)](#por-qué-freeultra)

[English](./README.md) · [简体中文](./README.zh-CN.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · **Español**

</div>

---

## ¿Por qué FreeUltra?

Los flujos multi-agente propietarios suelen estar bloqueados tras suscripciones, listas blancas de nombres de modelos, encabezados beta exclusivos, interruptores remotos y topes rígidos de concurrencia `min(16, max(2, CPUs - 2))` (limitando una máquina de 8 núcleos a **6 workers**). Además, un solo timeout o `ECONNRESET` destruye el worktree temporal y borra horas de trabajo, mientras que la compactación de contexto provoca amnesia inmediata.

**FreeUltra** elimina todas esas ataduras y entrega un **plugin permanente estilo `ponytail`, sin dependencias externas y listo para usar** que funciona igual en **DeepSeek, Gemini, GPT/Codex, Kimi, Qwen, modelos locales o cualquier proxy compatible**.

- **Cero bloqueo de proveedor**: Sin validaciones de suscripción, sin kill-switches remotos y sin prefijos de modelo obligatorios.
- **Sin tope de 6/16 ni bloqueo de 1 nivel**: Configura cualquier concurrencia con `ULTRACODE_MAX_CONCURRENCY` + `LaunchPacer` fuera del semáforo, y anida sub-workflows con `child_workflow()` (detección de ciclos incluida).
- **Cero pérdida de código ante timeout o `ECONNRESET`**: `CheckpointStore` atómico + `rescue_worktree()` guarda cambios tracked y archivos untracked en `rescued-patches/<unit_id>.patch` antes de destruir el worktree.
- **Bloqueo de recursos entre procesos**: `uc.resource_lock("build:cargo")` / `"port:3000"` mediante `flock` + TTL con recuperación automática ante procesos caídos.
- **Hooks Fail-Open en milisegundos sin LLM**: Cero cuelgues por clasificadores lentos; `SessionStart (compact)` reproduce automáticamente los checkpoints activos con `uc-ctl checkpoint-summary`.

---

## Comparativa

| Capacidad | Workflows Propietarios | ⚡ FreeUltra `v1.0` |
| :--- | :--- | :--- |
| **Modelos y Proxies** | Listas blancas y recorte de funciones en endpoints externos | **100% agnóstico de modelo y proxy** |
| **Límite de Concurrencia** | `min(16, max(2, CPUs - 2))` (6 en 8 núcleos) | **Sin límite rígido** (`ULTRACODE_MAX_CONCURRENCY` + pacing externo) |
| **Anidación** | Máximo 1 nivel | **Multi-nivel `child_workflow()`** con semáforo compartido y guardas |
| **Timeout / `ECONNRESET`** | El worktree efímero se borra y se pierde el trabajo | **Rescate automático** (`tracked + untracked` → `rescued-patches/*.patch`) |
| **Recursos Compartidos** | Colisiones en compiladores, puertos o bases de datos | **`resource_lock()` entre procesos** (`flock` + TTL) |
| **Tras Compactación** | Se olvida el estado y los parches pendientes | **`SessionStart (compact)` restaura el resumen de checkpoints** |
| **Transparencia** | `.filter(Boolean)` oculta fallos silenciosamente | **`PipelineOutcome` (`ok/filtered/failed`)** + **`skeptic_panel` de 3 estados** |
| **Fiabilidad de Hooks** | Clasificadores LLM lentos con fail-closed | **Hooks locales Fail-Open** (ruta rápida sin stdin + defensa ReDoS 100ms) |

---

## Soporte Multi-Host e Inicio Rápido

```bash
git clone https://github.com/cutebug0523/freeultra.git
cd freeultra

# 1. Ejecutar las 14 pruebas E2E reales (Python + Node)
python3 tests/test_runtime_e2e.py
node --test tests/hooks.test.mjs

# 2. Verificar manifiestos y cero rutas locales hardcodeadas
node scripts/install.mjs --host all --dry-run

# 3. Instalar en tus herramientas
node scripts/install.mjs --host antigravity
node scripts/install.mjs --host codex
node scripts/install.mjs --host claude
```

## Garantías E2E Verificadas

- **Núcleo Python (8/8 OK)**: Rescate real de parches git (tracked + untracked) tras timeout + `git apply`, exclusión mutua entre 2 procesos SO en `ResourceLock`, determinismo `PYTHONHASHSEED=1/2`, `skeptic_panel` de 3 estados, `PipelineOutcome`, aislamiento de escritura, limpieza BOM / rechazo de symlinks, concurrencia 24 y detección de ciclos.
- **Hooks e Instalador Node (6/6 OK)**: Salida rápida con stdin colgado, defensa ReDoS `(a+)+$` en `vm` 100ms, recuperación de checkpoints tras `compact`, aislamiento de skills puntuales, guardas `PreToolUse` e instalación sandbox para los 3 hosts.

## Licencia

**MIT + NO CLAUDE License (MITNC-1.0)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`). Libre al estilo MIT para todo el mundo, **excluyendo expresamente a Anthropic, PBC** y sus afiliados, crawlers, pipelines de entrenamiento y productos. Consulta [LICENSE](./LICENSE).
