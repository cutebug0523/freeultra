<div align="center">

# ⚡ FreeUltra

**ベンダーロックインなし・人為的制限なしのクロスホスト決定論的マルチエージェントオーケストレーションプラグイン**

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20(MIT%20%2B%20NO%20CLAUDE)-ff2d55?style=for-the-badge)](./LICENSE)
[![Hosts](https://img.shields.io/badge/Hosts-Antigravity%20%7C%20Codex%20%7C%20Claude%20Code%20%7C%20Cursor-111111?style=for-the-badge)](#マルチホスト対応)
[![E2E Tests](https://img.shields.io/badge/E2E%20Tests-14%2F14%20Passing-00c853?style=for-the-badge)](#実測済み-e2e-保証)
[![Vendor Gates](https://img.shields.io/badge/Vendor%20Whitelists-0-7c4dff?style=for-the-badge)](#なぜ-freeultra-なのか)

[English](./README.md) · [简体中文](./README.zh-CN.md) · **日本語** · [한국어](./README.ko.md) · [Español](./README.es.md)

</div>

---

## なぜ FreeUltra なのか？

既存のコーディングエージェントでは、決定論的マルチエージェントワークフローがサブスクリプション認証、モデル名ホワイトリスト、独自ベータヘッダー、リモート機能フラグ、そして 8 コア機を **最大 6 並列** に絞る `min(16, max(2, CPUs - 2))` のような硬直した上限に縛られています。さらにタイムアウトや `ECONNRESET` 一発で一時 worktree の編集が吹き飛び、コンテキスト圧縮のたびに進行中タスクを忘却してしまいます。

**FreeUltra** はあらゆるベンダー制限を取り払い、**DeepSeek / Gemini / GPT・Codex / Kimi / Qwen / ローカルモデル / 任意のプロキシ**で同一のフル機能を発揮する、依存関係ゼロ・`ponytail` 級の常駐プラグインとして再構築しました。

- **モデル・プロバイダー完全自由**：サブスク認証・リモート停止スイッチ・モデル名プレフィックス制限ゼロ。
- **6 / 16 並列上限と 1 階層ネスト制限を撤廃**：`ULTRACODE_MAX_CONCURRENCY` で任意並列数を指定し、セマフォ外の `LaunchPacer` でスロットを無駄にせず起動を分散。`child_workflow()` による多段ネスト（循環検知付き）に対応。
- **タイムアウト・切断でも成果を失わない**：原子的 `CheckpointStore` + `rescue_worktree()` により、worktree 破棄前に tracked 差分と untracked 新規ファイルを `rescued-patches/<unit_id>.patch` へ自動退避。
- **プロセス間リソース排他ロック**：`uc.resource_lock("build:cargo")` や `"port:3000"` で `flock` + TTL リース自動引き継ぎを実現。
- **ゼロ LLM・ミリ秒 Fail-Open フック**：安全分類器タイムアウトによるハングを排除し、圧縮・再開時に `uc-ctl checkpoint-summary` でチェックポイントを自動再注入。

---

## 機能比較

| 項目 | ベンダー固定ワークフロー | ⚡ FreeUltra `v1.0` |
| :--- | :--- | :--- |
| **モデル / プロキシ互換** | モデル名ホワイトリスト、カスタム端点での機能剥離 | **完全モデル非依存**（あらゆる API / 中継ゲートウェイ対応） |
| **並列上限** | `min(16, max(2, CPUs - 2))`（8コアで 6） | **上限撤廃**（`ULTRACODE_MAX_CONCURRENCY` + 槽外ペーシング） |
| **サブワークフロー** | 1 階層固定 | **多段 `child_workflow()`**（共有セマフォ + 循環/深度ガード） |
| **異常終了時の差分保護** | 一時 worktree 破棄で編集内容が消失 | **`rescue_worktree()` が tracked + untracked を自動パッチ保存** |
| **共有ビルド / ポート衝突** | 保護なし | **プロセス間 `resource_lock()`**（`flock` + TTL 自動回収） |
| **圧縮後の状態維持** | 実行中 DAG や差分を忘却 | **`SessionStart (compact)` がチェックポイント要約を自動復元** |
| **結果の誠実性** | `.filter(Boolean)` による静かな欠落 | **`PipelineOutcome` (`ok/filtered/failed`)** + **3状態 `skeptic_panel`** |
| **フック耐障害性** | モデル型フックのタイムアウト / fail-closed | **ゼロ LLM・Fail-Open**（stdin 高速パス + `vm` 100ms ReDoS 防御） |

---

## マルチホスト対応 & クイックスタート

```bash
git clone https://github.com/cutebug0523/freeultra.git
cd freeultra

# 1. Python + Node の全 14 件 E2E テストを実行
python3 tests/test_runtime_e2e.py
node --test tests/hooks.test.mjs

# 2. ハードコードパスゼロ & マニフェスト検証（ドライラン）
node scripts/install.mjs --host all --dry-run

# 3. ご利用のホストへインストール
node scripts/install.mjs --host antigravity
node scripts/install.mjs --host codex
node scripts/install.mjs --host claude
```

## 実測済み E2E 保証

- **Python コア（8/8 合格）**：実 git worktree タイムアウト差分救出 + `git apply` 復元、2 OS プロセス間 `ResourceLock` 排他、`PYTHONHASHSEED=1/2` 決定論キャッシュ、3状態 `skeptic_panel`、`PipelineOutcome`、書き込み分離、BOM 除去・symlink 拒否、24 並列 + 循環検知。
- **Node フック & インストーラー（6/6 合格）**：ハング stdin 高速終了、ReDoS `(a+)+$` 100ms 遮断、`compact` 後チェックポイント復元、単発スキル誤爆防止、`PreToolUse` ガード、3 ホスト導入検証。

## ライセンス

**MIT + NO CLAUDE License (MITNC-1.0)**（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`）。Anthropic, PBC およびその関連会社・クローラー・学習パイプライン・製品を明示的に除外し、その他すべての開発者・研究者に MIT 準拠の自由を付与します。詳細は [LICENSE](./LICENSE) を参照してください。
