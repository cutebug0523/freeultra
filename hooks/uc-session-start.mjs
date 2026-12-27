#!/usr/bin/env node
/**
 * uc-session-start.mjs — Cross-host SessionStart hook.
 *
 * 1. Preserves active mode across compaction/resume (or loads default mode on fresh startup).
 * 2. Injects single-source Ultracode v1.0 rules + resolved plugin runtime paths (no hardcoded home paths).
 * 3. On resume/compact, runs `uc-ctl checkpoint-summary` (<=3s timeout, Fail-Open) to replay
 *    resumable runs & rescued worktree patches, eliminating post-compact amnesia.
 */

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getPluginRoot, getUltracodeInstructions } from './lib/instructions.mjs';
import { stripBom } from './lib/atomic-store.mjs';
import { clearMode, getDefaultMode, readMode, setMode, writeHookOutput } from './lib/runtime.mjs';

let input = '';
let done = false;

function activate(mode, source, sessionId) {
  if (mode === 'off') {
    clearMode(sessionId);
    process.exit(0);
  }
  try {
    setMode(mode, sessionId);
  } catch {}

  let output = getUltracodeInstructions(mode);

  // Replay resumable checkpoints on compact/resume (or if active rescued patches exist)
  if (process.env.ULTRACODE_SKIP_CHECKPOINT_SUMMARY !== '1') {
    try {
      const ctl = path.join(getPluginRoot(), 'core', 'bin', 'uc-ctl.mjs');
      const args = [ctl, 'checkpoint-summary'];
      if (sessionId) args.push('--session', sessionId);
      const summary = execFileSync(process.execPath, args, {
        encoding: 'utf8',
        timeout: 3000,
        maxBuffer: 64 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (summary) {
        output += `\n\n[Recovered after ${source || 'startup'}]\n${summary}`;
      }
    } catch {
      // Fail-Open: never block session start over checkpoint summary
    }
  }

  try {
    writeHookOutput('SessionStart', mode, output);
  } catch {}
}

function finish() {
  if (done) return;
  done = true;
  let source = '';
  let sessionId = process.env.ULTRACODE_SESSION_ID || process.env.CLAUDE_SESSION_ID || null;
  try {
    const parsed = JSON.parse(stripBom(input));
    source = String(parsed.source || '').trim();
    if (parsed.session_id) sessionId = String(parsed.session_id);
  } catch {}

  const mode = source === 'compact' || source === 'resume'
    ? (readMode(sessionId) || getDefaultMode())
    : getDefaultMode();
  activate(mode, source, sessionId);
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => { finish(); process.exit(0); });
process.stdin.on('error', () => { finish(); process.exit(0); });
setTimeout(() => { finish(); process.exit(0); }, 1000);
