import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getPluginRoot, getUltracodeInstructions } from '../hooks/lib/instructions.mjs';
import {
  VALID_MODES,
  getDefaultMode,
  isDeactivationCommand,
  writeDefaultMode,
} from '../hooks/lib/runtime.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(__dirname, '..');
const RUNTIME_MODES = ['max', 'on', 'review', 'off'];
const DEFAULT_MODE = 'max';

function normalizeMode(val) {
  const m = String(val || '').trim().toLowerCase();
  return VALID_MODES.has(m) ? m : null;
}

export function completeUltracodeArgs(prefix) {
  const typed = String(prefix || '').trimStart().toLowerCase();
  const values = [
    ...RUNTIME_MODES,
    'status',
    'resume',
    ...['max', 'on', 'off'].map((m) => `default ${m}`),
  ].filter((v) => v.startsWith(typed));
  return values.length ? values.map((value) => ({ value, label: value })) : null;
}

export function resolveSessionMode(entries, fallbackMode = DEFAULT_MODE) {
  const fallback = normalizeMode(fallbackMode) || DEFAULT_MODE;
  if (!Array.isArray(entries)) return fallback;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry?.type !== 'custom' || entry?.customType !== 'freeultra-mode') continue;
    const mode = normalizeMode(entry?.data?.mode);
    if (mode) return mode;
  }
  return fallback;
}

export function parseUltracodeCommand(text, defaultMode = DEFAULT_MODE, currentMode = null) {
  const fallback = normalizeMode(defaultMode) || DEFAULT_MODE;
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized) {
    if (currentMode && currentMode !== 'off') return { type: 'status' };
    return { type: 'set-mode', mode: fallback === 'off' ? 'max' : fallback };
  }
  const [primary, secondary] = normalized.split(/\s+/);
  if (primary === 'status') return { type: 'status' };
  if (primary === 'resume') return { type: 'resume', runId: secondary || '' };
  if (primary === 'default') {
    const m = normalizeMode(secondary);
    return m && m !== 'review' ? { type: 'set-default', mode: m } : { type: 'invalid' };
  }
  const m = normalizeMode(primary);
  return m ? { type: 'set-mode', mode: m } : { type: 'invalid', mode: primary };
}

function readCheckpointSummary(runId = '') {
  try {
    const ctl = path.join(getPluginRoot() || EXT_ROOT, 'core', 'bin', 'uc-ctl.mjs');
    const args = runId ? [ctl, 'resume', runId] : [ctl, 'checkpoint-summary'];
    return execFileSync(process.execPath, args, {
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 64 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export default function freeultraExtension(pi) {
  if (!process.env.ULTRACODE_PLUGIN_ROOT) {
    process.env.ULTRACODE_PLUGIN_ROOT = EXT_ROOT;
  }

  let currentMode = DEFAULT_MODE;
  let configuredDefaultMode = getDefaultMode();
  let isActive = false;
  let lastCtx = null;

  function syncStatus(ctx) {
    if (ctx) lastCtx = ctx;
    const c = ctx || lastCtx;
    if (!c?.ui?.setStatus) return;
    let theme;
    try {
      theme = c.ui.theme;
      if (!theme?.fg) return;
    } catch {
      return;
    }
    if (currentMode === 'off') {
      c.ui.setStatus('freeultra', undefined);
      return;
    }
    const icons = { max: '🔥', on: '⚡', review: '🔍' };
    const icon = icons[currentMode] || '⚡';
    const indicator = isActive ? theme.fg('accent', '●') : theme.fg('dim', '○');
    c.ui.setStatus(
      'freeultra',
      indicator + ' ' + theme.fg('muted', 'freeultra: ') + theme.fg('text', icon + ' ' + currentMode.toUpperCase())
    );
  }

  const setMode = (mode, ctx) => {
    const normalized = normalizeMode(mode);
    if (!normalized) return;
    currentMode = normalized;
    pi.appendEntry('freeultra-mode', { mode: normalized });
    syncStatus(ctx);
    ctx?.ui?.notify?.(`FreeUltra mode set to ${normalized}.`, 'info');
  };

  const handleCommand = async (args, ctx) => {
    const parsed = parseUltracodeCommand(args, configuredDefaultMode, currentMode);
    if (parsed.type === 'status') {
      ctx?.ui?.notify?.(`FreeUltra: current ${currentMode} • default ${configuredDefaultMode}`, 'info');
      return;
    }
    if (parsed.type === 'resume') {
      const info = readCheckpointSummary(parsed.runId);
      ctx?.ui?.notify?.(info || 'No resumable FreeUltra runs found for this project.', 'info');
      return;
    }
    if (parsed.type === 'set-default') {
      try {
        writeDefaultMode(parsed.mode);
        configuredDefaultMode = getDefaultMode();
        ctx?.ui?.notify?.(`Default FreeUltra mode set to ${configuredDefaultMode}.`, 'info');
      } catch (e) {
        ctx?.ui?.notify?.(`Failed to save default mode: ${e.message}`, 'error');
      }
      return;
    }
    if (parsed.type === 'set-mode') {
      setMode(parsed.mode, ctx);
      return;
    }
    ctx?.ui?.notify?.('Usage: /ultracode [max|on|review|off|status|resume [run_id]|default <max|on|off>]', 'warning');
  };

  const cmdSpec = {
    description: 'FreeUltra orchestration mode: max|on|review|off|status|resume|default <mode>',
    getArgumentCompletions: (prefix) => completeUltracodeArgs(prefix),
    handler: handleCommand,
  };

  pi.registerCommand('ultracode', cmdSpec);
  pi.registerCommand('freeultra', cmdSpec);

  pi.on('input', async (event, ctx) => {
    if (event?.source === 'extension') return;
    const text = String(event?.text || '');
    if (currentMode !== 'off' && isDeactivationCommand(text)) {
      setMode('off', ctx);
    }
  });

  const restoreSessionMode = (ctx) => {
    const entries = ctx?.sessionManager?.getBranch?.() || ctx?.sessionManager?.getEntries?.() || [];
    currentMode = resolveSessionMode(entries, configuredDefaultMode);
    syncStatus(ctx);
  };

  pi.on('session_start', async (_event, ctx) => {
    configuredDefaultMode = getDefaultMode();
    restoreSessionMode(ctx);
    ctx?.ui?.notify?.(`FreeUltra loaded: ${currentMode}`, 'info');
  });

  for (const eventName of ['session_tree', 'session_switch', 'session_branch']) {
    pi.on(eventName, async (_event, ctx) => {
      restoreSessionMode(ctx);
    });
  }

  pi.on('agent_start', async (_event, ctx) => {
    isActive = true;
    syncStatus(ctx);
  });

  pi.on('agent_end', async (_event, ctx) => {
    isActive = false;
    syncStatus(ctx);
  });

  pi.on('before_agent_start', async (event) => {
    if (!currentMode || currentMode === 'off') {
      if (event?.systemPromptOptions?.sections) delete event.systemPromptOptions.sections.freeultra;
      return;
    }
    let instructions = getUltracodeInstructions(currentMode);
    const cp = readCheckpointSummary();
    if (cp) {
      instructions += '\n\n' + cp;
    }
    const sections = event?.systemPromptOptions?.sections;
    if (sections && typeof sections === 'object') {
      sections.freeultra = instructions;
      return;
    }
    if (Array.isArray(event?.systemPrompt)) {
      return { systemPrompt: [...event.systemPrompt, instructions] };
    }
    const base = event?.systemPrompt ? `${event.systemPrompt}\n\n` : '';
    return { systemPrompt: `${base}${instructions}` };
  });
}
