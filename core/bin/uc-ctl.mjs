#!/usr/bin/env node
/**
 * uc-ctl.mjs — Ultracode v1.0 Host-Agnostic Local Control CLI.
 *
 * Subcommands:
 *   status [--project <dir>] [--json]
 *   checkpoint-summary [--project <dir>] [--session <id>]
 *   resume <run_id> [--project <dir>] [--session <id>]
 *   rescue-diff <unit_id> <worktree_dir> [--run <run_id>] [--project <dir>] [--session <id>]
 *   trust <repo_dir> | untrust <repo_dir> | is-trusted <repo_dir>
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function stateRoot() {
  const env = (process.env.ULTRACODE_STATE_DIR || '').trim();
  return env ? path.resolve(env) : path.join(os.homedir(), '.ultracode');
}

function projectHash(projectDir) {
  const raw = projectDir || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const norm = path.normalize(path.resolve(raw));
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

function safeSeg(s) {
  return String(s || 'default').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'default';
}

function readJsonSafe(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink()) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function atomicWriteJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    if (fs.lstatSync(filePath).isSymbolicLink()) {
      throw new Error(`Refusing symlink write: ${filePath}`);
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const tmp = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(obj, null, 2) + '\n', null, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

function parseFlags(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function listProjectRuns(projDir, sessionFilter) {
  const root = path.join(stateRoot(), 'runs', projectHash(projDir));
  if (!fs.existsSync(root)) return [];
  const results = [];
  for (const sess of fs.readdirSync(root)) {
    if (sessionFilter && sess !== safeSeg(sessionFilter)) continue;
    const sessDir = path.join(root, sess);
    if (!fs.statSync(sessDir).isDirectory()) continue;
    for (const runId of fs.readdirSync(sessDir)) {
      const runDir = path.join(sessDir, runId);
      if (!fs.statSync(runDir).isDirectory()) continue;
      const manifest = readJsonSafe(path.join(runDir, 'manifest.json')) || { run_id: runId };
      const cpDir = path.join(runDir, 'checkpoints');
      const patchDir = path.join(runDir, 'rescued-patches');
      const checkpoints = fs.existsSync(cpDir) ? fs.readdirSync(cpDir).filter((f) => f.endsWith('.json')) : [];
      const patches = fs.existsSync(patchDir) ? fs.readdirSync(patchDir).filter((f) => f.endsWith('.patch')) : [];
      results.push({
        run_id: runId,
        session_id: sess,
        run_dir: runDir,
        status: manifest.status || 'unknown',
        user_goal: manifest.user_goal || '',
        updated_at: manifest.updated_at || 0,
        checkpoint_count: checkpoints.length,
        rescued_patches: patches.map((p) => path.join(patchDir, p)),
      });
    }
  }
  return results.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
}

function cmdCheckpointSummary(flags) {
  const runs = listProjectRuns(flags.project, flags.session);
  const active = runs.filter((r) => r.status !== 'completed' || r.rescued_patches.length > 0).slice(0, 5);
  if (flags.json) {
    process.stdout.write(JSON.stringify({ runs: active }, null, 2) + '\n');
    return;
  }
  if (!active.length) return;
  const lines = ['[Ultracode Checkpoint Summary — Resumable Runs]'];
  for (const r of active) {
    lines.push(
      `- run_id=${r.run_id} status=${r.status} checkpoints=${r.checkpoint_count} rescued_patches=${r.rescued_patches.length} dir=${r.run_dir}`
    );
    if (r.user_goal) lines.push(`  goal: ${String(r.user_goal).slice(0, 140)}`);
    for (const pp of r.rescued_patches.slice(0, 5)) {
      lines.push(`  patch: ${pp}`);
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
}

function cmdResume(pos, flags) {
  const targetId = pos[0];
  const runs = listProjectRuns(flags.project, flags.session);
  const match = targetId ? runs.find((r) => r.run_id === targetId) : runs[0];
  if (!match) {
    process.stdout.write(JSON.stringify({ ok: false, error: 'No matching run found' }) + '\n');
    process.exit(1);
  }
  const journalPath = path.join(match.run_dir, 'journal.jsonl');
  let okCount = 0;
  let failedCount = 0;
  if (fs.existsSync(journalPath)) {
    const lines = fs.readFileSync(journalPath, 'utf8').split('\n').filter(Boolean);
    for (const ln of lines) {
      try {
        const rec = JSON.parse(ln);
        if (rec.status === 'ok') okCount++;
        else failedCount++;
      } catch {}
    }
  }
  process.stdout.write(
    JSON.stringify(
      {
        ok: true,
        ...match,
        journal_path: journalPath,
        journal_ok: okCount,
        journal_non_ok: failedCount,
      },
      null,
      2
    ) + '\n'
  );
}

function cmdRescueDiff(pos, flags) {
  const [unitId, wtDir] = pos;
  if (!unitId || !wtDir) {
    process.stderr.write('Usage: uc-ctl rescue-diff <unit_id> <worktree_dir> [--run <run_id>]\n');
    process.exit(2);
  }
  const runId = safeSeg(flags.run || 'manual');
  const sess = safeSeg(flags.session || process.env.ULTRACODE_SESSION_ID || 'default');
  const runDir = path.join(stateRoot(), 'runs', projectHash(flags.project || wtDir), sess, runId);
  const patchDir = path.join(runDir, 'rescued-patches');
  fs.mkdirSync(patchDir, { recursive: true });
  const diff = execFileSync('git', ['-C', wtDir, 'diff', 'HEAD'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (!diff.trim()) {
    process.stdout.write(JSON.stringify({ ok: true, rescued: false, reason: 'clean_worktree' }) + '\n');
    return;
  }
  const patchPath = path.join(patchDir, `${safeSeg(unitId)}.patch`);
  const tmp = path.join(patchDir, `.${safeSeg(unitId)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, diff, { mode: 0o600 });
  fs.renameSync(tmp, patchPath);
  process.stdout.write(JSON.stringify({ ok: true, rescued: true, patch_path: patchPath, bytes: Buffer.byteLength(diff) }) + '\n');
}

function trustFile() {
  return path.join(stateRoot(), 'trusted-projects.json');
}

function cmdTrust(action, pos) {
  const target = path.normalize(path.resolve(pos[0] || process.cwd()));
  const data = readJsonSafe(trustFile()) || { projects: [] };
  const set = new Set(Array.isArray(data.projects) ? data.projects : []);
  if (action === 'trust') {
    set.add(target);
    atomicWriteJson(trustFile(), { projects: [...set].sort(), updated_at: Date.now() });
    process.stdout.write(JSON.stringify({ ok: true, trusted: true, project: target }) + '\n');
  } else if (action === 'untrust') {
    set.delete(target);
    atomicWriteJson(trustFile(), { projects: [...set].sort(), updated_at: Date.now() });
    process.stdout.write(JSON.stringify({ ok: true, trusted: false, project: target }) + '\n');
  } else {
    const trusted = set.has(target);
    process.stdout.write(JSON.stringify({ ok: true, trusted, project: target }) + '\n');
    if (!trusted) process.exit(1);
  }
}

const [, , cmd, ...rest] = process.argv;
const { pos, flags } = parseFlags(rest);

switch (cmd) {
  case 'status':
    process.stdout.write(
      JSON.stringify(
        {
          state_root: stateRoot(),
          project_hash: projectHash(flags.project),
          runs: listProjectRuns(flags.project, flags.session),
        },
        null,
        2
      ) + '\n'
    );
    break;
  case 'checkpoint-summary':
    cmdCheckpointSummary(flags);
    break;
  case 'resume':
    cmdResume(pos, flags);
    break;
  case 'rescue-diff':
    cmdRescueDiff(pos, flags);
    break;
  case 'trust':
  case 'untrust':
  case 'is-trusted':
    cmdTrust(cmd, pos);
    break;
  default:
    process.stderr.write(
      'Usage: uc-ctl <status|checkpoint-summary|resume|rescue-diff|trust|untrust|is-trusted> [args]\n'
    );
    process.exit(2);
}
