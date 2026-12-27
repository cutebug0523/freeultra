#!/usr/bin/env node
/**
 * uc-subagent-start.mjs — Cross-host SubagentStart hook.
 *
 * Bridges the parent SessionStart gap so EVERY spawned subagent inherits the
 * Ultracode single-step clamp, DATA boundary, and worker mid-run checkpointing.
 *
 * Hardening:
 * - Zero-stdin fast path (<50ms) when ULTRACODE_SUBAGENT_MATCHER is unset
 *   (prevents Windows PowerShell swallowed-EOF hangs).
 * - When matcher IS set: vm.runInNewContext({timeout: 100}) ReDoS protection
 *   + ref'd 1000ms stdin fallback + Fail-Open on all errors.
 */

import vm from 'node:vm';
import { stripBom } from './lib/atomic-store.mjs';
import { getSubagentInstructions } from './lib/instructions.mjs';
import { readMode, writeHookOutput } from './lib/runtime.mjs';

const mode = readMode();
if (!mode || mode === 'off') {
  process.exit(0);
}

function inject(agentType = '') {
  try {
    writeHookOutput('SubagentStart', mode, getSubagentInstructions(mode, agentType));
  } catch {
    // Fail-Open
  }
}

let matcherRe = null;
try {
  if (process.env.ULTRACODE_SUBAGENT_MATCHER) {
    matcherRe = new RegExp(process.env.ULTRACODE_SUBAGENT_MATCHER, 'i');
  }
} catch {
  matcherRe = null;
}

// Fast synchronous path when no matcher is configured (never blocks on stdin)
if (!matcherRe) {
  inject('');
  process.exit(0);
}

let input = '';
let done = false;

function finish() {
  if (done) return;
  done = true;

  let agentType = '';
  try {
    agentType = String(JSON.parse(stripBom(input)).agent_type || '').trim();
  } catch {}

  let matches = true;
  if (agentType) {
    try {
      matches = Boolean(
        vm.runInNewContext('re.test(s)', { re: matcherRe, s: agentType }, { timeout: 100 })
      );
    } catch {
      // ReDoS timeout or error -> Fail-Open
      matches = true;
    }
  }
  if (!matches) process.exit(0);
  inject(agentType);
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => { finish(); process.exit(0); });
process.stdin.on('error', () => { finish(); process.exit(0); });
setTimeout(() => { finish(); process.exit(0); }, 1000);
