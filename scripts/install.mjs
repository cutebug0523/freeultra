#!/usr/bin/env node
/**
 * scripts/install.mjs — Cross-host installer & validator for Ultracode v1.0.
 *
 * Usage:
 *   node scripts/install.mjs --host <claude|codex|antigravity|all> [--dry-run] [--target-root <dir>]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = { host: 'all', dryRun: false, targetRoot: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--host' && argv[i + 1]) { opts.host = argv[++i]; }
    else if (a === '--target-root' && argv[i + 1]) { opts.targetRoot = path.resolve(argv[++i]); }
  }
  return opts;
}

function copyTree(src, dst, { dryRun, exclude = new Set(['.git', 'node_modules', '__pycache__', '.DS_Store']) }) {
  const copied = [];
  function walk(curSrc, curDst) {
    const entries = fs.readdirSync(curSrc, { withFileTypes: true });
    if (!dryRun) fs.mkdirSync(curDst, { recursive: true });
    for (const ent of entries) {
      if (exclude.has(ent.name)) continue;
      const s = path.join(curSrc, ent.name);
      const d = path.join(curDst, ent.name);
      if (ent.isDirectory()) {
        walk(s, d);
      } else if (ent.isFile()) {
        copied.push(path.relative(SRC_ROOT, s));
        if (!dryRun) {
          fs.copyFileSync(s, d);
          if (s.endsWith('.mjs') || s.endsWith('.sh')) {
            fs.chmodSync(d, 0o755);
          }
        }
      }
    }
  }
  walk(src, dst);
  return copied;
}

function validateManifests() {
  const manifests = [
    '.claude-plugin/plugin.json',
    '.codex-plugin/plugin.json',
    'plugin.json',
    'gemini-extension.json',
    'hooks/claude-codex-hooks.json',
    'hooks/ultracode-ledger-hooks.json',
  ];
  for (const rel of manifests) {
    const full = path.join(SRC_ROOT, rel);
    const raw = fs.readFileSync(full, 'utf8');
    JSON.parse(raw);
  }
  // Ensure zero hardcoded absolute home paths anywhere in distributable files
  const bad = [];
  const homePathRe = /(?:\/Users\/|\/home\/)[a-zA-Z0-9._-]+\//;
  function scan(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', '__pycache__', 'tests'].includes(ent.name)) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) scan(p);
      else if (ent.isFile()) {
        const txt = fs.readFileSync(p, 'utf8');
        if (homePathRe.test(txt)) bad.push(path.relative(SRC_ROOT, p));
      }
    }
  }
  scan(SRC_ROOT);
  if (bad.length) {
    throw new Error(`Hardcoded home path found in: ${bad.join(', ')}`);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  validateManifests();

  const home = opts.targetRoot || os.homedir();
  const targets = {
    antigravity: path.join(home, '.gemini', 'config', 'plugins', 'ultracode'),
    claude: path.join(home, '.claude', 'plugins', 'local', 'ultracode'),
    codex: path.join(home, '.codex', 'plugins', 'ultracode'),
  };

  const selected = opts.host === 'all' ? ['antigravity', 'claude', 'codex'] : [opts.host];
  const report = { ok: true, dryRun: opts.dryRun, installed: [] };

  for (const h of selected) {
    if (!targets[h]) throw new Error(`Unknown host: ${h}`);
    const dst = targets[h];
    const files = copyTree(SRC_ROOT, dst, { dryRun: opts.dryRun });
    // Backward-compatible shim for Antigravity scripts still importing skills/ultracode/scripts/ultracode_runtime.py
    if (h === 'antigravity' && !opts.dryRun) {
      const shimDir = path.join(dst, 'skills', 'ultracode', 'scripts');
      fs.mkdirSync(shimDir, { recursive: true });
      fs.writeFileSync(
        path.join(shimDir, 'ultracode_runtime.py'),
        '"""Compatibility shim forwarding to Ultracode v1.0 core/python/ultracode_runtime.py."""\n' +
          'import importlib.util, sys\n' +
          'from pathlib import Path\n' +
          '_CORE = Path(__file__).resolve().parents[3] / "core" / "python" / "ultracode_runtime.py"\n' +
          'sys.path.insert(0, str(_CORE.parent))\n' +
          '_spec = importlib.util.spec_from_file_location("_uc_core_rt", str(_CORE))\n' +
          '_mod = importlib.util.module_from_spec(_spec)\n' +
          'sys.modules[_spec.name] = _mod\n' +
          '_spec.loader.exec_module(_mod)\n' +
          'globals().update({k: v for k, v in vars(_mod).items() if not k.startswith("__")})\n',
        'utf8'
      );
    }
    report.installed.push({ host: h, dest: dst, fileCount: files.length });
  }

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main();
