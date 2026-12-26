import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { pathToFileURL } from 'node:url';
import guardrailsPlugin, {
  applyCompactionContext,
  applyToolExecuteAfter,
  checkToolExecuteBefore,
  detectGitCheckoutKind,
  redactSecrets,
  resolveRealPath,
  setupGuardrails,
} from '../../plugins/ai-town-guardrails.js';
import { getRootDir } from '../../scripts/lib/common.js';
import {
  ensureHermesSkillsJunction,
  getHerdrTemplatesDir,
  normalizeMcpServersForPlatform,
  syncConfigs,
} from '../../scripts/cli/sync-configs.js';
import { buildClaudeHooks, isAiTownGuardHook, mergeClaudeSettings } from '../../scripts/lib/harness-hooks.js';
import {
  evaluatePostToolHook,
  evaluatePreToolHook,
  evaluateStopHook,
  mapHookToolName,
  parseGuardCliArgs,
} from '../../scripts/cli/guard.js';
import { readTownBootLines, resolveCurrentTask } from '../../scripts/lib/guardrails-core.js';
import { AiTownGuardrailsPlugin } from '../../plugins/ai-town-kilo-guardrails.js';
import { makeHookContext, makeTempDir, REPO_ROOT } from './_helpers.js';

describe('W1 Hermes hook adapter', () => {
  const REPO_ROOT = getRootDir();
  const blockedInput = JSON.stringify({
    tool_name: 'Write',
    tool_input: { file_path: '/home/user/.env' },
    cwd: REPO_ROOT,
  });
  const allowedInput = JSON.stringify({
    tool_name: 'Bash',
    tool_input: { command: 'git status' },
    cwd: REPO_ROOT,
  });

  function spawnGuard(args: string[], input: string) {
    return Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), ...args],
      cwd: REPO_ROOT,
      stdin: Buffer.from(input, 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROLE: 'master' },
    });
  }

  it('pre-tool hermes blocked write to .env prints block JSON and exits 0', () => {
    const res = spawnGuard(['pre-tool', '--format', 'hermes'], blockedInput);
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.decision, 'block');
    assert.match(String(out.reason), /\.env secret file/);
    assert.equal(res.stderr.toString(), '');
  });

  it('pre-tool hermes allowed call prints {} and exits 0', () => {
    const res = spawnGuard(['pre-tool', '--format', 'hermes'], allowedInput);
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.toString().trim(), '{}');
    assert.equal(res.stderr.toString(), '');
  });

  it('pre-tool hermes accepts input.args as tool_input fallback', () => {
    const res = spawnGuard(
      ['pre-tool', '--format', 'hermes'],
      JSON.stringify({ tool_name: 'write_file', args: { file_path: '/home/user/.env.local' }, cwd: REPO_ROOT }),
    );
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.decision, 'block');
  });

  it('post-tool hermes allowed call prints {} and exits 0', () => {
    const res = spawnGuard(
      ['post-tool', '--format', 'hermes'],
      JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: REPO_ROOT }),
    );
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.toString().trim(), '{}');
  });

  it('claude pre-tool behavior unchanged (stderr + exit 2 on block)', () => {
    const res = spawnGuard(['pre-tool'], blockedInput);
    assert.equal(res.exitCode, 2);
    assert.match(res.stderr.toString(), /\.env secret file/);
  });
});

// ── W2: Claude PreCompact + fresh install ─────────────────────────────────

describe('Cline/Antigravity/Pi hook adapters', () => {
  const guardPath = path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts');

  function runGuard(format: string, payload: any) {
    return Bun.spawnSync({
      cmd: [process.execPath, guardPath, 'pre-tool', '--format', format],
      cwd: REPO_ROOT,
      stdin: Buffer.from(JSON.stringify(payload), 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: REPO_ROOT },
    });
  }

  it('maps Cline PreToolUse and returns a cancel decision', () => {
    const res = runGuard('cline', {
      preToolUse: { toolName: 'read_file', parameters: { path: '.env' } },
      cwd: REPO_ROOT,
    });
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.cancel, true);
    assert.match(out.errorMessage, /\.env/);
  });

  it('maps Antigravity toolCall.args and returns deny', () => {
    const res = runGuard('agy', {
      toolCall: { name: 'write_file', args: { Path: '.env' } },
      cwd: REPO_ROOT,
    });
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.decision, 'deny');
    assert.match(out.reason, /\.env/);
  });

  it('maps Pi toolName/input and returns allow', () => {
    const res = runGuard('pi', {
      toolName: 'bash',
      input: { command: 'git status' },
      cwd: REPO_ROOT,
    });
    assert.equal(res.exitCode, 0);
    assert.deepEqual(JSON.parse(res.stdout.toString()), { decision: 'allow' });
  });

  it('redacts secrets in Antigravity post-tool output', () => {
    const fakeGh = ['ghp', '1234567890abcdefghij1234567890ab'].join('_');
    const res = Bun.spawnSync({
      cmd: [process.execPath, guardPath, 'post-tool', '--format', 'agy'],
      cwd: REPO_ROOT,
      stdin: Buffer.from(
        JSON.stringify({
          toolName: 'Bash',
          toolInput: { command: 'echo hi' },
          tool_response: { content: `token=${fakeGh}` },
          cwd: REPO_ROOT,
        }),
        'utf8',
      ),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: REPO_ROOT },
    });
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(typeof out.overwriteResult, 'string');
    assert.ok(!out.overwriteResult.includes(fakeGh));
    assert.match(out.overwriteResult, /\[REDACTED\]/);
  });


});

describe('Town boot injection and TTY-safe guard CLI', () => {
  it('readTownBootLines includes role label and active town tasks', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'temp', 'town-state.json'),
      JSON.stringify({
        version: 1,
        tasks: {
          '003': { id: '003', status: 'running', role: 'scout', harness: 'kilo' },
          '004': {
            id: '004',
            status: 'assist_requested',
            role: 'builder',
            harness: 'opencode',
            lastAssistReason: 'tests fail',
          },
          '005': { id: '005', status: 'done', role: 'scout', harness: 'pi' },
        },
      }),
      'utf8',
    );

    fs.mkdirSync(path.join(root, 'skills', 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(root, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: Alpha skill.\n---\n', 'utf8');

    const lines = readTownBootLines(root, 'master');
    assert.equal(lines[0], '[ai-town boot] Role: master | Style: caveman ultra');
    // Static lines first: BOOT pointer + role card, then one-line skill names, dynamic lines last.
    assert.equal(lines[1], 'Boot: follow town/BOOT.md. Role card: town/roles/master.md, then town/MISTAKES.md. Rules: town/RULES.md.');
    assert.equal(lines[2], 'Skills (load matches only, max 3; token-economy always): alpha');
    assert.ok(!lines.some((line) => line.includes('Alpha skill.')));
    const activeIdx = lines.findIndex((line) => line.startsWith('Active town tasks:'));
    assert.ok(activeIdx > 2);
    assert.ok(lines.some((line) => line.startsWith('Active town tasks:') && line.includes('003(scout/kilo)')));
    assert.ok(lines.some((line) => line.startsWith('ASSIST blockers:') && line.includes('004:tests fail')));
    assert.ok(!lines.some((line) => line.includes('005(')));
  });

  it('readTownBootLines handles empty rootDir', () => {
    const lines = readTownBootLines('', 'master');
    assert.equal(lines[0], '[ai-town boot] Role: master | Style: caveman ultra');
    assert.ok(lines[1]?.startsWith('Boot: follow town/BOOT.md.'));
    assert.ok(!lines.some((line) => line.startsWith('Active town tasks:') || line.startsWith('ASSIST blockers:')));
  });

  it('readTownBootLines returns no boot lines when roleless', () => {
    assert.deepEqual(readTownBootLines('', ''), []);
  });

  it('guard.ts boot --role master prints boot lines and exits 0', () => {
    const root = makeTempDir();
    const env: Record<string, string | undefined> = { ...process.env, AI_TOWN_ROOT: root };
    delete env.AI_TOWN_ROLE;

    const res = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'boot', '--role', 'master'],
      cwd: root,
      stdin: Buffer.from(''),
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    });

    assert.equal(res.exitCode, 0, res.stderr.toString());
    assert.equal(res.stdout.toString(), readTownBootLines(root, 'master').join('\n') + '\n');
  });

  it('setupGuardrails session.created injects readTownBootLines', async () => {
    const root = makeTempDir();
    const { hooks, ctx } = makeHookContext();
    await setupGuardrails(ctx, { rootDir: root, role: 'master', homeDir: root, userPrefsDir: root });

    const event: { system: { type: string; text: string }[] } = { system: [] };
    await hooks['session.created'](event);

    const expected = readTownBootLines(root, 'master').join('\n');
    assert.ok(event.system.some((entry) => entry.type === 'text' && entry.text === expected));
  });

  it('AiTownGuardrailsPlugin injects boot lines once into output.system', async () => {
    const root = makeTempDir();
    const savedRoot = process.env.AI_TOWN_ROOT;
    const savedRole = process.env.AI_TOWN_ROLE;
    process.env.AI_TOWN_ROOT = root;
    process.env.AI_TOWN_ROLE = 'master';

    try {
      const hooks = await AiTownGuardrailsPlugin({ directory: root });
      const output = { system: ['existing'] };
      const transform = hooks['experimental.chat.system.transform'];

      await transform({}, output);
      await transform({}, output);

      const expected = readTownBootLines(root, 'master').join('\n');
      assert.equal(output.system.length, 2);
      assert.ok(output.system.includes('existing'));
      assert.ok(output.system.includes(expected));
    } finally {
      if (savedRoot === undefined) delete process.env.AI_TOWN_ROOT;
      else process.env.AI_TOWN_ROOT = savedRoot;
      if (savedRole === undefined) delete process.env.AI_TOWN_ROLE;
      else process.env.AI_TOWN_ROLE = savedRole;
    }
  });

  it('blocks PowerShell Set-Content/Out-File/Add-Content in shell commands', () => {
    assert.throws(
      () =>
        checkToolExecuteBefore({
          tool: 'bash',
          args: { command: 'Set-Content -Path foo.ts -Value "bar"' },
          rootDir: REPO_ROOT,
          role: 'builder',
        }),
      /native edit\/write tools/i,
    );
  });
});

describe('WP-3.5 active-task hooks (scope, G4, memory, graphify, matcher)', () => {
  function makeActiveTaskFixture(opts: { kind?: string; state?: string; withWorktree?: boolean } = {}) {
    const root = makeTempDir();
    const taskId = 'T-261221-99';
    const kind = opts.kind ?? 'build';
    const state = opts.state ?? 'claimed';
    const worktreeDir = path.join(root, '.town-worktrees', taskId);
    if (opts.withWorktree) {
      fs.mkdirSync(path.join(worktreeDir, 'scripts', 'cli'), { recursive: true });
    }
    fs.mkdirSync(path.join(root, 'work', taskId), { recursive: true });
    fs.mkdirSync(path.join(root, 'scripts', 'cli'), { recursive: true });
    fs.mkdirSync(path.join(root, 'other'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'beta'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'town'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'beta'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', '_example'), { recursive: true });

    // board.json intentionally omits scope/repo/worktree (matching task.ts collectBoard).
    fs.writeFileSync(
      path.join(root, 'work', 'board.json'),
      JSON.stringify([
        {
          id: taskId,
          title: 'WP-3.5 fixture task',
          project: 'alpha',
          kind,
          role: 'builder',
          state,
          owner: 'opencode@t113#ses_abc',
          updated: '2026-12-21T16:00:00Z',
        },
      ]),
      'utf8',
    );

    const fmLines = [
      '---',
      `id: ${taskId}`,
      'title: "WP-3.5 fixture task"',
      'project: alpha',
      `kind: ${kind}`,
      'role: builder',
      `repo: ${root.replace(/\\/g, '/')}`,
      'scope:',
      '  - scripts/cli/guard.ts',
      '  - scripts/lib/**',
      `state: ${state}`,
      'owner: opencode@t113#ses_abc',
      ...(opts.withWorktree ? [`worktree: ${worktreeDir.replace(/\\/g, '/')}`] : []),
      '---',
      '## Goal',
      'Test active-task hooks.',
    ];
    fs.writeFileSync(path.join(root, 'work', taskId, 'task.md'), fmLines.join('\n'), 'utf8');
    return { root, taskId, worktreeDir };
  }

  it('resolveCurrentTask hydrates scope, repo, and worktree from work/<id>/task.md', () => {
    const { root, taskId, worktreeDir } = makeActiveTaskFixture({ withWorktree: true });
    const resolved = resolveCurrentTask(root, 't113');
    assert.ok(resolved);
    assert.equal(resolved.id, taskId);
    assert.equal(resolved.project, 'alpha');
    assert.deepEqual(resolved.scope, ['scripts/cli/guard.ts', 'scripts/lib/**']);
    assert.equal(resolved.repo, root.replace(/\\/g, '/'));
    assert.equal(resolved.worktree, worktreeDir.replace(/\\/g, '/'));

    assert.equal(resolveCurrentTask(root, 't999'), null);
    const closed = makeActiveTaskFixture({ state: 'closed' });
    assert.equal(resolveCurrentTask(closed.root, 't113'), null);
  });

  it('allows writes inside scope globs, work/<id>/, and temp/<project>/, and blocks writes outside scope', () => {
    const { root, taskId, worktreeDir } = makeActiveTaskFixture({ withWorktree: true });
    const env = { HC_TERMINAL_ID: 't113' };

    for (const allowedFile of [
      path.join(root, 'scripts', 'cli', 'guard.ts'),
      'scripts/lib/guardrails-core.ts',
      path.join(worktreeDir, 'scripts', 'cli', 'guard.ts'),
      path.join(root, 'work', taskId, 'report.md'),
      path.join(root, 'temp', 'alpha', 'notes.md'),
    ]) {
      const res = evaluatePreToolHook(
        { tool_name: 'Edit', tool_input: { file_path: allowedFile }, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
      );
      assert.equal(res.exitCode, 0, `expected allow for ${allowedFile}: ${res.reason}`);
    }

    for (const blockedFile of [
      path.join(root, 'other', 'x.ts'),
      path.join(root, 'temp', 'beta', 'notes.md'),
      path.join(root, 'scripts', 'cli', 'task.ts'),
    ]) {
      const res = evaluatePreToolHook(
        { tool_name: 'Write', tool_input: { file_path: blockedFile }, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
      );
      assert.equal(res.exitCode, 2, `expected block for ${blockedFile}`);
      assert.match(String(res.reason), /write outside task scope/);
      assert.match(String(res.reason), /scripts\/cli\/guard\.ts/);
    }
  });

  it('blocks G4 cross-project reads via read/grep/glob while exempting _example, system temp dirs, and current project', () => {
    const { root } = makeActiveTaskFixture();
    const env = { HC_TERMINAL_ID: 't113' };

    for (const call of [
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'temp', 'beta', 'secret.md') } },
      { tool_name: 'Grep', tool_input: { pattern: 'foo', path: path.join(root, 'memory', 'projects', 'beta') } },
      { tool_name: 'Glob', tool_input: { pattern: '*.md', directory: path.join(root, 'temp', 'beta') } },
      { tool_name: 'Glob', tool_input: { pattern: '*.md', dir: path.join(root, 'memory', 'projects', 'beta') } },
    ]) {
      const res = evaluatePreToolHook({ ...call, cwd: root }, { rootDir: root, homeDir: root, userPrefsDir: root, role: 'master', env });
      assert.equal(res.exitCode, 2, `expected G4 block for ${call.tool_name}`);
      assert.match(String(res.reason), /G4 cross-project read/);
    }

    for (const allowedCall of [
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'memory', 'projects', '_example', 'README.md') } },
      { tool_name: 'Grep', tool_input: { pattern: 'foo', path: path.join(root, 'temp', 'tasks') } },
      { tool_name: 'Glob', tool_input: { pattern: '*.md', dir: path.join(root, 'temp', 'town') } },
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'temp', 'alpha', 'ok.md') } },
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'memory', 'projects', 'alpha', 'notes.md') } },
    ]) {
      const res = evaluatePreToolHook(
        { ...allowedCall, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'master', env },
      );
      assert.equal(res.exitCode, 0, `expected G4 allow for ${JSON.stringify(allowedCall)}: ${res.reason}`);
    }
  });

  it('enforces memory_store tag requirement and emits non-blocking memory search warnings cleanly per format', () => {
    const { root } = makeActiveTaskFixture();
    const env = { HC_TERMINAL_ID: 't113' };

    const missingTag = evaluatePreToolHook(
      { tool_name: 'mcp__agent-memory__memory_store', tool_input: { content: 'x', tags: ['type:decision'] }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'master', env },
    );
    assert.equal(missingTag.exitCode, 2);
    assert.match(String(missingTag.reason), /memory_store requires tag project:alpha or scope:town/);

    for (const tags of [['project:alpha'], ['scope:town']]) {
      const ok = evaluatePreToolHook(
        { tool_name: 'mcp__agent-memory__memory_store', tool_input: { content: 'x', tags }, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'master', env },
      );
      assert.equal(ok.exitCode, 0);
    }

    const searchWarn = evaluatePreToolHook(
      { tool_name: 'mcp__agent-memory__memory_search', tool_input: { query: 'x', tags: [] }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'master', env },
    );
    assert.equal(searchWarn.exitCode, 0);
    assert.equal(searchWarn.warnings?.length, 1);
    assert.match(searchWarn.warnings![0]!, /prefer tag project:alpha/);

    const searchFiltered = evaluatePreToolHook(
      { tool_name: 'mcp__agent-memory__memory_search', tool_input: { query: 'x', tags: ['project:alpha'] }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'master', env },
    );
    assert.equal(searchFiltered.exitCode, 0);
    assert.equal(searchFiltered.warnings, undefined);

    const guardPath = path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts');
    const warnPayload = JSON.stringify({
      tool_name: 'mcp__agent-memory__memory_search',
      tool_input: { query: 'x', tags: [] },
      cwd: root,
    });
    const claudeRes = Bun.spawnSync({
      cmd: [process.execPath, guardPath, 'pre-tool', '--root', root],
      cwd: root,
      stdin: Buffer.from(warnPayload, 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: root, HC_TERMINAL_ID: 't113' },
    });
    assert.equal(claudeRes.exitCode, 0);
    assert.match(claudeRes.stderr.toString(), /prefer tag project:alpha/);

    for (const [fmt, expectedJson] of [
      ['hermes', {}],
      ['cline', {}],
      ['agy', { decision: 'allow' }],
      ['pi', { decision: 'allow' }],
    ] as const) {
      const fmtRes = Bun.spawnSync({
        cmd: [process.execPath, guardPath, 'pre-tool', '--format', fmt, '--root', root],
        cwd: root,
        stdin: Buffer.from(warnPayload, 'utf8'),
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, AI_TOWN_ROOT: root, HC_TERMINAL_ID: 't113' },
      });
      assert.equal(fmtRes.exitCode, 0);
      assert.deepEqual(JSON.parse(fmtRes.stdout.toString()), expectedJson);
      assert.equal(fmtRes.stderr.toString(), '');
    }
  });

  it('blocks graphify update on build tasks and allows it on graph-refresh tasks', () => {
    const buildFix = makeActiveTaskFixture({ kind: 'build' });
    const blocked = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'graphify update .' }, cwd: buildFix.root },
      { rootDir: buildFix.root, homeDir: buildFix.root, userPrefsDir: buildFix.root, role: 'master', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(blocked.exitCode, 2);
    assert.match(String(blocked.reason), /graphify update is only allowed for graph-refresh tasks/);

    const refreshFix = makeActiveTaskFixture({ kind: 'graph-refresh' });
    const allowed = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'graphify update .' }, cwd: refreshFix.root },
      { rootDir: refreshFix.root, homeDir: refreshFix.root, userPrefsDir: refreshFix.root, role: 'master', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(allowed.exitCode, 0);
  });

  it('passes through when no current task is active for the pane (ad-hoc session)', () => {
    const { root } = makeActiveTaskFixture();
    const env = { HC_TERMINAL_ID: 't999' };

    for (const call of [
      { tool_name: 'Write', tool_input: { file_path: path.join(root, 'other', 'x.ts') } },
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'temp', 'beta', 'secret.md') } },
      { tool_name: 'mcp__agent-memory__memory_store', tool_input: { content: 'x', tags: [] } },
      { tool_name: 'Bash', tool_input: { command: 'graphify update .' } },
    ]) {
      const res = evaluatePreToolHook(
        { ...call, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
      );
      assert.equal(res.exitCode, 0, `expected ad-hoc passthrough for ${call.tool_name}: ${res.reason}`);
    }
  });

  it('buildClaudeHooks expands PreToolUse matcher to include Grep, Glob, and agent-memory MCP tools', () => {
    const hooks = buildClaudeHooks('C:\\Users\\tester\\ai-town');
    assert.equal(
      hooks.PreToolUse?.[0]?.matcher,
      '^(Bash|Write|Edit|MultiEdit|Read|Grep|Glob|mcp__agent-memory__.*)$',
    );
  });

  it('checkScopeWriteBlock handles absolute paths, case-insensitive win32 globs, ? wildcards, and legacy drive-object entries', () => {
    const absDir = makeTempDir();
    const targetDir = path.join(absDir, 'apps', 'api');
    fs.mkdirSync(targetDir, { recursive: true });
    const targetFile = path.join(targetDir, 'a.ts');
    const otherFile = path.join(absDir, 'other', 'b.ts');

    const { root } = makeActiveTaskFixture();
    const boardPath1 = path.join(root, 'work', 'board.json');
    const board1 = JSON.parse(fs.readFileSync(boardPath1, 'utf8'));
    board1[0].scope = [targetDir, 'apps/web/src/?.ts'];
    fs.writeFileSync(boardPath1, JSON.stringify(board1), 'utf8');
    const allowedAbs = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: targetFile }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(allowedAbs.exitCode, 0, allowedAbs.reason);

    const allowedQ = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(root, 'apps', 'web', 'src', 'x.ts') }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(allowedQ.exitCode, 0, allowedQ.reason);

    const deniedOther = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: otherFile }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(deniedOther.exitCode, 2);

    if (process.platform === 'win32') {
      const lowerGlob = `${absDir.toLowerCase().replace(/\\/g, '/')}/apps/**`;
      const fixWin = makeActiveTaskFixture();
      const boardPathWin = path.join(fixWin.root, 'work', 'board.json');
      const boardWin = JSON.parse(fs.readFileSync(boardPathWin, 'utf8'));
      boardWin[0].scope = [lowerGlob];
      fs.writeFileSync(boardPathWin, JSON.stringify(boardWin), 'utf8');
      const allowedCase = evaluatePreToolHook(
        { tool_name: 'Write', tool_input: { file_path: targetFile }, cwd: fixWin.root },
        { rootDir: fixWin.root, homeDir: fixWin.root, userPrefsDir: fixWin.root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
      );
      assert.equal(allowedCase.exitCode, 0, allowedCase.reason);

      // Legacy corrupted YAML object {"\"D\"": "/..."} in board.json
      const m = targetDir.match(/^([A-Za-z]):(.*)$/);
      if (m) {
        const corrupted = { [`"${m[1]}"`]: m[2]!.replace(/\\/g, '/') };
        const fixLegacy = makeActiveTaskFixture();
        const boardPath = path.join(fixLegacy.root, 'work', 'board.json');
        const board = JSON.parse(fs.readFileSync(boardPath, 'utf8'));
        board[0].scope = [corrupted];
        fs.writeFileSync(boardPath, JSON.stringify(board), 'utf8');
        const allowedLegacy = evaluatePreToolHook(
          { tool_name: 'Write', tool_input: { file_path: targetFile }, cwd: fixLegacy.root },
          { rootDir: fixLegacy.root, homeDir: fixLegacy.root, userPrefsDir: fixLegacy.root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
        );
        assert.equal(allowedLegacy.exitCode, 0, allowedLegacy.reason);
      }
    }
  });

  it('short-circuits guard.ts and plugins outside AI_TOWN_ROOT when no town task is active', async () => {
    const root = makeTempDir();
    const outsideDir = makeTempDir();
    const env: Record<string, string | undefined> = { ...process.env, AI_TOWN_ROOT: root };
    delete env.AI_TOWN_ROLE;
    delete env.AI_TOWN_TASK_ID;
    delete env.HC_TERMINAL_ID;

    // Even destructive git / secret paths pass through outside town when no town task is active
    const pre = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'git reset --hard' }, cwd: outsideDir },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
    );
    assert.equal(pre.exitCode, 0);

    const post = evaluatePostToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(outsideDir, 'a.ts') }, cwd: outsideDir },
      { rootDir: root, env },
    );
    assert.equal(post.exitCode, 0);
    assert.equal(fs.existsSync(path.join(root, 'temp', 'guard', 'touched-files.jsonl')), false);

    const stop = evaluateStopHook(
      { cwd: outsideDir },
      { rootDir: root, env: { ...env, AI_TOWN_TASK_ID: '' } },
    );
    assert.equal(stop.exitCode, 0);

    const bootOut = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'boot', '--role', 'master'],
      cwd: outsideDir,
      stdin: Buffer.from(''),
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    });
    assert.equal(bootOut.exitCode, 0);
    assert.equal(bootOut.stdout.toString(), '');

    // CLI pre-tool without cwd in stdin JSON must still fall back to process.cwd() and allow outside town
    const preNoCwd = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'pre-tool', '--format', 'hermes', '--root', root],
      cwd: outsideDir,
      stdin: Buffer.from(JSON.stringify({ tool_name: 'Bash', args: { command: 'git reset --hard' } }), 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    });
    assert.equal(preNoCwd.exitCode, 0);
    assert.deepEqual(JSON.parse(preNoCwd.stdout.toString('utf8')), {});

    const { hooks, ctx } = makeHookContext();
    await setupGuardrails({ ...ctx, directory: outsideDir }, { rootDir: root, role: 'master', homeDir: root, userPrefsDir: root, env });
    const event: { system: { type: string; text: string }[] } = { system: [] };
    await hooks['session.created'](event);
    assert.equal(event.system.length, 0);

    // Active town task for HC_TERMINAL_ID still enforces guardrails even in outsideDir
    const activeFix = makeActiveTaskFixture();
    const activePre = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(outsideDir, 'unscoped.ts') }, cwd: outsideDir },
      { rootDir: activeFix.root, homeDir: activeFix.root, userPrefsDir: activeFix.root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(activePre.exitCode, 2);
  });
});
