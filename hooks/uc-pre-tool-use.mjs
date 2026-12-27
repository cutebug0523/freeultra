#!/usr/bin/env node
/**
 * uc-pre-tool-use.mjs — Deterministic millisecond local PreToolUse guardrail.
 *
 * ZERO LLM calls (eliminates Anthropic auto-mode classifier context blowups & provider lockouts).
 * Checks for common PR #256 orchestration anti-patterns:
 *   1. Spawning bare Agent() without isolation/worktree when editing code under Ultracode.
 *   2. Calling sleep-polling loops in Bash instead of reactive wakeup / workflow orchestration.
 */

import { stripBom } from './lib/atomic-store.mjs';
import { readMode, writeHookOutput } from './lib/runtime.mjs';

const mode = readMode();
if (!mode || mode === 'off') {
  process.exit(0);
}

let input = '';
let done = false;

function finish() {
  if (done) return;
  done = true;
  try {
    const data = JSON.parse(stripBom(input));
    const toolName = String(data.tool_name || data.toolName || '');
    const toolInput = data.tool_input || data.toolInput || {};
    const warnings = [];

    if (toolName === 'Agent' || toolName === 'invoke_subagent') {
      const prompt = String(toolInput.prompt || toolInput.Prompt || '');
      const iso = toolInput.isolation || toolInput.Workspace || '';
      const looksLikeWrite = /(修改|编辑|施工|implement|edit|patch|worktree)/i.test(prompt);
      if (looksLikeWrite && !iso) {
        warnings.push(
          '[ULTRACODE GUARD] Spawning a coding subagent without isolation/worktree. ' +
          'Prefer deterministic Workflow/run_workflow with isolated worktree + E2E Test Recipe + mid-run checkpointing.'
        );
      }
    }

    if (toolName === 'Bash' || toolName === 'run_command') {
      const cmd = String(toolInput.command || toolInput.CommandLine || '');
      if (/\bsleep\s+(?:[2-9]\d|\d{3,})\b/.test(cmd) && /git\s+.*status|tail|pgrep/.test(cmd)) {
        warnings.push(
          '[ULTRACODE GUARD] Avoid shell sleep-polling loops. Use deterministic workflow awaits or reactive notifications.'
        );
      }
    }

    if (warnings.length) {
      writeHookOutput('PreToolUse', mode, warnings.join('\n'));
    }
  } catch {
    // Fail-Open
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => { finish(); process.exit(0); });
process.stdin.on('error', () => { finish(); process.exit(0); });
setTimeout(() => { finish(); process.exit(0); }, 800);
