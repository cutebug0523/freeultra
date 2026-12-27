import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteJson, atomicWriteText, safeReadJson, safeReadText } from './atomic-store.mjs';

export const VALID_MODES = new Set(['off', 'on', 'max', 'review']);

function isVsCodeCopilotRoot(pluginRoot) {
  if (!pluginRoot) return false;
  return (
    pluginRoot.split(/[\\/]+/).includes('agent-plugins') &&
    pluginRoot.toLowerCase().includes('.vscode')
  );
}

export function detectHost(env = process.env) {
  const isCopilot = Boolean(env.COPILOT_PLUGIN_DATA) || isVsCodeCopilotRoot(env.CLAUDE_PLUGIN_ROOT);
  const isCodex = !isCopilot && Boolean(env.PLUGIN_DATA);
  const isQoder = !isCopilot && !isCodex && Boolean(env.QODER_SESSION_ID);
  const isCodeBuddy = !isCopilot && !isCodex && !isQoder && Boolean(env.CODEBUDDY_PLUGIN_ROOT);
  const isCursor = !isCopilot && !isCodex && !isQoder && !isCodeBuddy && Boolean(env.CURSOR_VERSION);

  let hostName = 'claude';
  if (isCopilot) hostName = 'copilot';
  else if (isCodex) hostName = 'codex';
  else if (isQoder) hostName = 'qoder';
  else if (isCodeBuddy) hostName = 'codebuddy';
  else if (isCursor) hostName = 'cursor';

  return { hostName, isCopilot, isCodex, isQoder, isCodeBuddy, isCursor };
}

export function getStateRoot(env = process.env) {
  const custom = (env.ULTRACODE_STATE_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.join(os.homedir(), '.ultracode');
}

export function getHostStateDir(env = process.env) {
  const { hostName } = detectHost(env);
  return path.join(getStateRoot(env), 'hosts', hostName);
}

export function getProjectHash(projectDir) {
  const raw = (projectDir || process.env.CLAUDE_PROJECT_DIR || process.env.CURSOR_PROJECT_DIR || process.cwd()).trim();
  return crypto.createHash('sha256').update(path.normalize(path.resolve(raw))).digest('hex').slice(0, 16);
}

export function sanitizeSeg(s) {
  return String(s || 'default').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'default';
}

export function getModeFilePaths(sessionId = null, projectDir = null) {
  const hostDir = getHostStateDir();
  const pHash = getProjectHash(projectDir);
  const sSeg = sanitizeSeg(sessionId || process.env.ULTRACODE_SESSION_ID || process.env.CLAUDE_SESSION_ID || 'default');
  return {
    sessionModePath: path.join(hostDir, 'modes', pHash, `${sSeg}.mode`),
    projectLatestPath: path.join(hostDir, 'modes', pHash, 'latest.mode'),
    configPath: path.join(getStateRoot(), 'config.json'),
  };
}

export function getDefaultMode() {
  const envMode = (process.env.ULTRACODE_DEFAULT_MODE || '').trim().toLowerCase();
  if (VALID_MODES.has(envMode)) return envMode;
  const cfg = safeReadJson(getModeFilePaths().configPath);
  if (cfg && VALID_MODES.has(cfg.defaultMode)) return cfg.defaultMode;
  return 'max';
}

export function writeDefaultMode(mode) {
  if (!VALID_MODES.has(mode) || mode === 'review') {
    throw new Error(`Invalid default mode: ${mode}`);
  }
  const { configPath } = getModeFilePaths();
  const existing = safeReadJson(configPath) || {};
  existing.defaultMode = mode;
  existing.updatedAt = Date.now();
  atomicWriteJson(configPath, existing);
}

export function readMode(sessionId = null, projectDir = null) {
  const { sessionModePath, projectLatestPath } = getModeFilePaths(sessionId, projectDir);
  const raw = (safeReadText(sessionModePath) || safeReadText(projectLatestPath) || '').trim().toLowerCase();
  return VALID_MODES.has(raw) ? raw : null;
}

export function setMode(mode, sessionId = null, projectDir = null) {
  if (!VALID_MODES.has(mode)) return;
  const { sessionModePath, projectLatestPath } = getModeFilePaths(sessionId, projectDir);
  atomicWriteText(sessionModePath, mode + '\n');
  atomicWriteText(projectLatestPath, mode + '\n');
}

export function clearMode(sessionId = null, projectDir = null) {
  const { sessionModePath, projectLatestPath } = getModeFilePaths(sessionId, projectDir);
  for (const fp of [sessionModePath, projectLatestPath]) {
    try {
      fs.unlinkSync(fp);
    } catch {}
  }
}

export function isDeactivationCommand(prompt) {
  const clean = String(prompt || '')
    .trim()
    .toLowerCase()
    .replace(/[.!?。！？]+$/g, '')
    .trim();
  const exact = new Set([
    'stop ultracode',
    'disable ultracode',
    'turn off ultracode',
    'ultracode off',
    'exit ultracode',
    'normal mode',
    '关闭 ultracode',
    '停止 ultracode',
    '退出 ultracode',
  ]);
  return exact.has(clean);
}

export function writeOut(text) {
  fs.writeSync(1, text);
}

export function writeHookOutput(event, mode, context = '') {
  const { isCopilot, isCodex, isQoder, isCodeBuddy, isCursor } = detectHost();
  if (isCopilot) {
    writeOut(JSON.stringify(event === 'SessionStart' && context ? { additionalContext: context } : {}));
    return;
  }
  if (isCodex || isQoder || isCodeBuddy) {
    const out = {};
    if (context) {
      out.hookSpecificOutput = { hookEventName: event, additionalContext: context };
    }
    writeOut(JSON.stringify(out));
    return;
  }
  if (isCursor) {
    if (!context) return;
    const out = { additional_context: context };
    if (event === 'UserPromptSubmit') out.continue = true;
    writeOut(JSON.stringify(out));
    return;
  }
  // Native Claude Code: SubagentStart & PreToolUse require hookSpecificOutput JSON; SessionStart/UserPromptSubmit accept plain text.
  if (event === 'SubagentStart' || event === 'PreToolUse') {
    writeOut(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: context } }));
    return;
  }
  writeOut(context);
}
