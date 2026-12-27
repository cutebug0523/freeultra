#!/usr/bin/env node
/**
 * uc-prompt-submit.mjs — Cross-host UserPromptSubmit hook.
 *
 * Commands:
 *   /ultracode [on|max|review|off|status|resume <run_id>|default <on|max|off>]
 * - Strictly separates one-shot skills (e.g. /ultracode-review) from session mode.
 * - Exact-sentence deactivation check avoids false triggers on natural prose.
 * - Handles Qoder stateless per-turn re-injection and Copilot stderr diagnostics.
 */

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stripBom } from './lib/atomic-store.mjs';
import { getPluginRoot, getUltracodeInstructions } from './lib/instructions.mjs';
import {
  clearMode,
  detectHost,
  getDefaultMode,
  isDeactivationCommand,
  readMode,
  setMode,
  writeDefaultMode,
  writeHookOutput,
} from './lib/runtime.mjs';

let input = '';
let done = false;

function finish() {
  if (done) return;
  done = true;
  try {
    const data = JSON.parse(stripBom(input));
    const rawPrompt = String(data.prompt || '').trim();
    const prompt = rawPrompt.toLowerCase();
    const sessionId = data.session_id ? String(data.session_id) : null;
    const { isCopilot, isCodex, isCursor, isQoder } = detectHost();

    let modeSwitched = false;
    let deactivated = false;
    let notice = '';

    if (/^[/@$]ultracode(?:\s|$|:)/.test(prompt)) {
      const parts = prompt.split(/\s+/);
      const cmd = parts[0].replace(/^[@$]/, '/');
      const arg = parts[1] || '';

      // Ignore one-shot skill invocations like /ultracode-review (cmd !== '/ultracode')
      if (cmd === '/ultracode' || cmd === '/ultracode:ultracode') {
        if (arg === 'default') {
          const dmode = parts[2];
          if (dmode === 'off' || dmode === 'on' || dmode === 'max') {
            writeDefaultMode(dmode);
            notice = `ULTRACODE DEFAULT SET — new sessions start in ${dmode}.`;
            if (isCopilot) process.stderr.write(notice + '\n');
            if (!isQoder) {
              writeHookOutput('UserPromptSubmit', dmode, notice);
              return;
            }
          }
        } else if (arg === 'resume') {
          const runId = parts[2] || '';
          const ctl = path.join(getPluginRoot(), 'core', 'bin', 'uc-ctl.mjs');
          const ctlArgs = [ctl, 'resume'];
          if (runId) ctlArgs.push(runId);
          if (sessionId) ctlArgs.push('--session', sessionId);
          try {
            const out = execFileSync(process.execPath, ctlArgs, {
              encoding: 'utf8',
              timeout: 3000,
              stdio: ['ignore', 'pipe', 'pipe'],
            }).trim();
            writeHookOutput('UserPromptSubmit', readMode(sessionId) || 'max', `[ULTRACODE RESUME]\n${out}`);
          } catch (e) {
            writeHookOutput('UserPromptSubmit', readMode(sessionId) || 'max', `[ULTRACODE RESUME] No matching run found.`);
          }
          return;
        } else if (arg === 'status') {
          const live = readMode(sessionId) || 'off';
          writeHookOutput('UserPromptSubmit', live, `ULTRACODE STATUS — mode=${live}, default=${getDefaultMode()}`);
          return;
        } else if (arg === 'off') {
          if (isQoder) setMode('off', sessionId);
          else clearMode(sessionId);
          deactivated = true;
          writeHookOutput('UserPromptSubmit', 'off', 'ULTRACODE MODE OFF');
          return;
        } else if (arg === 'on' || arg === 'max' || arg === 'review') {
          setMode(arg, sessionId);
          modeSwitched = true;
          const header = `ULTRACODE MODE CHANGED — level: ${arg}`;
          if (!isQoder) {
            writeHookOutput(
              'UserPromptSubmit',
              arg,
              isCodex || isCursor ? `${header}\n\n${getUltracodeInstructions(arg)}` : header
            );
            return;
          }
        } else if (arg === '') {
          const live = readMode(sessionId);
          const target = live && live !== 'off' ? live : (getDefaultMode() === 'off' ? 'max' : getDefaultMode());
          if (!live || live === 'off') {
            setMode(target, sessionId);
            modeSwitched = true;
          }
          if (!isQoder) {
            writeHookOutput('UserPromptSubmit', target, `ULTRACODE MODE ACTIVE — level: ${target}`);
            return;
          }
        }
      }
    }

    if (!modeSwitched && !deactivated && isDeactivationCommand(prompt)) {
      if (isQoder) setMode('off', sessionId);
      else clearMode(sessionId);
      writeHookOutput('UserPromptSubmit', 'off', 'ULTRACODE MODE OFF');
      return;
    }

    if (isQoder && !deactivated) {
      let cur = readMode(sessionId);
      if (!cur) {
        cur = getDefaultMode();
        if (cur !== 'off') setMode(cur, sessionId);
      }
      if (cur && cur !== 'off') {
        const hdr = (notice ? notice + '\n\n' : '') + (modeSwitched ? `ULTRACODE MODE CHANGED — level: ${cur}\n\n` : '');
        writeHookOutput('UserPromptSubmit', cur, hdr + getUltracodeInstructions(cur));
      }
    }
  } catch {
    // Fail-Open
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => { finish(); process.exit(0); });
process.stdin.on('error', () => { finish(); process.exit(0); });
setTimeout(() => { finish(); process.exit(0); }, 1000);
