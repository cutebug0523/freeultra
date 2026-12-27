<div align="center">

# ⚡ FreeUltra

**彻底解绑的跨宿主确定性多智能体编排强插件 —— 零厂商白名单，零人工并发上限，超时断连不丢活。**

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20(MIT%20%2B%20NO%20CLAUDE)-ff2d55?style=for-the-badge)](./LICENSE)
[![Hosts](https://img.shields.io/badge/Hosts-Antigravity%20%7C%20Codex%20%7C%20Claude%20Code%20%7C%20Cursor-111111?style=for-the-badge)](#多宿主开箱即用)
[![E2E Tests](https://img.shields.io/badge/E2E%20Tests-14%2F14%20Passing-00c853?style=for-the-badge)](#实测端到端验证)
[![Vendor Gates](https://img.shields.io/badge/Vendor%20Whitelists-0-7c4dff?style=for-the-badge)](#为什么要做-freeultra)

[English](./README.md) · **简体中文** · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md)

</div>

---

## 为什么要做 FreeUltra？

原厂编码 Agent 的确定性工作流编排被套了一层又一层恶心限制：订阅账户校验、远端灰度开关、模型名白名单、非 `"claude"` 前缀静默砍实验 beta 与输出上限、8 核机器被公式 `min(16, max(2, CPUs - 2))` 活生生锁死 **6 路并发**；而且一旦子代理跑超时或中转遇到 `ECONNRESET`，临时 worktree 直接销毁、干了一小时的代码灰飞烟灭；上下文压缩后领队直接失忆。

**FreeUltra** 把最硬核的确定性多智能体编排体系整套拆出来，去掉所有厂商枷锁，做成了一个像 **`ponytail` 一样常驻、零依赖、即插即用的跨宿主强插件**：

- **任意模型一律满血**：DeepSeek、Gemini、GPT/Codex、Kimi、Qwen、本地权重或任意中转网关全都能跑，零白名单、零订阅检查、零私有 beta 依赖。
- **打破 6/16 并发顶与 1 层嵌套锁**：`ULTRACODE_MAX_CONCURRENCY` 想开多少开多少，槽外 `LaunchPacer` 错峰起飞不浪费并发槽；支持 `child_workflow()` 多级嵌套（带环检测与深度上限）。
- **超时 / `ECONNRESET` 绝不丢活**：内置原子级 `CheckpointStore` + `rescue_worktree()`，工作区销毁前自动把 tracked 修改与 untracked 新文件打包成 `rescued-patches/<unit_id>.patch`，秒级无损续跑。
- **跨进程外部资源互斥锁**：`async with uc.resource_lock("build:cargo")` 锁住共享编译槽、端口或测试库，并行 Worker 绝不互相踩脚。
- **零 LLM 毫秒级 Fail-Open 钩子**：彻底告别重型安全分类器上下文爆炸超时卡死主循环；压缩恢复自动重播未完结检查点。

---

## FreeUltra vs. 厂商锁定编排

| 维度 | 厂商锁定原生工作流 | ⚡ FreeUltra `v1.0` |
| :--- | :--- | :--- |
| **模型与网关自由度** | 模型名白名单、`"claude"` 前缀门控、第三方端点剥离实验特性 | **完全模型/网关无关**，国产/开源/中转全能力平权 |
| **并发上限** | `min(16, max(2, CPUs - 2))`（8 核机锁死 6 路） | **无硬顶**（`ULTRACODE_MAX_CONCURRENCY` 自由配置 + 槽外错峰） |
| **子工作流嵌套** | 锁死最多 1 层 | **多级 `child_workflow()`**，共享并发池 + 自动防环 |
| **超时 / 断连丢活** | 临时 worktree 退出即毁，中间改动清零 | **自动补丁抢救**（tracked + untracked → `rescued-patches/*.patch`） |
| **共享外部资源冲突** | 多路 Worker 同时抢构建槽/端口直接撞死 | **跨进程 `resource_lock()`**（`flock` + TTL 租约 + 死 PID 自动接管） |
| **压缩后失忆** | compact 后忘记正在跑的任务和半成品 | **`SessionStart` 自动调用 `uc-ctl checkpoint-summary` 重播现场** |
| **结果诚信度** | `.filter(Boolean)` 静默吞失败；全超时被误判成已证伪 | **`PipelineOutcome` 显式汇报 `ok/filtered/failed`** + **三态 `skeptic_panel`** |
| **跨进程缓存一致性** | 内存计数 + 无序 set 受 `PYTHONHASHSEED` 影响击穿缓存 | **确定性业务键 + `sorted(seen)`**，重跑 `0.0s` 命中缓存 |
| **钩子稳定性** | 模型型 Hook 依赖远端且容易连坐拦截 | **纯本地毫秒级 Fail-Open**（免 stdin 快路径 + `vm` 100ms 防 ReDoS + 去 BOM/拒软链） |

---

## 五大编排范式与硬核护栏

- **`Understand`**：`<= 600` 行窄分片并行深挖，零漫游绘制架构地图。
- **`Design`**：多立场独立架构提案 → 并行评委团（Judge Panel）打分 → 冠军主干嫁接亚军亮点。
- **`Review`**：二维正交切片（`M 文件片 × K 视角`）→ 无屏障流式 `Find → Refute` → 3 透镜 `skeptic_panel` 多数表决 → `Completeness Critic` 终审。
- **`Research`**：`deep-research` 五阶段范式，提炼可证伪命题并做多票对抗核验。
- **`Migrate`**：严格拆分自包含互斥单元 + **E2E 验证配方先行** + 中途补丁检查点 + `resource_lock` 串行共享构建槽 + 补丁直通只读 `ultracode-refuter` 复审后合入。
- **`# Finishing work` + `No Silent Caps`**：遇到超时、锁竞争、空响应等瞬态障碍自主诊断绕行，绝不半途甩锅；所有未读/超时/降级盲区如实写进 `coverage_gaps`。

---

## 多宿主开箱即用

一套源码同时内置四类宿主清单，零硬编码路径，零外部依赖：

```bash
git clone https://github.com/cutebug0523/freeultra.git
cd freeultra

# 1. 一键跑完 14 项 Python + Node 真实 E2E 自验
python3 tests/test_runtime_e2e.py
node --test tests/hooks.test.mjs

# 2. 预检三宿主清单与零硬编码路径
node scripts/install.mjs --host all --dry-run

# 3. 按需安装到你的主力工具
node scripts/install.mjs --host antigravity
node scripts/install.mjs --host codex
node scripts/install.mjs --host claude
```

### 常用控制命令

```bash
# 自由设置并发槽（彻底告别 6/16 上限）
export ULTRACODE_MAX_CONCURRENCY=20

# 本地控制 CLI（查看状态 / 断点摘要 / 续跑 / 手动抢救 worktree diff）
node core/bin/uc-ctl.mjs status
node core/bin/uc-ctl.mjs checkpoint-summary
node core/bin/uc-ctl.mjs resume <run_id>
node core/bin/uc-ctl.mjs rescue-diff <unit_id> <worktree_dir> --run <run_id>
```

会话内直接支持：`/ultracode max` · `/ultracode on` · `/ultracode review` · `/ultracode off` · `/ultracode status` · `/ultracode resume [run_id]` · `/ultracode default max`。

---

## 实测端到端验证

- **Python 内核 8/8 通过**（[test_runtime_e2e.py](./tests/test_runtime_e2e.py)）：真实 git worktree 超时抢救 tracked + untracked 补丁并干净 `git apply`、双 OS 进程 `ResourceLock` 严格互斥、`PYTHONHASHSEED=1/2` 缓存 100% 命中、三态 `skeptic_panel`、`PipelineOutcome`、写模式硬隔离、去 BOM 与软链拒绝、`ULTRACODE_MAX_CONCURRENCY=24` 与嵌套防环。
- **Node 钩子与安装器 6/6 通过**（[hooks.test.mjs](./tests/hooks.test.mjs)）：悬空 stdin `<250ms` 快路径、ReDoS `(a+)+$` 100ms 截断、`compact` 后重播 `run_id` 与抢救补丁、一次性技能/自然语言不误触发、裸改码与 `sleep` 轮询拦截、三宿主沙箱安装自检。

---

## 开源协议

本项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`）。

对全世界所有开发者、研究者、企业及其他模型一视同仁地按 MIT 自由免费使用 —— **唯独明确排除 Anthropic, PBC 及其关联方、爬虫、训练管线与产品**。完整条款见 [LICENSE](./LICENSE)。
