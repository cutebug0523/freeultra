#!/usr/bin/env node
/**
 * uc-stop-guard.mjs — PostCompact & Stop completeness guard.
 *
 * - On PostCompact: emits resumable checkpoint summary so compaction never causes amnesia.
 * - On Stop: checks for rescued patches / unfinished runs and reminds agent of
 *   `# Finishing work` & No Silent Caps (bounded by max 2 nudges per session to avoid loops).
 */

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { atomicWriteJson, safeReadJson, stripBom } from './lib/atomic-store.mjs';
import { getPluginRoot } from './lib/instructions.mjs';
import { getHostStateDir, getProjectHash, readMode, sanitizeSeg, writeHookOutput } from './lib/runtime.mjs';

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
    const event = String(data.hook_event_name || data.event || 'Stop');
    const sessionId = sanitizeSeg(data.session_id || process.env.ULTRACODE_SESSION_ID || 'default');
    const ctl = path.join(getPluginRoot(), 'core', 'bin', 'uc-ctl.mjs');

    let summary = '';
    try {
      summary = execFileSync(process.execPath, [ctl, 'checkpoint-summary', '--session', sessionId], {
        encoding: 'utf8',
        timeout: 2500,
        maxBuffer: 64 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return;
    }

    if (!summary) return;

    if (event === 'PostCompact') {
      writeHookOutput('SessionStart', mode, `[ULTRACODE POST-COMPACT RECOVERY]\n${summary}`);
      return;
    }

    // Loop-breaker: max 2 stop nudges per session
    const counterPath = path.join(getHostStateDir(), 'stop-nudges', getProjectHash(), `${sessionId}.json`);
    const rec = safeReadJson(counterPath) || { count: 0 };
    if (rec.count >= 2) return;
    atomicWriteJson(counterPath, { count: rec.count + 1, updatedAt: Date.now() });

    writeHookOutput(
      'Stop',
      mode,
      `[ULTRACODE FINISHING CHECK] Unfinished workflow runs or rescued patches remain. ` +
      `Verify whether work can be resumed or explicitly disclose all coverage_gaps (No Silent Caps):\n${summary}`
    );
  } catch {
    // Fail-Open
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => { finish(); process.exit(0); });
process.stdin.on('error', () => { finish(); process.exit(0); });
setTimeout(() => { finish(); process.exit(0); }, 1000);
