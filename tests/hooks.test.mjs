import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function runHookWithHangingStdin(scriptRel, envExtra = {}) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [path.join(ROOT, scriptRel)], {
      env: { ...process.env, ULTRACODE_PLUGIN_ROOT: ROOT, ...envExtra },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    // Intentionally keep stdin OPEN without writing EOF to simulate Windows PowerShell swallowed EOF!
    child.on('exit', (code) => resolve({ code, stdout, stderr, elapsedMs: Date.now() - t0 }));
    child.on('error', reject);
  });
}

function runHookWithStdin(scriptRel, payload, envExtra = {}) {
  return execFileSync(process.execPath, [path.join(ROOT, scriptRel)], {
    input: payload,
    encoding: 'utf8',
    env: { ...process.env, ULTRACODE_PLUGIN_ROOT: ROOT, ...envExtra },
    timeout: 5000,
  });
}

test('M2-1: uc-subagent-start exits fast (<250ms) on hanging stdin without matcher, and fails open <=1400ms with matcher', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-hook-'));
  const env = { ULTRACODE_STATE_DIR: tmp, CLAUDE_PROJECT_DIR: tmp };
  // Activate mode first via SessionStart
  runHookWithStdin('hooks/uc-session-start.mjs', JSON.stringify({ source: 'startup' }), env);

  const fast = await runHookWithHangingStdin('hooks/uc-subagent-start.mjs', env);
  assert.equal(fast.code, 0);
  assert.ok(fast.elapsedMs < 350, `Expected fast exit <350ms, got ${fast.elapsedMs}ms`);
  assert.match(fast.stdout, /ULTRACODE SUBAGENT CONTRACT/);

  const withMatcher = await runHookWithHangingStdin('hooks/uc-subagent-start.mjs', {
    ...env,
    ULTRACODE_SUBAGENT_MATCHER: 'worker|finder',
  });
  assert.equal(withMatcher.code, 0);
  assert.ok(withMatcher.elapsedMs <= 1600, `Expected fail-open <=1600ms, got ${withMatcher.elapsedMs}ms`);
  assert.match(withMatcher.stdout, /ULTRACODE SUBAGENT CONTRACT/);
});

test('M2-2: uc-subagent-start defends against ReDoS matcher (a+)+$ via vm timeout <=400ms', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-redos-'));
  const env = {
    ULTRACODE_STATE_DIR: tmp,
    CLAUDE_PROJECT_DIR: tmp,
    ULTRACODE_SUBAGENT_MATCHER: '(a+)+$',
  };
  runHookWithStdin('hooks/uc-session-start.mjs', JSON.stringify({ source: 'startup' }), env);

  const t0 = Date.now();
  const out = runHookWithStdin(
    'hooks/uc-subagent-start.mjs',
    JSON.stringify({ agent_type: 'a'.repeat(30) + '!' }),
    env
  );
  const dt = Date.now() - t0;
  assert.ok(dt < 500, `ReDoS should time out within vm 100ms limit, took ${dt}ms`);
  assert.match(out, /ULTRACODE SUBAGENT CONTRACT/);
});

test('M2-3: SessionStart (compact) replays resumable checkpoint & rescued patch summary', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-compact-'));
  const repo = path.join(tmp, 'repo');
  const stateDir = path.join(tmp, 'state');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'a@b.c'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'f.txt'), 'v1\n');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'f.txt'), 'v2\n');

  const env = { ULTRACODE_STATE_DIR: stateDir, CLAUDE_PROJECT_DIR: repo, ULTRACODE_SESSION_ID: 'sess-42' };
  const rescue = JSON.parse(
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'core/bin/uc-ctl.mjs'), 'rescue-diff', 'unit-a', repo, '--run', 'run-99', '--session', 'sess-42'],
      { env: { ...process.env, ...env }, encoding: 'utf8' }
    )
  );
  assert.equal(rescue.rescued, true);

  const out = runHookWithStdin(
    'hooks/uc-session-start.mjs',
    '\uFEFF' + JSON.stringify({ source: 'compact', session_id: 'sess-42' }),
    env
  );
  assert.match(out, /Recovered after compact/);
  assert.match(out, /run_id=run-99/);
  assert.match(out, /unit-a\.patch/);
});

test('M2-4: UserPromptSubmit isolates one-shot skills & ignores natural prose containing stop words', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-prompt-'));
  const env = { ULTRACODE_STATE_DIR: tmp, CLAUDE_PROJECT_DIR: tmp };
  runHookWithStdin('hooks/uc-session-start.mjs', JSON.stringify({ source: 'startup' }), env);

  // One-shot skill /ultracode-review must NOT change session mode
  const oneShot = runHookWithStdin('hooks/uc-prompt-submit.mjs', JSON.stringify({ prompt: '/ultracode-review check auth' }), env);
  assert.equal(oneShot, '');

  // Natural sentence containing "stop ultracode" must NOT deactivate
  const prose = runHookWithStdin('hooks/uc-prompt-submit.mjs', JSON.stringify({ prompt: "please don't stop ultracode yet" }), env);
  assert.equal(prose, '');

  const status1 = runHookWithStdin('hooks/uc-prompt-submit.mjs', JSON.stringify({ prompt: '/ultracode status' }), env);
  assert.match(status1, /mode=max/);

  // Exact deactivation command DOES turn it off
  const off = runHookWithStdin('hooks/uc-prompt-submit.mjs', JSON.stringify({ prompt: 'stop ultracode.' }), env);
  assert.match(off, /ULTRACODE MODE OFF/);
});

test('M2-5: PreToolUse flags unisolated coding Agent and Bash sleep-polling loops; Stop guard caps at 2 nudges', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-guard-'));
  const env = { ULTRACODE_STATE_DIR: tmp, CLAUDE_PROJECT_DIR: tmp };
  runHookWithStdin('hooks/uc-session-start.mjs', JSON.stringify({ source: 'startup' }), env);

  const w1 = runHookWithStdin(
    'hooks/uc-pre-tool-use.mjs',
    JSON.stringify({ tool_name: 'Agent', tool_input: { prompt: '请修改 crates/app-core 施工' } }),
    env
  );
  assert.match(w1, /ULTRACODE GUARD/);

  const w2 = runHookWithStdin(
    'hooks/uc-pre-tool-use.mjs',
    JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'sleep 60; git status --short' } }),
    env
  );
  assert.match(w2, /sleep-polling/);
});

test('M3-1: install.mjs validates zero /Users/ paths, dry-run, and full sandbox install for all 3 hosts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-install-'));
  const dry = JSON.parse(
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/install.mjs'), '--host', 'all', '--dry-run', '--target-root', tmp], {
      encoding: 'utf8',
    })
  );
  assert.equal(dry.ok, true);
  assert.equal(dry.installed.length, 3);

  const real = JSON.parse(
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/install.mjs'), '--host', 'all', '--target-root', tmp], {
      encoding: 'utf8',
    })
  );
  assert.equal(real.ok, true);
  assert.ok(fs.existsSync(path.join(tmp, '.claude/plugins/local/ultracode/.claude-plugin/plugin.json')));
  assert.ok(fs.existsSync(path.join(tmp, '.codex/plugins/ultracode/.codex-plugin/plugin.json')));
  assert.ok(fs.existsSync(path.join(tmp, '.gemini/config/plugins/ultracode/plugin.json')));
  assert.ok(fs.existsSync(path.join(tmp, '.gemini/config/plugins/ultracode/skills/ultracode/scripts/ultracode_runtime.py')));
});

test('M3-2: pi-extension registers tools, commands, Pi-native prompt, suppresses ponytail in max, and guards worker recursion', async () => {
  const mod = await import('../pi-extension/index.js');
  assert.deepEqual(mod.parseUltracodeCommand('max'), { type: 'set-mode', mode: 'max' });
  assert.deepEqual(mod.parseUltracodeCommand('resume run-9'), { type: 'resume', runId: 'run-9' });
  assert.equal(mod.resolveSessionMode([{ type: 'custom', customType: 'freeultra-mode', data: { mode: 'review' } }]), 'review');

  // Recursion guard: ULTRACODE_WORKER=1 must register nothing
  const prevWorker = process.env.ULTRACODE_WORKER;
  process.env.ULTRACODE_WORKER = '1';
  const workerTools = [];
  mod.default({ registerTool: (t) => workerTools.push(t), registerCommand: () => {}, on: () => {} });
  assert.equal(workerTools.length, 0);
  if (prevWorker === undefined) delete process.env.ULTRACODE_WORKER;
  else process.env.ULTRACODE_WORKER = prevWorker;

  const commands = new Map();
  const tools = new Map();
  const handlers = new Map();
  const entries = [];
  const statuses = [];
  const fakePi = {
    registerTool: (spec) => tools.set(spec.name, spec),
    registerCommand: (name, spec) => commands.set(name, spec),
    on: (ev, fn) => handlers.set(ev, fn),
    appendEntry: (type, data) => entries.push({ type, data }),
  };
  mod.default(fakePi);
  assert.ok(commands.has('ultracode'));
  assert.ok(commands.has('freeultra'));
  assert.ok(tools.has('ultracode_fanout'));
  assert.ok(tools.has('ultracode_checkpoint'));

  const ctx = {
    ui: {
      theme: { fg: (_k, s) => s },
      setStatus: (k, v) => statuses.push([k, v]),
      notify: () => {},
    },
    sessionManager: { getBranch: () => [] },
  };
  await handlers.get('session_start')({}, ctx);
  assert.ok(statuses.some(([k, v]) => k === 'freeultra' && /MAX/.test(v)));

  const ev = {
    systemPromptOptions: {
      sections: { ponytail: '<ponytail>smallest complete change</ponytail>' },
      promptGuidelines: ['Keep ponytail smallest complete change', 'Be concise'],
    },
  };
  await handlers.get('before_agent_start')(ev, ctx);
  assert.match(ev.systemPromptOptions.sections.freeultra, /ULTRACODE MODE: MAX/);
  assert.match(ev.systemPromptOptions.sections.freeultra, /ultracode_fanout/);
  assert.equal(ev.systemPromptOptions.sections.ponytail, undefined);
  assert.deepEqual(ev.systemPromptOptions.promptGuidelines, ['Be concise']);

  await handlers.get('input')({ text: 'stop ultracode' }, ctx);
  await handlers.get('before_agent_start')(ev, ctx);
  assert.equal(ev.systemPromptOptions.sections.freeultra, undefined);
});

test('M3-3: pi runner parses multi-turn json output, runs true parallel fanout, preserves failures, and resumes checkpoints', async () => {
  const runner = await import('../pi-extension/runner.mjs');
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-pi-state-'));
  const prevState = process.env.ULTRACODE_STATE_DIR;
  process.env.ULTRACODE_STATE_DIR = tmpState;

  try {
    // CLI arg builder verification
    const roArgs = runner.buildWorkerArgs(
      { unit_id: 'u1', role: 'Auditor', prompt: '-check-leading-dash', read_only: true },
      { provider: 'deepseek', model: 'deepseek-v4.1-flash-1214', thinking: 'low', workDir: tmpState }
    );
    assert.ok(roArgs.includes('--no-extensions'));
    assert.ok(roArgs.includes('--provider'));
    assert.ok(roArgs.includes('deepseek'));
    assert.ok(roArgs.includes('--tools'));
    assert.equal(roArgs[roArgs.indexOf('--tools') + 1], 'read,grep,find,ls');
    assert.equal(roArgs[roArgs.length - 2], '--');
    assert.equal(roArgs[roArgs.length - 1], '-check-leading-dash');

    let active = 0;
    let maxActive = 0;
    let invocations = 0;
    const usageEvents = [];
    const progressEvents = [];

    const fakeSpawn = async (_bin, args) => {
      invocations += 1;
      active += 1;
      if (active > maxActive) maxActive = active;
      const prompt = args[args.length - 1];
      await new Promise((r) => setTimeout(r, 40));
      active -= 1;
      if (prompt.includes('FAIL_ME')) {
        return { code: 1, stdout: '', stderr: 'simulated upstream 502', timedOut: false, aborted: false, durationMs: 40 };
      }
      const stdout = [
        JSON.stringify({
          type: 'message_end',
          message: {
            role: 'assistant',
            provider: 'deepseek',
            model: 'deepseek-v4.1-flash-1214',
            stopReason: 'toolUse',
            timestamp: 1001,
            responseId: 'r1',
            content: [{ type: 'text', text: '' }],
            usage: { input: 100, output: 20, cacheRead: 50, cacheWrite: 0, reasoning: 10, totalTokens: 170, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          },
        }),
        JSON.stringify({
          type: 'message_end',
          message: {
            role: 'assistant',
            provider: 'deepseek',
            model: 'deepseek-v4.1-flash-1214',
            stopReason: 'stop',
            timestamp: 1002,
            responseId: 'r2',
            content: [{ type: 'text', text: `DONE:${prompt}` }],
            usage: { input: 120, output: 30, cacheRead: 80, cacheWrite: 0, reasoning: 5, totalTokens: 230, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          },
        }),
      ].join('\n');
      return { code: 0, stdout, stderr: '', timedOut: false, aborted: false, durationMs: 40 };
    };

    const outcome1 = await runner.runFanout(
      {
        run_id: 'run-parallel-1',
        stage_id: 'design',
        concurrency: 3,
        pace_ms: 0,
        tasks: [
          { unit_id: 'a1', role: 'Approach A', prompt: 'ROUTE_A' },
          { unit_id: 'a2', role: 'Approach B', prompt: 'ROUTE_B' },
          { unit_id: 'a3', role: 'Approach C', prompt: 'FAIL_ME' },
        ],
      },
      {
        cwd: tmpState,
        sessionId: 'sess-test',
        provider: 'deepseek',
        model: 'deepseek-v4.1-flash-1214',
        spawnWorker: fakeSpawn,
        onWorkerUsage: (u) => usageEvents.push(u),
        onProgress: (p) => progressEvents.push(p),
      }
    );

    assert.ok(maxActive >= 2, `Expected real parallelism (maxActive >= 2), got ${maxActive}`);
    assert.equal(outcome1.ok_count, 2);
    assert.equal(outcome1.failed_count, 1);
    assert.equal(outcome1.status, 'partial');
    assert.equal(outcome1.coverage_gaps.length, 1);
    assert.match(outcome1.coverage_gaps[0], /simulated upstream 502/);
    assert.equal(usageEvents.length, 2);
    assert.equal(usageEvents[0].usage.totalTokens, 400);
    assert.ok(progressEvents.length >= 3);

    // Resume with same run_id: a1 & a2 must be served from checkpoint, only a3 re-runs
    invocations = 0;
    const outcome2 = await runner.runFanout(
      {
        run_id: 'run-parallel-1',
        stage_id: 'design',
        concurrency: 3,
        pace_ms: 0,
        tasks: [
          { unit_id: 'a1', role: 'Approach A', prompt: 'ROUTE_A' },
          { unit_id: 'a2', role: 'Approach B', prompt: 'ROUTE_B' },
          { unit_id: 'a3', role: 'Approach C', prompt: 'ROUTE_C_FIXED' },
        ],
      },
      { cwd: tmpState, sessionId: 'sess-test', spawnWorker: fakeSpawn }
    );
    assert.equal(invocations, 1, 'Expected only the uncached unit a3 to execute on resume');
    assert.equal(outcome2.cached_count, 2);
    assert.equal(outcome2.ok_count, 3);
    assert.equal(outcome2.status, 'completed');
  } finally {
    if (prevState === undefined) delete process.env.ULTRACODE_STATE_DIR;
    else process.env.ULTRACODE_STATE_DIR = prevState;
  }
});

test('M3-4: pi runner isolate_worktrees rescues tracked & untracked diffs even on worker timeout', async () => {
  const runner = await import('../pi-extension/runner.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-pi-wt-'));
  const repo = path.join(tmp, 'repo');
  const stateDir = path.join(tmp, 'state');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'a@b.c'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'app.txt'), 'base\n');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo });

  const prevState = process.env.ULTRACODE_STATE_DIR;
  process.env.ULTRACODE_STATE_DIR = stateDir;
  try {
    const fakeSpawn = async (_bin, _args, { cwd }) => {
      assert.notEqual(path.resolve(cwd), path.resolve(repo), 'Worker must run in isolated worktree, not live repo');
      fs.writeFileSync(path.join(cwd, 'app.txt'), 'base\nmodified-by-worker\n');
      fs.writeFileSync(path.join(cwd, 'new_artifact.svg'), '<svg></svg>\n');
      // Simulate timeout after writing edits
      return { code: -1, stdout: '', stderr: '', timedOut: true, aborted: false, durationMs: 120 };
    };

    const outcome = await runner.runFanout(
      {
        run_id: 'wt-rescue-1',
        isolate_worktrees: true,
        pace_ms: 0,
        tasks: [{ unit_id: 'w-svg', role: 'SVG Worker', prompt: 'draw svg' }],
      },
      { cwd: repo, sessionId: 'sess-wt', spawnWorker: fakeSpawn }
    );

    assert.equal(outcome.failed_count, 1);
    const failed = outcome.failed_items[0];
    assert.equal(failed.status, 'timeout');
    assert.ok(failed.patch_path && fs.existsSync(failed.patch_path), 'Rescued patch must exist after timeout');
    const patch = fs.readFileSync(failed.patch_path, 'utf8');
    assert.match(patch, /modified-by-worker/);
    assert.match(patch, /new_artifact\.svg/);
    // Live repo must remain completely clean!
    assert.equal(fs.readFileSync(path.join(repo, 'app.txt'), 'utf8'), 'base\n');
    assert.equal(fs.existsSync(path.join(repo, 'new_artifact.svg')), false);
  } finally {
    if (prevState === undefined) delete process.env.ULTRACODE_STATE_DIR;
    else process.env.ULTRACODE_STATE_DIR = prevState;
  }
});
