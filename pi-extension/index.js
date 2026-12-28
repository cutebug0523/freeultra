import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getPluginRoot, getUltracodeInstructions } from '../hooks/lib/instructions.mjs';
import {
  VALID_MODES,
  getDefaultMode,
  getStateRoot,
  isDeactivationCommand,
  writeDefaultMode,
} from '../hooks/lib/runtime.mjs';
import { formatFanoutReport, runFanout } from './runner.mjs';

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

function runCtl(args, cwd) {
  try {
    const ctl = path.join(getPluginRoot() || EXT_ROOT, 'core', 'bin', 'uc-ctl.mjs');
    return execFileSync(process.execPath, [ctl, ...args], {
      cwd: cwd || process.cwd(),
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 256 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    return (err.stdout || err.stderr || err.message || '').toString().trim();
  }
}

function readCheckpointSummary(runId = '', cwd = '') {
  const args = runId ? ['resume', runId] : ['checkpoint-summary'];
  if (cwd) args.push('--project', cwd);
  return runCtl(args, cwd);
}

const FANOUT_PARAMETERS = {
  type: 'object',
  required: ['tasks'],
  properties: {
    user_goal: {
      type: 'string',
      description: 'Short description of the overall goal for checkpoint manifests.',
    },
    run_id: {
      type: 'string',
      description: 'Optional deterministic run ID. Reuse the same run_id to resume and skip already-completed checkpoints.',
    },
    stage_id: {
      type: 'string',
      description: 'Stage label (e.g. "design", "find", "refute", "implement", "verify"). Defaults to "fanout".',
    },
    concurrency: {
      type: 'integer',
      minimum: 1,
      description: 'Maximum parallel worker processes (default ULTRACODE_MAX_CONCURRENCY or 6; no artificial cap).',
    },
    pace_ms: {
      type: 'integer',
      minimum: 0,
      description: 'Delay in milliseconds between worker launches to avoid burst rate limits (default 250).',
    },
    default_timeout_sec: {
      type: 'integer',
      minimum: 10,
      description: 'Default per-worker timeout in seconds (default 300).',
    },
    read_only: {
      type: 'boolean',
      description: 'If true, workers default to read-only tools (read,grep,find,ls).',
    },
    isolate_worktrees: {
      type: 'boolean',
      description: 'If true and inside a git repo, each write worker runs in an isolated git worktree with automatic diff rescue on exit/timeout.',
    },
    keep_worktrees: {
      type: 'boolean',
      description: 'If true, preserve temporary worktrees after rescue instead of deleting them.',
    },
    resume: {
      type: 'boolean',
      description: 'Reuse cached ok checkpoints for identical (stage_id, unit_id, prompt) when true (default true).',
    },
    tasks: {
      type: 'array',
      minItems: 1,
      description: 'List of independent worker units to execute in parallel.',
      items: {
        type: 'object',
        required: ['unit_id', 'prompt'],
        properties: {
          unit_id: {
            type: 'string',
            description: 'Unique deterministic slug for this unit (e.g. "approach-vtracer", "slice-auth", "refute-1").',
          },
          role: {
            type: 'string',
            description: '2-5 word role title (e.g. "SVG Geometry Explorer", "Auth Slice Auditor", "Adversarial Refuter").',
          },
          prompt: {
            type: 'string',
            description: 'Complete, self-contained instructions for this worker including exact output/file targets.',
          },
          cwd: {
            type: 'string',
            description: 'Optional working directory (absolute or relative to session cwd).',
          },
          read_only: {
            type: 'boolean',
            description: 'Override read-only mode for this worker.',
          },
          isolate_worktree: {
            type: 'boolean',
            description: 'Override git worktree isolation for this worker.',
          },
          tools: {
            description: 'Optional tool allowlist (comma-separated string, array of tool names, or "none").',
            anyOf: [
              { type: 'string' },
              { type: 'array', items: { type: 'string' } },
            ],
          },
          provider: {
            type: 'string',
            description: 'Optional provider override (defaults to active session provider).',
          },
          model: {
            type: 'string',
            description: 'Optional model override (defaults to active session model).',
          },
          thinking: {
            type: 'string',
            enum: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
            description: 'Optional thinking level override.',
          },
          timeout_sec: {
            type: 'integer',
            minimum: 10,
            description: 'Optional timeout override for this worker in seconds.',
          },
        },
      },
    },
  },
};

const CHECKPOINT_PARAMETERS = {
  type: 'object',
  required: ['action'],
  properties: {
    action: {
      type: 'string',
      enum: ['status', 'summary', 'resume', 'read_file'],
      description: 'Action: "status" lists project runs, "summary" shows resumable runs, "resume" inspects one run_id, "read_file" reads a saved output or rescued patch file.',
    },
    run_id: {
      type: 'string',
      description: 'Run ID for "resume".',
    },
    file_path: {
      type: 'string',
      description: 'Absolute path to a saved output_file or rescued_patch under ~/.ultracode/runs/ for "read_file".',
    },
    max_chars: {
      type: 'integer',
      minimum: 200,
      description: 'Maximum characters to return for "read_file" (default 20000).',
    },
  },
};

export function suppressConflictingSections(systemPromptOptions, mode) {
  if (!systemPromptOptions || mode !== 'max') return false;
  if (String(process.env.ULTRACODE_SUPPRESS_PONYTAIL || '1') === '0') return false;
  let suppressed = false;
  if (systemPromptOptions.sections && Object.prototype.hasOwnProperty.call(systemPromptOptions.sections, 'ponytail')) {
    delete systemPromptOptions.sections.ponytail;
    suppressed = true;
  }
  if (Array.isArray(systemPromptOptions.promptGuidelines)) {
    const before = systemPromptOptions.promptGuidelines.length;
    systemPromptOptions.promptGuidelines = systemPromptOptions.promptGuidelines.filter(
      (g) => !/ponytail|smallest complete change|lazy senior/i.test(String(g || ''))
    );
    if (systemPromptOptions.promptGuidelines.length !== before) suppressed = true;
  }
  return suppressed;
}

export default function freeultraExtension(pi) {
  // Never recurse inside spawned Ultracode leaf workers
  if (process.env.ULTRACODE_WORKER === '1') return;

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
    pi.appendEntry?.('freeultra-mode', { mode: normalized });
    syncStatus(ctx);
    ctx?.ui?.notify?.(`FreeUltra mode set to ${normalized}.`, 'info');
  };

  if (typeof pi.registerTool === 'function') {
    pi.registerTool({
      name: 'ultracode_fanout',
      label: 'Ultracode Fanout',
      description:
        'Spawn multiple parallel isolated Pi worker agents concurrently with atomic CheckpointStore, optional git worktree isolation + automatic diff rescue, and zero vendor concurrency caps. Use this for multi-approach design/optimization, sliced codebase audits, adversarial refutation, or disjoint parallel implementation.',
      promptSnippet: 'Run N independent parallel worker agents with checkpointing and optional git worktree diff rescue',
      promptGuidelines: [
        'Use ultracode_fanout immediately (after a brief 1-2 step scout) for multi-approach design/creative/optimization tasks, multi-file audits, deep research, or disjoint parallel implementation instead of grinding single-threaded.',
        'Set read_only: true in ultracode_fanout for finders/auditors/refuters, and isolate_worktrees: true for concurrent write workers in git repositories.',
      ],
      parameters: FANOUT_PARAMETERS,
      async execute(_toolCallId, params, signal, onUpdate, ctx) {
        const cwd = ctx?.cwd || process.cwd();
        const sessionId = ctx?.sessionManager?.getSessionId?.() || 'pi';
        const provider = ctx?.model?.provider || '';
        const model = ctx?.model?.id || '';
        const thinking = ctx?.thinkingLevel || '';

        const outcome = await runFanout(params, {
          cwd,
          sessionId,
          provider,
          model,
          thinking,
          signal,
          onWorkerUsage: (record) => {
            try {
              pi.appendUsage?.(record);
            } catch {}
          },
          onProgress: (p) => {
            onUpdate?.({
              content: [
                {
                  type: 'text',
                  text: `Ultracode fanout [${p.run_id}/${p.stage_id}]: ${p.completed}/${p.total} done (${p.ok_count} ok, ${p.failed_count} failed, ${p.running} running) — ${p.last_event}`,
                },
              ],
              details: p,
            });
          },
        });

        return {
          content: [{ type: 'text', text: formatFanoutReport(outcome) }],
          details: outcome,
        };
      },
    });

    pi.registerTool({
      name: 'ultracode_checkpoint',
      label: 'Ultracode Checkpoint',
      description:
        'Inspect FreeUltra runs, resume status, saved worker output files, and rescued git patches under ~/.ultracode/runs/.',
      promptSnippet: 'Inspect Ultracode checkpoints, worker outputs, and rescued patches',
      promptGuidelines: [
        'Use ultracode_checkpoint when resuming an interrupted ultracode_fanout run or reading full worker outputs and rescued patches.',
      ],
      parameters: CHECKPOINT_PARAMETERS,
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        const cwd = ctx?.cwd || process.cwd();
        const action = params?.action;
        if (action === 'read_file') {
          const stateRoot = path.resolve(getStateRoot());
          const fp = path.resolve(String(params?.file_path || ''));
          const rel = path.relative(stateRoot, fp);
          if (!fp || rel.startsWith('..') || path.isAbsolute(rel)) {
            return {
              content: [{ type: 'text', text: `Refusing to read path outside Ultracode state dir (${stateRoot}): ${fp}` }],
              details: { ok: false, file_path: fp },
            };
          }
          const maxChars = Math.max(200, Number(params?.max_chars || 20000));
          if (!fs.existsSync(fp) || fs.lstatSync(fp).isSymbolicLink()) {
            return {
              content: [{ type: 'text', text: `Checkpoint file not found: ${fp}` }],
              details: { ok: false, file_path: fp },
            };
          }
          const raw = fs.readFileSync(fp, 'utf8');
          const sliced = raw.length > maxChars ? `${raw.slice(0, maxChars)}\n... [truncated ${raw.length - maxChars} chars]` : raw;
          return {
            content: [{ type: 'text', text: sliced }],
            details: { ok: true, file_path: fp, length: raw.length },
          };
        }
        const args =
          action === 'resume'
            ? ['resume', String(params?.run_id || ''), '--project', cwd].filter(Boolean)
            : action === 'summary'
              ? ['checkpoint-summary', '--project', cwd]
              : ['status', '--project', cwd];
        const out = runCtl(args, cwd) || '(no checkpoints found)';
        return {
          content: [{ type: 'text', text: out }],
          details: { action, cwd },
        };
      },
    });
  }

  const handleCommand = async (args, ctx) => {
    const parsed = parseUltracodeCommand(args, configuredDefaultMode, currentMode);
    if (parsed.type === 'status') {
      ctx?.ui?.notify?.(`FreeUltra: current ${currentMode} • default ${configuredDefaultMode}`, 'info');
      return;
    }
    if (parsed.type === 'resume') {
      const info = readCheckpointSummary(parsed.runId, ctx?.cwd);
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

  pi.on('before_agent_start', async (event, ctx) => {
    if (!currentMode || currentMode === 'off') {
      if (event?.systemPromptOptions?.sections) delete event.systemPromptOptions.sections.freeultra;
      return;
    }

    // Prevent ponytail's "smallest/lazy" directive from fighting Ultracode MAX
    suppressConflictingSections(event?.systemPromptOptions, currentMode);

    let instructions = getUltracodeInstructions(currentMode, { host: 'pi' });
    const cp = readCheckpointSummary('', ctx?.cwd);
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
