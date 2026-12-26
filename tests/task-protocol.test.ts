import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildCallbackMessage, deliverCallback, isFailureCode, parseFrontmatter, readFacts } from '../scripts/lib/task-model.js';

function mkRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'town-task-'));
}

function runTask(root: string, args: string[], extraEnv: Record<string, string> = {}) {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'scripts/cli/task.ts', ...args],
    cwd: path.resolve(import.meta.dir, '..'),
    env: {
      ...process.env,
      TOWN_ROOT: root,
      NO_COLOR: '1',
      TOWN_HC_BIN: path.join(root, 'hc-missing'),
      HC_TERMINAL_ID: 't9w',
      HC_HARNESS: 'opencode',
      CLAUDE_SESSION_ID: 's1',
      OPENCODE_SESSION_ID: '',
      HC_SESSION_ID: '',
      HC_MASTER_PANE: 't109',
      ...extraEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exit: proc.exitCode,
    out: new TextDecoder().decode(proc.stdout).trim(),
    err: new TextDecoder().decode(proc.stderr).trim(),
  };
}

function todayIdDate(d = new Date()): string {
  const yy = String(d.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe('task.ts new / id allocation', () => {
  test('allocates next id and avoids collision with v1 temp/tasks id', () => {
    const root = mkRoot();
    roots.push(root);
    const date = todayIdDate();
    // v1-style existing task in temp/tasks should block T-<date>-01
    fs.mkdirSync(path.join(root, 'temp', 'tasks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'temp', 'tasks', `T-${date}-01-builder.md`), '# old v1\n', 'utf8');

    const res = runTask(root, [
      'new',
      '--title', 'Test task',
      '--project', 'ai-town',
      '--kind', 'build',
      '--role', 'builder',
      '--repo', root,
    ]);
    expect(res.exit).toBe(0);
    expect(res.out).toContain(`T-${date}-02`);

    const taskPath = path.join(root, 'work', `T-${date}-02`, 'task.md');
    expect(fs.existsSync(taskPath)).toBe(true);
    const content = fs.readFileSync(taskPath, 'utf8');
    expect(content).toContain(`id: T-${date}-02`);
    expect(content).toContain('## Goal');
    expect(content).toContain('## Acceptance');

    const logPath = path.join(root, 'work', `T-${date}-02`, 'log.jsonl');
    const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!);
    expect(entry.from).toBeNull();
    expect(entry.to).toBe('draft');
    expect(entry.by).toBe('task-cli');
    expect(typeof entry.ts).toBe('string');
  });

  test('parseFrontmatter preserves Windows drive paths in scope as strings and keeps list-of-objects', () => {
    const raw = [
      '---',
      'id: T-261226-99',
      'scope:',
      '  - D:/Projects/soul/backend/apps/api/src/modules/support',
      '  - C:\\work\\repo\\src\\**',
      '  - "D:/quoted/path/**"',
      'checks:',
      '  - cmd: bun test',
      '    exit: 0',
      '---',
      '',
    ].join('\n');
    const fm = parseFrontmatter<{ scope: unknown[]; checks: unknown[] }>(raw);
    expect(fm.scope).toEqual([
      'D:/Projects/soul/backend/apps/api/src/modules/support',
      'C:\\work\\repo\\src\\**',
      'D:/quoted/path/**',
    ]);
    expect(fm.checks).toEqual([{ cmd: 'bun test', exit: 0 }]);
  });

  test('increments within same date when work/ already has id', () => {
    const root = mkRoot();
    roots.push(root);
    const date = todayIdDate();
    fs.mkdirSync(path.join(root, 'work', `T-${date}-03`), { recursive: true });
    fs.writeFileSync(path.join(root, 'work', `T-${date}-03`, 'task.md'), '---\nid: T-' + date + '-03\n---\n', 'utf8');

    const res = runTask(root, [
      'new', '--title', 'Another', '--project', 'ai-town', '--kind', 'recon', '--role', 'scout', '--repo', root,
    ]);
    expect(res.exit).toBe(0);
    expect(res.out).toContain(`T-${date}-04`);
  });
});

describe('task.ts lint', () => {
  test('validates golden examples', () => {
    const root = path.resolve(import.meta.dir, '..');
    for (const name of ['task-build.md', 'task-recon.md']) {
      const res = runTask(root, ['lint', path.join(root, 'town', 'examples', name), '--json']);
      expect(res.exit).toBe(0);
      const body = JSON.parse(res.out);
      expect(body.ok).toBe(true);
      expect(body.issues).toEqual([]);
    }
  });

  test('rejects raw templates', () => {
    const root = path.resolve(import.meta.dir, '..');
    const res = runTask(root, ['lint', path.join(root, 'town', 'templates', 'task.md'), '--json']);
    expect(res.exit).toBe(2);
    const body = JSON.parse(res.out);
    expect(body.ok).toBe(false);
    expect(body.issues.length).toBeGreaterThan(0);
    // template uses placeholders that should fail schema
    const msgs = body.issues.map((i: { message: string }) => i.message).join(' | ');
    expect(msgs).toMatch(/placeholder|match|scope|proof|repo/i);
  });

  test('fails on missing headings / bad id', () => {
    const root = mkRoot();
    roots.push(root);
    const bad = path.join(root, 'bad.md');
    fs.writeFileSync(bad, `---
id: nope
title: Hi
project: ai-town
kind: build
role: builder
repo: ${root.replace(/\\/g, '/')}
scope: []
proof: []
budget:
  tier: medium
---

## Goal
x
`, 'utf8');
    const res = runTask(root, ['lint', bad, '--json']);
    expect(res.exit).toBe(2);
    const body = JSON.parse(res.out);
    expect(body.ok).toBe(false);
    const paths = body.issues.map((i: { path: string; message: string }) => `${i.path}:${i.message}`).join('\n');
    expect(paths).toContain('id');
    expect(paths).toContain('scope');
    expect(paths).toContain('proof');
    expect(paths).toContain('missing heading');
  });
});

describe('task.ts board', () => {
  test('generates board.json and table output', () => {
    const root = mkRoot();
    roots.push(root);
    const date = todayIdDate();
    const id = `T-${date}-01`;
    const dir = path.join(root, 'work', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'task.md'), `---
id: ${id}
title: Board test
project: ai-town
kind: docs
role: builder
repo: ${root.replace(/\\/g, '/')}
scope: []
proof:
  - echo ok
budget:
  tier: fast
reuse: t10b
state: draft
---

## Goal
Test board

## Context
- none

## Constraints
- none

## Acceptance
- board shows row

## Out of scope
- none
`, 'utf8');
    fs.writeFileSync(path.join(dir, 'log.jsonl'), JSON.stringify({ ts: '2026-12-21T00:00:00.000Z', from: null, to: 'draft', by: 'test' }) + '\n', 'utf8');

    const res = runTask(root, ['board', '--json']);
    expect(res.exit).toBe(0);
    const body = JSON.parse(res.out);
    expect(body.ok).toBe(true);
    expect(body.count).toBe(1);
    expect(body.rows[0].id).toBe(id);
    expect(body.rows[0].state).toBe('draft');
    expect(body.rows[0].owner).toBe('t10b');
    expect(body.rows[0].updated).toBe('2026-12-21T00:00:00.000Z');

    const boardPath = path.join(root, 'work', 'board.json');
    expect(fs.existsSync(boardPath)).toBe(true);
    const board = JSON.parse(fs.readFileSync(boardPath, 'utf8'));
    expect(board).toHaveLength(1);
    expect(board[0].title).toBe('Board test');

    const tableRes = runTask(root, ['board', '--table']);
    expect(tableRes.exit).toBe(0);
    expect(tableRes.out).toContain('Town Board');
    expect(tableRes.out).toContain(id);
    expect(tableRes.out).toContain('draft');
  });
});

// ── WP-1.3: state machine + callbacks ───────────────────────────────────────

interface MakeOpts {
  project?: string;
  role?: string;
  kind?: string;
  state?: string;
  owner?: string;
  proof?: string[];
  scope?: string[];
  repo?: string;
  title?: string;
  logTs?: string;
  goal?: string;
  plan?: string;
}

function makeTask(root: string, id: string, opts: MakeOpts = {}): string {
  const dir = path.join(root, 'work', id);
  fs.mkdirSync(dir, { recursive: true });
  const scope = opts.scope ?? ['scripts/**'];
  const proof = opts.proof ?? ['echo ok'];
  const content = [
    '---',
    `id: ${id}`,
    `title: ${opts.title ?? 'Transition test'}`,
    `project: ${opts.project ?? 'ai-town'}`,
    `kind: ${opts.kind ?? 'docs'}`,
    `role: ${opts.role ?? 'builder'}`,
    `repo: ${(opts.repo ?? root).replace(/\\/g, '/')}`,
    'scope:',
    ...(scope.length ? scope.map((s) => `  - ${s}`) : ['  []']),
    'proof:',
    ...(proof.length ? proof.map((c) => `  - ${JSON.stringify(c)}`) : ['  []']),
    'budget:',
    '  tier: fast',
    'reuse: t9w',
    `plan: ${opts.plan ?? 'inline'}`,
    `state: ${opts.state ?? 'draft'}`,
    ...(opts.owner ? [`owner: ${opts.owner}`] : []),
    '---',
    '',
    '## Goal',
    opts.goal ?? 'test',
    '',
    '## Context',
    '- none',
    '',
    '## Constraints',
    '- none',
    '',
    '## Acceptance',
    '- proof[0] runs ok',
    '',
    '## Out of scope',
    '- none',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'task.md'), content, 'utf8');
  if (opts.logTs) {
    fs.writeFileSync(
      path.join(dir, 'log.jsonl'),
      JSON.stringify({ ts: opts.logTs, from: null, to: opts.state ?? 'draft', by: 'test' }) + '\n',
      'utf8',
    );
  }
  return dir;
}

function stateOf(root: string, id: string): string {
  const raw = fs.readFileSync(path.join(root, 'work', id, 'task.md'), 'utf8');
  return /^state:\s*(\S+)/m.exec(raw)?.[1] ?? '';
}

function fieldOf(root: string, id: string, key: string): string {
  const raw = fs.readFileSync(path.join(root, 'work', id, 'task.md'), 'utf8');
  return new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(raw)?.[1]?.trim() ?? '';
}

function logOf(root: string, id: string): Array<Record<string, unknown>> {
  return fs.readFileSync(path.join(root, 'work', id, 'log.jsonl'), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

function outboxOf(root: string, id: string): string {
  const p = path.join(root, 'work', id, 'outbox.txt');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

function makeReport(dir: string, id: string, outcome = 'done'): void {
  fs.writeFileSync(path.join(dir, 'report.md'), `---
id: ${id}
author: opencode@t9w#s1
outcome: ${outcome}
codes: []
changed: []
proof_run: []
---

## Summary
- done
`, 'utf8');
}

function makeVerify(dir: string, id: string, verdict: string, verifier: string): void {
  fs.writeFileSync(path.join(dir, 'verify.md'), `---
id: ${id}
verifier: ${verifier}
verdict: ${verdict}
proof_rerun: []
scope_violations: []
codes: []
---

## Acceptance check
- 1/1 ok

## Findings
- Important: none
`, 'utf8');
}

const VERIFIER = { CLAUDE_SESSION_ID: 's2', HC_HARNESS: 'claude' };

describe('task.ts transitions', () => {
  test('happy path: ready -> claim -> heartbeat -> submit -> verify -> close', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-01`;
    const dir = makeTask(root, id);

    expect(runTask(root, ['ready', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('ready');
    expect(runTask(root, ['claim', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('claimed');
    expect(fieldOf(root, id, 'owner')).toBe('opencode@t9w#s1');
    expect(outboxOf(root, id)).toContain(`CLAIM ${id} t9w work/${id}/task.md`);
    expect(runTask(root, ['heartbeat', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('in_progress');

    makeReport(dir, id);
    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('submitted');
    expect(outboxOf(root, id)).toContain(`DONE ${id} work/${id}/report.md`);

    makeVerify(dir, id, 'pass', 'claude@t9v#s2');
    expect(runTask(root, ['verify', id], VERIFIER).exit).toBe(0);
    expect(stateOf(root, id)).toBe('verifying');
    expect(runTask(root, ['close', id], VERIFIER).exit).toBe(0);
    expect(stateOf(root, id)).toBe('closed');
    expect(outboxOf(root, id)).toContain(`CLOSE ${id} pass work/${id}/verify.md`);

    const log = logOf(root, id);
    expect(log.map((e) => e.command)).toEqual(['ready', 'claim', 'heartbeat', 'submit', 'verify', 'close']);
    const board = JSON.parse(fs.readFileSync(path.join(root, 'work', 'board.json'), 'utf8')) as Array<{ state: string }>;
    expect(board[0]?.state).toBe('closed');
    const events = fs.readFileSync(path.join(root, 'temp', 'events.jsonl'), 'utf8');
    expect(events).toContain('task.close');
  });

  test('block -> resume round trip with ASSIST callback', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-02`;
    makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);

    const blocked = runTask(root, ['block', id, 'need scope', '--code', 'scope']);
    expect(blocked.exit).toBe(0);
    expect(stateOf(root, id)).toBe('blocked');
    expect(logOf(root, id).at(-1)?.code).toBe('scope');
    expect(outboxOf(root, id)).toContain(`ASSIST ${id} scope: need scope`);

    expect(runTask(root, ['resume', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('in_progress');
  });

  test('awaiting_user round trip restores previous state', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-03`;
    makeTask(root, id);
    expect(runTask(root, ['ready', id]).exit).toBe(0);

    const asked = runTask(root, ['await-user', id, 'which repo?']);
    expect(asked.exit).toBe(0);
    expect(stateOf(root, id)).toBe('awaiting_user');
    expect(fieldOf(root, id, 'awaiting_from')).toBe('ready');
    expect(outboxOf(root, id)).toContain(`ASK ${id} work/${id}/task.md: which repo?`);

    expect(runTask(root, ['resume', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('ready');
    expect(fieldOf(root, id, 'awaiting_from')).toBe('');
  });

  test('reject -> resume loop, then loop breaker at two rejections', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-04`;
    const dir = makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);
    makeReport(dir, id);
    expect(runTask(root, ['submit', id]).exit).toBe(0);

    expect(runTask(root, ['verify', id], VERIFIER).exit).toBe(0);
    expect(runTask(root, ['reject', id, 'fix tests'], VERIFIER).exit).toBe(0);
    expect(stateOf(root, id)).toBe('rejected');
    expect(outboxOf(root, id)).toContain(`REWORK ${id} verify.md#findings 1`);
    expect(runTask(root, ['resume', id], VERIFIER).exit).toBe(0);
    expect(stateOf(root, id)).toBe('in_progress');

    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(runTask(root, ['verify', id], VERIFIER).exit).toBe(0);
    expect(runTask(root, ['reject', id, 'still wrong'], VERIFIER).exit).toBe(0);
    const third = runTask(root, ['resume', id], VERIFIER);
    expect(third.exit).toBe(1);
    expect(third.err).toContain('Max rejection loops');
    expect(stateOf(root, id)).toBe('rejected');
  });

  test('verify refuses self-verification', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-05`;
    const dir = makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);
    makeReport(dir, id);
    expect(runTask(root, ['submit', id]).exit).toBe(0);

    const self = runTask(root, ['verify', id]); // same harness + session as author
    expect(self.exit).toBe(1);
    expect(self.err).toContain('Self-verify refused');
    expect(stateOf(root, id)).toBe('submitted');
  });

  test('close requires verify.md with verdict pass and re-runs proof', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-06`;
    const dir = makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);
    makeReport(dir, id);
    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(runTask(root, ['verify', id], VERIFIER).exit).toBe(0);

    const missing = runTask(root, ['close', id], VERIFIER);
    expect(missing.exit).toBe(1);
    expect(missing.err).toContain('requires verify.md');

    makeVerify(dir, id, 'reject', 'claude@t9v#s2');
    const failed = runTask(root, ['close', id], VERIFIER);
    expect(failed.exit).toBe(1);
    expect(failed.err).toContain('verdict must be pass');

    // proof from task front-matter is re-run in the task repo and exits recorded
    const proofTask = `T-${todayIdDate()}-07`;
    const proofDir = makeTask(root, proofTask, { proof: ['echo ok'] });
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, proofTask]).exit).toBe(0);
    makeReport(proofDir, proofTask);
    expect(runTask(root, ['submit', proofTask]).exit).toBe(0);
    makeVerify(proofDir, proofTask, 'pass', 'claude@t9v#s2');
    expect(runTask(root, ['verify', proofTask], VERIFIER).exit).toBe(0);
    expect(runTask(root, ['close', proofTask], VERIFIER).exit).toBe(0);
    const proof = fs.readFileSync(path.join(proofDir, 'proof.jsonl'), 'utf8').trim();
    expect(JSON.parse(proof)).toMatchObject({ cmd: 'echo ok', exit: 0 });
    expect(logOf(root, proofTask).at(-1)?.proof).toBeDefined();
  });

  test('submit lints report.md', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-08`;
    const dir = makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);

    const missing = runTask(root, ['submit', id]);
    expect(missing.exit).toBe(1);
    expect(missing.err).toContain('requires report.md');

    makeReport(dir, id, 'bogus');
    const bad = runTask(root, ['submit', id]);
    expect(bad.exit).toBe(1);
    expect(bad.err).toContain('outcome');

    makeReport(dir, id);
    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('submitted');
  });

  test('ready runs DoR lint', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-09`;
    makeTask(root, id, { title: '<placeholder>' });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('DoR failed');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('build claim creates worktree and takes writer lock', () => {
    const root = mkRoot();
    roots.push(root);
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const init = Bun.spawnSync({ cmd: ['git', 'init', '-q'], cwd: repo, stdout: 'pipe', stderr: 'pipe' });
    expect(init.exitCode).toBe(0);
    const commit = Bun.spawnSync({
      cmd: ['git', '-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', 'init'],
      cwd: repo, stdout: 'pipe', stderr: 'pipe',
    });
    expect(commit.exitCode).toBe(0);
    const id = `T-${todayIdDate()}-10`;
    makeTask(root, id, {
      kind: 'build',
      repo,
      scope: ['scripts/**'],
      proof: ['echo ok'],
      goal: ['1. clone', '2. build', '3. test'].join('\n'),
    });
    expect(runTask(root, ['ready', id]).exit).toBe(0);
    expect(runTask(root, ['claim', id]).exit).toBe(0);
    const wt = fieldOf(root, id, 'worktree');
    expect(wt).toContain('.town-worktrees');
    expect(fs.existsSync(wt)).toBe(true);
    expect(logOf(root, id).at(-1)?.worktree).toBe(wt);
    expect(fs.existsSync(path.join(repo, 'temp', '.locks'))).toBe(false);
  });

  test('refuses at least five illegal transitions', () => {
    const cases: Array<{ cmd: string; state: string }> = [
      { cmd: 'claim', state: 'draft' },
      { cmd: 'heartbeat', state: 'draft' },
      { cmd: 'submit', state: 'draft' },
      { cmd: 'verify', state: 'draft' },
      { cmd: 'close', state: 'submitted' },
      { cmd: 'reject', state: 'draft' },
      { cmd: 'resume', state: 'draft' },
      { cmd: 'ready', state: 'claimed' },
    ];
    const root = mkRoot();
    roots.push(root);
    cases.forEach((c, i) => {
      const id = `T-${todayIdDate()}-${String(20 + i).padStart(2, '0')}`;
      makeTask(root, id, { state: c.state });
      const res = runTask(root, [c.cmd, id]);
      expect(res.exit).toBe(1);
      expect(res.err).toContain('Illegal transition');
      expect(stateOf(root, id)).toBe(c.state);
    });
  });

  test('archive moves old closed tasks to _archive and regenerates board', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-11`;
    makeTask(root, id, { state: 'closed', logTs: '2020-01-02T00:00:00.000Z' });
    const res = runTask(root, ['archive', '--older', '7d', '--json']);
    expect(res.exit).toBe(0);
    const dest = path.join(root, 'work', '_archive', '2020-01', id);
    expect(fs.existsSync(path.join(dest, 'task.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'work', id))).toBe(false);
    expect(fs.readFileSync(path.join(dest, 'task.md'), 'utf8')).toContain('state: archived');
    const board = JSON.parse(fs.readFileSync(path.join(root, 'work', 'board.json'), 'utf8')) as unknown[];
    expect(board).toHaveLength(0);
    expect(JSON.parse(res.out).archived).toHaveLength(1);
  });
});

describe('callback delivery injection', () => {
  test('buildCallbackMessage follows pointer-only grammar', () => {
    expect(buildCallbackMessage('DONE', 'T-261220-03', ['', 'work/T-261220-03/report.md']))
      .toBe('DONE T-261220-03 work/T-261220-03/report.md');
    expect(buildCallbackMessage('ASSIST', 'T-261220-03', ['scope', '', 'need write to scripts/lib/lock.ts']))
      .toBe('ASSIST T-261220-03 scope: need write to scripts/lib/lock.ts');
    const ask = buildCallbackMessage('ASK', 'T-261220-03', ['work/T-261220-03/task.md', '', 'x'.repeat(200)]);
    expect(ask.length).toBe('ASK T-261220-03 work/T-261220-03/task.md: '.length + 120);
  });

  test('deliverCallback retries once then queues to outbox', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-${todayIdDate()}-12`;
    makeTask(root, id);

    const sends: string[][] = [];
    const ok = deliverCallback({
      root, id, message: 'DONE ' + id, bin: 'hc-fake', master: 't109',
      send: (bin, args) => { sends.push([bin, ...args]); return { status: 0 }; },
    });
    expect(ok.ok).toBe(true);
    expect(sends).toEqual([['hc-fake', 'send', 't109', `DONE ${id}`]]);
    expect(outboxOf(root, id)).toBe('');

    let calls = 0;
    const failed = deliverCallback({
      root, id, message: `ASSIST ${id} scope: blocked`, bin: 'hc-fake', master: 't109',
      send: () => { calls++; return { status: 1 }; },
    });
    expect(calls).toBe(2);
    expect(failed.ok).toBe(false);
    expect(failed.warning).toContain('outbox.txt');
    expect(outboxOf(root, id)).toContain(`ASSIST ${id} scope: blocked`);
  });
});

// ── WP-1.4: Definition of Ready + failure codes ───────────────────────────

describe('WP-1.4: Definition of Ready + failure codes', () => {
  function dorTask(root: string, id: string, overrides: Partial<{
    kind: string; proof: string[]; scope: string[]; project: string;
    acceptance: string; openQuestions: string;
  }> = {}): string {
    const kind = overrides.kind ?? 'build';
    const proof = overrides.proof ?? (kind === 'recon' ? [] : ['echo ok']);
    const scope = overrides.scope ?? (kind === 'build' ? [] : ['scripts/**']);
    const project = overrides.project ?? 'ai-town';
    const acceptance = overrides.acceptance ?? '- proof[0] runs ok';
    const openQuestions = overrides.openQuestions ?? '';
    const content = [
      '---',
      `id: ${id}`,
      'title: Dor test',
      `project: ${project}`,
      `kind: ${kind}`,
      'role: builder',
      `repo: ${root.replace(/\\/g, '/')}`,
      'scope:',
      ...(scope.length ? scope.map((s) => `  - ${s}`) : ['  []']),
      'proof:',
      ...(proof.length ? proof.map((c) => `  - ${JSON.stringify(c)}`) : ['  []']),
      'budget:',
      '  tier: fast',
      'reuse: t9w',
      'plan: inline',
      'state: draft',
      '---',
      '',
      '## Goal',
      'x',
      '',
      '## Context',
      '- none',
      '',
      '## Constraints',
      '- none',
      '',
      '## Acceptance',
      acceptance,
      '',
      ...(openQuestions ? ['## Open questions', '- ' + openQuestions, ''] : []),
      '## Out of scope',
      '- none',
      '',
    ].join('\n');
    const dir = path.join(root, 'work', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'task.md'), content, 'utf8');
    return dir;
  }

  test('ready rejects missing proof for non-recon', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-30`;
    dorTask(root, id, { kind: 'docs', proof: [] });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('DoR failed');
    expect(res.err).toContain('proof');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('ready rejects empty scope for build', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-31`;
    dorTask(root, id, { kind: 'build', scope: [] });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('scope');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('ready rejects acceptance bullet not mapped to proof or manual', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-32`;
    dorTask(root, id, { kind: 'build', acceptance: '- something unchecked' });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('acceptance');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('ready accepts manual acceptance without proof reference', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-33`;
    dorTask(root, id, { kind: 'build', scope: ['scripts/**'], acceptance: '- manual: review screenshot' });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(0);
    expect(stateOf(root, id)).toBe('ready');
  });

  test('ready rejects missing project', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-34`;
    dorTask(root, id, { project: '' });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('project');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('ready rejects non-empty Open questions', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-35`;
    dorTask(root, id, { openQuestions: 'why is this hard?' });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('Open questions');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('ready lists all violations at once', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-36`;
    dorTask(root, id, {
      kind: 'build', proof: ['echo ok'], scope: [], project: '',
      acceptance: '- unchecked', openQuestions: 'why?',
    });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('scope');
    expect(res.err).toContain('project');
    expect(res.err).toContain('acceptance');
    expect(res.err).toContain('Open questions');
    expect(stateOf(root, id)).toBe('draft');
  });

  test('block --code rejects codes outside failure enum', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-37`;
    makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);
    const res = runTask(root, ['block', id, 'weird reason', '--code', 'not-a-code']);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('block --code must be one of');
    expect(stateOf(root, id)).toBe('in_progress');
  });

  test('block --code accepts every failure code', { timeout: 30000 }, () => {
    const root = mkRoot(); roots.push(root);
    const codes = ['scope', 'permission', 'missing-context', 'ambiguous-spec',
      'env-broken', 'test-flaky', 'tool-error', 'budget'];
    codes.forEach((code, i) => {
      const id = `T-${todayIdDate()}-${String(38 + i).padStart(2, '0')}`;
      makeTask(root, id);
      for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);
      const res = runTask(root, ['block', id, 'r', '--code', code]);
      expect(res.exit).toBe(0);
      expect(stateOf(root, id)).toBe('blocked');
    });
  });

  test('isFailureCode enum membership', () => {
    expect(isFailureCode('scope')).toBe(true);
    expect(isFailureCode('budget')).toBe(true);
    expect(isFailureCode('nope')).toBe(false);
    expect(isFailureCode('')).toBe(false);
  });
});

// ── WP-1.6: fact ledger ───────────────────────────────────────────────────

describe('WP-1.6: fact ledger', () => {
  test('fact add -> ls round trip', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-40`;
    makeTask(root, id);

    const add = runTask(root, ['fact', 'add', id,
      '--kind', 'decision', '--claim', 'use bun', '--evidence', 'read task-model.ts',
      '--conf', 'high']);
    expect(add.exit).toBe(0);
    expect(add.out).toContain(`fact f1 added to ${id}`);

    const ls = runTask(root, ['fact', 'ls', id]);
    expect(ls.exit).toBe(0);
    expect(ls.out).toContain('f1 decision high');
    expect(ls.out).toContain('use bun');

    // second fact id is f2
    const add2 = runTask(root, ['fact', 'add', id,
      '--kind', 'risk', '--claim', 'slow', '--evidence', 'no benchmarks']);
    expect(add2.exit).toBe(0);
    expect(add2.out).toContain('fact f2 added to');

    const ls2 = runTask(root, ['fact', 'ls', id]);
    expect(ls2.out).toContain('f1 ');
    expect(ls2.out).toContain('f2 ');
  });

  test('fact ls filters by kind', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-41`;
    makeTask(root, id);
    runTask(root, ['fact', 'add', id, '--kind', 'decision', '--claim', 'c1', '--evidence', 'e1']);
    runTask(root, ['fact', 'add', id, '--kind', 'risk', '--claim', 'c2', '--evidence', 'e2']);
    const ls = runTask(root, ['fact', 'ls', id, '--kind', 'risk']);
    expect(ls.exit).toBe(0);
    expect(ls.out).toContain('c2');
    expect(ls.out).not.toContain('c1');
  });

  test('fact ls --json', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-42`;
    makeTask(root, id);
    runTask(root, ['fact', 'add', id, '--kind', 'decision', '--claim', 'c1', '--evidence', 'e1']);
    const res = runTask(root, ['fact', 'ls', id, '--json']);
    expect(res.exit).toBe(0);
    const body = JSON.parse(res.out);
    expect(body.ok).toBe(true);
    expect(body.count).toBe(1);
    expect(body.facts[0].claim).toBe('c1');
  });

  test('fact add rejects empty evidence', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-43`;
    makeTask(root, id);
    const res = runTask(root, ['fact', 'add', id, '--kind', 'decision', '--claim', 'c', '--evidence', '']);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('fact');
    expect(res.err).toContain('evidence');
  });

  test('fact add rejects invalid kind', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-44`;
    makeTask(root, id);
    const res = runTask(root, ['fact', 'add', id, '--kind', 'nonsense', '--claim', 'c', '--evidence', 'e']);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('kind');
  });

  test('fact add rejects invalid conf', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-45`;
    makeTask(root, id);
    const res = runTask(root, ['fact', 'add', id, '--kind', 'decision', '--claim', 'c', '--evidence', 'e', '--conf', 'ultra']);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('conf');
  });

  test('fact refute appends refutes kind with ref', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-46`;
    makeTask(root, id);
    runTask(root, ['fact', 'add', id, '--kind', 'decision', '--claim', 'c1', '--evidence', 'e1']);
    const res = runTask(root, ['fact', 'refute', id, 'f1', '--claim', 'wrong', '--evidence', 'proof']);
    expect(res.exit).toBe(0);
    expect(res.out).toContain(`fact f2 refutes f1 on ${id}`);
    const ls = runTask(root, ['fact', 'ls', id, '--kind', 'refutes']);
    expect(ls.out).toContain('refutes');
    expect(ls.out).toContain('wrong');
  });

  test('concurrent fact appends do not corrupt', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-47`;
    makeTask(root, id);

    const N = 8;
    const procs = Array.from({ length: N }, (_, i) =>
      Bun.spawnSync({
        cmd: [process.execPath, 'scripts/cli/task.ts', 'fact', 'add', id,
          '--kind', 'command', '--claim', `cmd-${i}`, '--evidence', `ev-${i}`, '--conf', 'med'],
        cwd: path.resolve(import.meta.dir, '..'),
        env: { ...process.env, TOWN_ROOT: root, NO_COLOR: '1' },
        stdout: 'pipe', stderr: 'pipe',
      }),
    );
    let ok = 0;
    for (const p of procs) {
      if (p.exitCode === 0) ok++;
    }
    expect(ok).toBe(N);

    const facts = readFacts(root, id);
    expect(facts.length).toBe(N);
    const ids = facts.map((f) => f.id).sort();
    expect(ids).toEqual(Array.from({ length: N }, (_, i) => `f${i + 1}`));
    const claims = new Set(facts.map((f) => f.claim));
    expect(claims.size).toBe(N);
  });
});

// ── WP-2.2: gate build claim on accepted plan ───────────────────────────────

describe('WP-2.2: gate build claim on accepted plan', () => {
  function buildTask(root: string, id: string, overrides: Partial<{
    plan: string; goal: string; planMd: string;
  }> = {}): void {
    const git = (args: string[]) =>
      Bun.spawnSync({ cmd: ['git', ...args], cwd: root, stdout: 'pipe', stderr: 'pipe' });
    git(['init', '-q']);
    git(['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', 'init']);
    makeTask(root, id, {
      kind: 'build',
      repo: root,
      scope: ['scripts/**'],
      proof: ['echo ok'],
      plan: overrides.plan ?? 'inline',
      goal: overrides.goal ?? 'test',
    });
    if (overrides.planMd) {
      fs.writeFileSync(
        path.join(root, 'work', id, 'plan.md'),
        overrides.planMd,
        'utf8',
      );
    }
  }

  test('build claim succeeds when plan.md has accepted section', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-60`;
    buildTask(root, id, {
      planMd: [
        '---',
        `id: ${id}`,
        'project: ai-town',
        'status: draft',
        '---',
        '',
        '## Approach',
        'x',
        '',
        '## Steps',
        '1. do it',
        '',
        '## Accepted',
        'master-pane on 2026-12-21',
        '',
      ].join('\n'),
    });
    expect(runTask(root, ['ready', id]).exit).toBe(0);
    const claimRes = runTask(root, ['claim', id]);
    expect(claimRes.exit).toBe(0);
    expect(stateOf(root, id)).toBe('claimed');
  });

  test('build claim succeeds when plan is inline with >= 3 numbered Goal steps', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-61`;
    buildTask(root, id, {
      plan: 'inline',
      goal: [
        '1. write the code',
        '2. run the tests',
        '3. ship it',
      ].join('\n'),
    });
    expect(runTask(root, ['ready', id]).exit).toBe(0);
    const claimRes2 = runTask(root, ['claim', id]);
    expect(claimRes2.exit).toBe(0);
    expect(stateOf(root, id)).toBe('claimed');
  });

  test('build claim refuses when plan not accepted, delivers ASSIST callback', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-62`;
    buildTask(root, id, {
      plan: 'inline',
      goal: 'just do it', // fewer than 3 numbered steps
    });
    const res = runTask(root, ['ready', id]);
    expect(res.exit).toBe(0);
    const refused = runTask(root, ['claim', id]);
    expect(refused.exit).toBe(1);
    expect(refused.err).toContain('plan not accepted');
    // state unchanged
    expect(stateOf(root, id)).toBe('ready');
    // ASSIST callback queued in outbox
    const outbox = path.join(root, 'work', id, 'outbox.txt');
    expect(fs.existsSync(outbox)).toBe(true);
    expect(fs.readFileSync(outbox, 'utf8')).toContain('ASSIST ');
    expect(fs.readFileSync(outbox, 'utf8')).toContain('ambiguous-spec');
    expect(fs.readFileSync(outbox, 'utf8')).toContain('plan not accepted');
  });

  test('build claim refuses when no plan at all', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-63`;
    buildTask(root, id, {
      plan: 'inline',
      goal: 'test', // no numbered steps
    });
    const refused = runTask(root, ['ready', id]);
    expect(refused.exit).toBe(0);
    const claimRes = runTask(root, ['claim', id]);
    expect(claimRes.exit).toBe(1);
    expect(claimRes.err).toContain('plan not accepted');
    expect(stateOf(root, id)).toBe('ready');
  });
});

// ── WP-2.5: independent verifier clean re-run and verify-pack ──────────────

describe('WP-2.5: verifier clean re-run and verify-pack', () => {
  function makeGitRepo(root: string): string {
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git(['init', '-q']);
    git(['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', 'init']);
    const sha = git(['rev-parse', 'HEAD']);
    return sha.stdout.trim();
  }

  function submitTask(root: string, id: string, kind = 'build'): void {
    makeTask(root, id, { kind, repo: root, scope: ['scripts/**'], proof: ['echo ok'], plan: 'inline', goal: ['1. x','2. y','3. z'].join('\n') });
    expect(runTask(root, ['ready', id]).exit).toBe(0);
    expect(runTask(root, ['claim', id]).exit).toBe(0);
    expect(runTask(root, ['heartbeat', id]).exit).toBe(0);
    const dir = path.join(root, 'work', id);
    fs.writeFileSync(
      path.join(dir, 'report.md'),
      '---\n' +
      `id: ${id}\n` +
      'author: verifier@t9v#s2\n' +
      'outcome: done\n' +
      'codes: []\n' +
      'changed: []\n' +
      'proof_run: []\n' +
      '---\n\n## Summary\n- ok\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'verify.md'),
      '---\n' +
      `id: ${id}\n` +
      'verifier: verifier@t9v#s2\n' +
      'verdict: pass\n' +
      'proof_rerun: []\n' +
      'scope_violations: []\n' +
      'codes: []\n' +
      '---\n\n## Acceptance check\n- ok\n',
      'utf8',
    );
    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('submitted');
  }

  function submitAndVerify(root: string, id: string, kind = 'build'): void {
    submitTask(root, id, kind);
    const verifierEnv = {
      ...process.env,
      CLAUDE_SESSION_ID: 's2',
      HC_HARNESS: 'claude',
      OPENCODE_SESSION_ID: '',
      HC_SESSION_ID: '',
    };
    expect(runTask(root, ['verify', id], verifierEnv).exit).toBe(0);
    expect(stateOf(root, id)).toBe('verifying');
  }

  const VERIFIER_ENV = {
    ...process.env,
    CLAUDE_SESSION_ID: 's2',
    HC_HARNESS: 'claude',
    OPENCODE_SESSION_ID: '',
    HC_SESSION_ID: '',
  };

  test('close passes with accepted commit and clean proof re-run', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-70`;
    const commit = makeGitRepo(root);
    submitAndVerify(root, id, 'build');
    const reportPath = path.join(root, 'work', id, 'report.md');
    let report = fs.readFileSync(reportPath, 'utf8');
    report = report.replace('codes: []', `codes: []\ncommit: ${commit}`);
    fs.writeFileSync(reportPath, report, 'utf8');
    const res = runTask(root, ['close', id], VERIFIER_ENV);
    expect(res.exit).toBe(0);
    expect(stateOf(root, id)).toBe('closed');
    const verify = fs.readFileSync(path.join(root, 'work', id, 'verify.md'), 'utf8');
    expect(verify).toContain('proof_rerun');
  });

  test('close refuses on failing proof re-run', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-71`;
    const commit = makeGitRepo(root);
    submitAndVerify(root, id, 'build');
    const taskPath = path.join(root, 'work', id, 'task.md');
    let taskMd = fs.readFileSync(taskPath, 'utf8');
    taskMd = taskMd.replace('proof:', 'proof:\n  - exit 1');
    fs.writeFileSync(taskPath, taskMd, 'utf8');
    const reportPath = path.join(root, 'work', id, 'report.md');
    let report = fs.readFileSync(reportPath, 'utf8');
    report = report.replace('codes: []', `codes: []\ncommit: ${commit}`);
    fs.writeFileSync(reportPath, report, 'utf8');
    const res = runTask(root, ['close', id], VERIFIER_ENV);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('proof re-run failed');
    expect(stateOf(root, id)).toBe('verifying');
  });

  test('close refuses on scope violation', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-72`;
    const commit = makeGitRepo(root);
    // commit a file outside scope AFTER the initial commit
    fs.writeFileSync(path.join(root, 'outside.txt'), 'x', 'utf8');
    spawnSync('git', ['add', 'outside.txt'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['commit', '-qm', 'add outside'], { cwd: root, encoding: 'utf8' });
    const commit2 = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    submitAndVerify(root, id, 'build');
    const reportPath = path.join(root, 'work', id, 'report.md');
    let report = fs.readFileSync(reportPath, 'utf8');
    report = report.replace('codes: []', `codes: []\ncommit: ${commit2}`);
    fs.writeFileSync(reportPath, report, 'utf8');
    const res = runTask(root, ['close', id], VERIFIER_ENV);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('scope violation');
    expect(stateOf(root, id)).toBe('verifying');
  });

  test('verify-pack excludes report.md body', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-73`;
    makeGitRepo(root);
    submitTask(root, id, 'build');
    const res = runTask(root, ['verify-pack', id]);
    expect(res.exit).toBe(0);
    const body = JSON.parse(res.out);
    expect(body.task).toContain('## Goal');
    expect(body.report_frontmatter).toBeDefined();
    expect(JSON.stringify(body)).not.toContain('## Summary');
  });

  test('close refuses when verifier tier lower than author for risk: high', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-74`;
    const commit = makeGitRepo(root);
    submitAndVerify(root, id, 'build');
    // make author tier high + risk: high, verifier tier medium
    const taskPath = path.join(root, 'work', id, 'task.md');
    let taskMd = fs.readFileSync(taskPath, 'utf8');
    taskMd = taskMd.replace('plan: inline', 'plan: inline\nrisk: high\nbudget_tier: high');
    fs.writeFileSync(taskPath, taskMd, 'utf8');
    const reportPath = path.join(root, 'work', id, 'report.md');
    let report = fs.readFileSync(reportPath, 'utf8');
    report = report.replace('codes: []', `codes: []\ncommit: ${commit}`);
    fs.writeFileSync(reportPath, report, 'utf8');
    const verifyPath = path.join(root, 'work', id, 'verify.md');
    let verifyMd = fs.readFileSync(verifyPath, 'utf8');
    verifyMd = verifyMd.replace('codes: []', 'codes: []\nbudget_tier: medium');
    fs.writeFileSync(verifyPath, verifyMd, 'utf8');
    const res = runTask(root, ['close', id], VERIFIER_ENV);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('verifier tier');
    expect(stateOf(root, id)).toBe('verifying');
  });

  test('reject detects flaky proof and routes ASSIST to ops', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-75`;
    const commit = makeGitRepo(root);
    makeTask(root, id, { kind: 'build', repo: root, scope: ['scripts/**'], plan: 'inline', goal: ['1. x','2. y','3. z'].join('\n') });
    expect(runTask(root, ['ready', id]).exit).toBe(0);
    expect(runTask(root, ['claim', id]).exit).toBe(0);
    expect(runTask(root, ['heartbeat', id]).exit).toBe(0);
    const dir = path.join(root, 'work', id);
    fs.writeFileSync(
      path.join(dir, 'report.md'),
      '---\n' +
      `id: ${id}\n` +
      'author: verifier@t9v#s2\n' +
      'outcome: done\n' +
      'codes: []\n' +
      'changed: []\n' +
      'proof_run: []\n' +
      '---\n\n## Summary\n- ok\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'verify.md'),
      '---\n' +
      `id: ${id}\n` +
      'verifier: verifier@t9v#s2\n' +
      'verdict: pass\n' +
      'proof_rerun: []\n' +
      'scope_violations: []\n' +
      'codes: []\n' +
      '---\n\n## Acceptance check\n- ok\n',
      'utf8',
    );
    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(runTask(root, ['verify', id], VERIFIER_ENV).exit).toBe(0);

    // flaky proof: exits 0 on first run, 1 on second run (deterministic alternation).
    const stateFile = path.join(root, '.flaky_state');
    fs.writeFileSync(stateFile, '0', 'utf8');
    const flaky = path.join(root, 'flaky.js');
    fs.writeFileSync(
      flaky,
      'const fs = require("fs");\n' +
      'const f = process.argv[1];\n' +
      'let n = +(fs.readFileSync(f, "utf8") || 0) + 1;\n' +
      'fs.writeFileSync(f, String(n));\n' +
      'process.exit(n === 1 ? 0 : 1);\n',
      'utf8',
    );
    const proofCmd = `node flaky.js "${stateFile}"`;
    const taskPath = path.join(root, 'work', id, 'task.md');
    let taskMd = fs.readFileSync(taskPath, 'utf8');
    taskMd = taskMd.replace(/proof:\n\s+- .*/, 'proof:\n  - ' + proofCmd);
    fs.writeFileSync(taskPath, taskMd, 'utf8');

    const res = runTask(root, ['reject', id, 'flaky'], VERIFIER_ENV);
    expect(res.exit).toBe(0);
    const outbox = fs.readFileSync(path.join(root, 'work', id, 'outbox.txt'), 'utf8');
    expect(outbox).toContain('ASSIST ');
    expect(outbox).toContain('test-flaky');
    expect(outbox).toContain('ops');
  });
});

// ── WP-1.7: context injection on claim ──────────────────────────────────────

describe('WP-1.7: context injection on claim', () => {
  test('claim creates work/<id>/context.md with sections in order', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-60`;
    makeTask(root, id, { state: 'ready', kind: 'docs' });
    expect(runTask(root, ['claim', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('claimed');

    const ctx = fs.readFileSync(path.join(root, 'work', id, 'context.md'), 'utf8');
    expect(ctx).toContain('# Task Context');
    const p1 = ctx.indexOf('## Project Context');
    const p2 = ctx.indexOf('## Facts');
    const p3 = ctx.indexOf('## Glossary');
    expect(p1).toBeGreaterThanOrEqual(0);
    expect(p2).toBeGreaterThanOrEqual(0);
    expect(p3).toBeGreaterThanOrEqual(0);
    expect(p1 < p2 && p2 < p3).toBe(true);
  });

  test('claim injects matching glossary terms into context.md Glossary section', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-70`;

    // glossaryTerms reads root/town/glossary.md; write it into the temp root.
    fs.mkdirSync(path.join(root, 'town'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'town', 'glossary.md'),
      '# Town v2 Glossary\n\n- task.ts\n- DoR\n- worktree\n- fact ledger\n- handoff\n- ASSIST\n- board\n- scope\n',
      'utf8',
    );

    // Task body contains glossary terms (case-insensitive match against body).
    const taskMd = [
      '---',
      `id: ${id}`,
      'title: Glossary test',
      'project: ai-town',
      'kind: docs',
      'role: builder',
      `repo: ${root.replace(/\\/g, '/')}`,
      'scope:',
      '  - scripts/**',
      'proof:',
      '  - echo ok',
      'budget:',
      '  tier: fast',
      'reuse: t9w',
      'plan: inline',
      'state: ready',
      '---',
      '',
      '## Goal',
      'test glossary',
      '',
      '## Context',
      '- board scope DoR task.ts worktree fact ledger handoff ASSIST',
      '',
      '## Constraints',
      '- none',
      '',
      '## Acceptance',
      '- glossary terms matched',
      '',
      '## Out of scope',
      '- none',
      '',
    ].join('\n');

    const dir = path.join(root, 'work', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'task.md'), taskMd, 'utf8');

    expect(runTask(root, ['claim', id]).exit).toBe(0);
    expect(stateOf(root, id)).toBe('claimed');

    const ctx = fs.readFileSync(path.join(dir, 'context.md'), 'utf8');
    const p1 = ctx.indexOf('## Project Context');
    const p2 = ctx.indexOf('## Facts');
    const p3 = ctx.indexOf('## Glossary');
    expect(p1 < p2 && p2 < p3).toBe(true);

    for (const term of ['task.ts', 'DoR', 'worktree', 'fact ledger', 'handoff', 'ASSIST', 'board', 'scope']) {
      expect(ctx).toContain(`- ${term}`);
    }
  });

  test('claim renders role card identity with project stack and domain', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-80`;
    makeTask(root, id, { state: 'ready', kind: 'docs', project: 'demo' });

    fs.mkdirSync(path.join(root, 'town', 'roles'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'town', 'roles', 'builder.md'),
      '---\ntools.allow: [read]\npaths.write: [work/]\n---\n## Identity\nSenior engineer in {{PROJECT_STACK}} for {{PROJECT_DOMAIN}}.\n\n## Optimize for  \nDiff size.\n',
      'utf8',
    );
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'demo'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'memory', 'projects', 'demo', 'README.md'),
      '---\nstack: TypeScript/Bun\ndomain: accounting\n---\n',
      'utf8',
    );

    expect(runTask(root, ['claim', id]).exit).toBe(0);
    const ctx = fs.readFileSync(path.join(root, 'work', id, 'context.md'), 'utf8');
    expect(ctx).toContain('Role (builder): Senior engineer in TypeScript/Bun for accounting.');
    expect(ctx).not.toContain('{{PROJECT_STACK}}');
    expect(ctx).not.toContain('{{PROJECT_DOMAIN}}');
  });
});

// ── WP-2.1: intent/spec/plan artifacts and accept stamps ────────────────────

describe('WP-2.1: intent/spec/plan artifacts and accept stamps', () => {
  const intentHeadMd = [
    '---',
    'id: T-261221-90',
    'project: ai-town',
    'owner: master',
    'status: draft',
    '---',
    '',
    '## Problem',
    'Users cannot retry.',
    '',
    '## Outcome',
    'Retries work.',
    '',
    '## Why now',
    'Transient failures.',
    '',
    '## Non-goals',
    '- none',
    '',
    '## Success signals',
    '- tests pass',
    '',
  ].join('\n');

  function writeArtifact(root: string, id: string, file: string, content: string): void {
    const dir = path.join(root, 'work', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), content, 'utf8');
  }

  test('intent new creates intent.md from template', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-90`;
    const res = runTask(root, ['intent', 'new', id, '--project', 'ai-town', '--title', 'Retry']);
    expect(res.exit).toBe(0);
    expect(res.out).toContain(`${id} intent.md`);
    const content = fs.readFileSync(path.join(root, 'work', id, 'intent.md'), 'utf8');
    expect(content).toContain(`id: ${id}`);
    expect(content).toContain('project: ai-town');
    expect(content).toContain('## Problem');
    expect(fs.existsSync(path.join(root, 'work', id, 'task.md'))).toBe(false);
  });

  test('spec new creates spec.md from template', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-91`;
    const res = runTask(root, ['spec', 'new', id]);
    expect(res.exit).toBe(0);
    expect(fs.readFileSync(path.join(root, 'work', id, 'spec.md'), 'utf8')).toContain(`id: ${id}`);
  });

  test('plan new creates plan.md from template', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-92`;
    const res = runTask(root, ['plan', 'new', id]);
    expect(res.exit).toBe(0);
    expect(fs.readFileSync(path.join(root, 'work', id, 'plan.md'), 'utf8')).toContain(`id: ${id}`);
  });

  test('accept refuses when required heading missing', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-93`;
    writeArtifact(root, id, 'intent.md', intentHeadMd.replace('## Success signals', ''));
    const res = runTask(root, ['accept', id, 'intent', '--by', 'master-pane']);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('missing required heading');
  });

  test('accept --by user requires --confirm-user', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-94`;
    writeArtifact(root, id, 'intent.md', intentHeadMd);
    const res = runTask(root, ['accept', id, 'intent', '--by', 'user']);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('--confirm-user');
  });

  test('accept writes stamp once and refuses second accept', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-95`;
    writeArtifact(root, id, 'intent.md', intentHeadMd);
    const first = runTask(root, ['accept', id, 'intent', '--by', 'master-pane']);
    expect(first.exit).toBe(0);
    const content = fs.readFileSync(path.join(root, 'work', id, 'intent.md'), 'utf8');
    expect(content).toContain('## Accepted');
    expect(content).toContain('master-pane on ');
    const second = runTask(root, ['accept', id, 'intent', '--by', 'master-pane']);
    expect(second.exit).toBe(1);
    expect(second.err).toContain('already accepted');
  });
});

// ── WP-2.6: verify-capacity throttle and REWORK delta callback ──────────────

describe('WP-2.6: verify-capacity throttle and REWORK delta callback', () => {
  test('ready refuses build when > 3 items are submitted/verifying, allows at 3', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayIdDate();
    for (let i = 1; i <= 3; i++) {
      makeTask(root, `T-${date}-${String(i).padStart(2, '0')}`, {
        kind: 'build',
        state: i % 2 === 0 ? 'verifying' : 'submitted',
      });
    }

    const okId = `T-${date}-04`;
    makeTask(root, okId, { kind: 'build', state: 'draft' });
    expect(runTask(root, ['ready', okId]).exit).toBe(0);
    expect(stateOf(root, okId)).toBe('ready');

    // Add a 4th busy item (now 4 in submitted|verifying)
    makeTask(root, `T-${date}-05`, { kind: 'build', state: 'verifying' });
    const blockedId = `T-${date}-06`;
    makeTask(root, blockedId, { kind: 'build', state: 'draft' });
    const blocked = runTask(root, ['ready', blockedId]);
    expect(blocked.exit).toBe(1);
    expect(blocked.err).toContain('verify capacity');
    expect(stateOf(root, blockedId)).toBe('draft');
  });

  test('ready --force overrides verify-capacity throttle for build', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayIdDate();
    for (let i = 1; i <= 4; i++) {
      makeTask(root, `T-${date}-${String(i).padStart(2, '0')}`, {
        kind: 'build',
        state: i <= 2 ? 'submitted' : 'verifying',
      });
    }

    const id = `T-${date}-05`;
    makeTask(root, id, { kind: 'build', state: 'draft' });
    const res = runTask(root, ['ready', id, '--force']);
    expect(res.exit).toBe(0);
    expect(stateOf(root, id)).toBe('ready');
  });

  test('non-build tasks are exempt from verify-capacity throttle', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayIdDate();
    for (let i = 1; i <= 4; i++) {
      makeTask(root, `T-${date}-${String(i).padStart(2, '0')}`, {
        kind: 'build',
        state: 'submitted',
      });
    }

    const docsId = `T-${date}-05`;
    makeTask(root, docsId, { kind: 'docs', state: 'draft' });
    expect(runTask(root, ['ready', docsId]).exit).toBe(0);
    expect(stateOf(root, docsId)).toBe('ready');

    const reconId = `T-${date}-06`;
    makeTask(root, reconId, { kind: 'recon', state: 'draft', proof: [] });
    expect(runTask(root, ['ready', reconId]).exit).toBe(0);
    expect(stateOf(root, reconId)).toBe('ready');
  });

  test('reject sends REWORK delta callback with numbered finding indices', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-80`;
    const dir = makeTask(root, id);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, id]).exit).toBe(0);
    makeReport(dir, id);
    expect(runTask(root, ['submit', id]).exit).toBe(0);
    expect(runTask(root, ['verify', id], VERIFIER).exit).toBe(0);

    fs.writeFileSync(path.join(dir, 'verify.md'), `---
id: ${id}
verifier: claude@t9v#s2
verdict: reject
proof_rerun: []
scope_violations: []
codes: []
---

## Acceptance check
- 1/3 ok

## Findings
2. Missing boundary test in task-protocol.test.ts
4. Off-by-one check in capacity guard
`, 'utf8');

    const res = runTask(root, ['reject', id, 'see findings'], VERIFIER);
    expect(res.exit).toBe(0);
    expect(stateOf(root, id)).toBe('rejected');
    const outbox = outboxOf(root, id).trim().split(/\r?\n/);
    expect(outbox.at(-1)).toBe(`REWORK ${id} verify.md#findings 2,4`);
  });

  test('reject maps bulleted findings to 1..N and falls back to 1 when unnumbered', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayIdDate();

    const bulletId = `T-${date}-81`;
    const bulletDir = makeTask(root, bulletId);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, bulletId]).exit).toBe(0);
    makeReport(bulletDir, bulletId);
    expect(runTask(root, ['submit', bulletId]).exit).toBe(0);
    expect(runTask(root, ['verify', bulletId], VERIFIER).exit).toBe(0);
    fs.writeFileSync(path.join(bulletDir, 'verify.md'), `---
id: ${bulletId}
verifier: claude@t9v#s2
verdict: reject
---

## Findings
- Important: Missing edge test
- Nit: Rename local helper
`, 'utf8');
    expect(runTask(root, ['reject', bulletId, 'bullets'], VERIFIER).exit).toBe(0);
    expect(outboxOf(root, bulletId).trim().split(/\r?\n/).at(-1)).toBe(
      `REWORK ${bulletId} verify.md#findings 1,2`,
    );

    const proseId = `T-${date}-82`;
    const proseDir = makeTask(root, proseId);
    for (const cmd of ['ready', 'claim', 'heartbeat']) expect(runTask(root, [cmd, proseId]).exit).toBe(0);
    makeReport(proseDir, proseId);
    expect(runTask(root, ['submit', proseId]).exit).toBe(0);
    expect(runTask(root, ['verify', proseId], VERIFIER).exit).toBe(0);
    fs.writeFileSync(path.join(proseDir, 'verify.md'), `---
id: ${proseId}
verifier: claude@t9v#s2
verdict: reject
---

## Findings
Unnumbered prose description of the failure.
`, 'utf8');
    expect(runTask(root, ['reject', proseId, 'unnumbered'], VERIFIER).exit).toBe(0);
    expect(outboxOf(root, proseId).trim().split(/\r?\n/).at(-1)).toBe(
      `REWORK ${proseId} verify.md#findings 1`,
    );
  });
});

// ── WP-2.3: plan vs reality drift + bugfix test-first check ────────────────

describe('WP-2.3: drift and bugfix test-first check', () => {
  function initRepo(root: string): string {
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git(['init', '-q']);
    fs.writeFileSync(path.join(root, 'README.md'), '# fixture\n', 'utf8');
    git(['add', 'README.md']);
    git(['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', 'init']);
    return git(['rev-parse', 'HEAD']).stdout.trim();
  }

  function commitFiles(root: string, files: Record<string, string>, msg: string): string {
    for (const [rel, content] of Object.entries(files)) {
      const abs = path.join(root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf8');
    }
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git(['add', ...Object.keys(files)]);
    git(['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '-qm', msg]);
    return git(['rev-parse', 'HEAD']).stdout.trim();
  }

  const VERIFIER_ENV = {
    ...process.env,
    CLAUDE_SESSION_ID: 's2',
    HC_HARNESS: 'claude',
    OPENCODE_SESSION_ID: '',
    HC_SESSION_ID: '',
  };

  function setupSubmittedBugfix(
    root: string,
    id: string,
    opts: { reproCommit?: string; commit?: string; planFiles: string[] },
  ): void {
    const dir = makeTask(root, id, {
      kind: 'build',
      repo: root,
      scope: ['scripts/**', 'tests/**'],
      proof: ['echo ok'],
      plan: 'inline',
      state: 'submitted',
      owner: 'opencode@t9w#s1',
      goal: ['1. reproduce bug', '2. fix bug', '3. verify'].join('\n'),
    });
    const taskPath = path.join(dir, 'task.md');
    let taskMd = fs.readFileSync(taskPath, 'utf8');
    taskMd = taskMd.replace(
      'plan: inline',
      `plan: inline\nbugfix: true${opts.reproCommit ? `\nrepro_commit: ${opts.reproCommit}` : ''}`,
    );
    fs.writeFileSync(taskPath, taskMd, 'utf8');

    fs.writeFileSync(
      path.join(dir, 'plan.md'),
      [
        '---',
        `id: ${id}`,
        'project: ai-town',
        'status: draft',
        '---',
        '',
        '## Approach',
        '- fix bug without editing repro test',
        '',
        '## Files',
        ...opts.planFiles.map((f) => `- \`${f}\` — edit`),
        '',
        '## Accepted',
        'master-pane on 2026-12-21',
        '',
      ].join('\n'),
      'utf8',
    );

    fs.writeFileSync(
      path.join(dir, 'report.md'),
      [
        '---',
        `id: ${id}`,
        'author: opencode@t9w#s1',
        'outcome: done',
        'codes: []',
        'changed: []',
        'proof_run: []',
        ...(opts.commit ? [`commit: ${opts.commit}`] : []),
        '---',
        '',
        '## Summary',
        '- done',
        '',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'verify.md'),
      [
        '---',
        `id: ${id}`,
        'verifier: claude@t9v#s2',
        'verdict: pass',
        'proof_rerun: []',
        'scope_violations: []',
        'codes: []',
        '---',
        '',
        '## Acceptance check',
        '- ok',
        '',
      ].join('\n'),
      'utf8',
    );
  }

  test('drift lists unplanned changed files and planned-but-untouched files', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-80`;
    const baseSha = initRepo(root);
    const headSha = commitFiles(root, {
      'scripts/planned-edited.ts': 'export const a = 1;\n',
      'scripts/unplanned-extra.ts': 'export const b = 2;\n',
    }, 'partial work plus extra file');

    const dir = makeTask(root, id, {
      kind: 'build',
      repo: root,
      scope: ['scripts/**'],
      state: 'submitted',
    });
    fs.writeFileSync(
      path.join(dir, 'plan.md'),
      [
        '---',
        `id: ${id}`,
        'project: ai-town',
        'status: draft',
        '---',
        '',
        '## Files',
        '- scripts/planned-edited.ts — edit',
        '- `scripts/planned-untouched.ts` -> edit',
        '',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'report.md'),
      [
        '---',
        `id: ${id}`,
        'author: opencode@t9w#s1',
        'outcome: done',
        'codes: []',
        'changed: []',
        'proof_run: []',
        `commit: ${headSha}`,
        '---',
        '',
      ].join('\n'),
      'utf8',
    );

    const jsonRes = runTask(root, ['drift', id, '--base', baseSha, '--json']);
    expect(jsonRes.exit).toBe(0);
    const body = JSON.parse(jsonRes.out);
    expect(body.ok).toBe(false);
    expect(body.has_drift).toBe(true);
    expect(body.unplanned).toEqual(['scripts/unplanned-extra.ts']);
    expect(body.untouched).toEqual(['scripts/planned-untouched.ts']);

    const textRes = runTask(root, ['drift', id]);
    expect(textRes.exit).toBe(0);
    expect(textRes.out).toContain('scripts/unplanned-extra.ts');
    expect(textRes.out).toContain('scripts/planned-untouched.ts');
  });

  test('drift passes cleanly when Files / Scope matches actual changes', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-81`;
    const baseSha = initRepo(root);
    const headSha = commitFiles(root, {
      'scripts/clean.ts': 'export const ok = true;\n',
    }, 'clean change');

    const dir = makeTask(root, id, {
      kind: 'build',
      repo: root,
      scope: ['scripts/**'],
      state: 'submitted',
    });
    fs.writeFileSync(
      path.join(dir, 'plan.md'),
      [
        '---',
        `id: ${id}`,
        'project: ai-town',
        'status: draft',
        '---',
        '',
        '## Files / Scope',
        '- scripts/clean.ts',
        '',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'report.md'),
      `---\nid: ${id}\nauthor: opencode@t9w#s1\noutcome: done\ncodes: []\nchanged: []\nproof_run: []\ncommit: ${headSha}\n---\n`,
      'utf8',
    );

    const res = runTask(root, ['drift', id, '--base', baseSha, '--json']);
    expect(res.exit).toBe(0);
    const body = JSON.parse(res.out);
    expect(body.ok).toBe(true);
    expect(body.has_drift).toBe(false);
    expect(body.unplanned).toEqual([]);
    expect(body.untouched).toEqual([]);
  });

  test('bugfix: true passes when repro test is untouched after repro_commit', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-82`;
    initRepo(root);
    const reproSha = commitFiles(root, {
      'tests/bug.test.ts': 'test("repro", () => { expect(1).toBe(1); });\n',
    }, 'repro failing test');
    const fixSha = commitFiles(root, {
      'scripts/fix.ts': 'export const fixed = true;\n',
    }, 'fix bug without editing test');

    setupSubmittedBugfix(root, id, {
      reproCommit: reproSha,
      commit: fixSha,
      planFiles: ['tests/bug.test.ts', 'scripts/fix.ts'],
    });

    const driftRes = runTask(root, ['drift', id, '--json']);
    expect(driftRes.exit).toBe(0);
    const body = JSON.parse(driftRes.out);
    expect(body.ok).toBe(true);
    expect(body.has_drift).toBe(false);
    expect(body.bugfix.required).toBe(true);
    expect(body.bugfix.ok).toBe(true);
    expect(body.bugfix.test_files).toEqual(['tests/bug.test.ts']);
    expect(body.bugfix.edited_after_repro).toEqual([]);
    expect(body.verdict_hint).toBeNull();

    const verifyRes = runTask(root, ['verify', id, '--json'], VERIFIER_ENV);
    expect(verifyRes.exit).toBe(0);
    expect(JSON.parse(verifyRes.out).verdict_hint).toBeUndefined();

    const closeRes = runTask(root, ['close', id], VERIFIER_ENV);
    expect(closeRes.exit).toBe(0);
    expect(stateOf(root, id)).toBe('closed');
  }, 15_000);

  test('bugfix: true emits "reject: test edited after repro" when test is modified after repro_commit', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-83`;
    initRepo(root);
    const reproSha = commitFiles(root, {
      'tests/bug.test.ts': 'test("repro", () => { expect(1).toBe(2); });\n',
    }, 'repro failing test');
    const fixSha = commitFiles(root, {
      'scripts/fix.ts': 'export const fixed = true;\n',
      'tests/bug.test.ts': 'test("repro", () => { expect(1).toBe(1); });\n',
    }, 'fix and weaken test');

    setupSubmittedBugfix(root, id, {
      reproCommit: reproSha,
      commit: fixSha,
      planFiles: ['tests/bug.test.ts', 'scripts/fix.ts'],
    });

    const driftJson = runTask(root, ['drift', id, '--json']);
    expect(driftJson.exit).toBe(0);
    const body = JSON.parse(driftJson.out);
    expect(body.ok).toBe(false);
    expect(body.bugfix.required).toBe(true);
    expect(body.bugfix.ok).toBe(false);
    expect(body.bugfix.edited_after_repro).toEqual(['tests/bug.test.ts']);
    expect(body.verdict_hint).toBe('reject: test edited after repro');

    const driftText = runTask(root, ['drift', id]);
    expect(driftText.exit).toBe(0);
    expect(driftText.out).toContain('reject: test edited after repro');

    const verifyRes = runTask(root, ['verify', id, '--json'], VERIFIER_ENV);
    expect(verifyRes.exit).toBe(0);
    expect(JSON.parse(verifyRes.out).verdict_hint).toBe('reject: test edited after repro');
    expect(stateOf(root, id)).toBe('verifying');

    const closeRes = runTask(root, ['close', id], VERIFIER_ENV);
    expect(closeRes.exit).toBe(1);
    expect(closeRes.err).toContain('reject: test edited after repro');
    expect(stateOf(root, id)).toBe('verifying');
  }, 15_000);

  test('bugfix: true flags missing repro_commit across drift, verify, and close', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-84`;
    initRepo(root);
    const fixSha = commitFiles(root, {
      'scripts/fix.ts': 'export const fixed = true;\n',
    }, 'fix without repro commit');

    setupSubmittedBugfix(root, id, {
      commit: fixSha,
      planFiles: ['scripts/fix.ts'],
    });

    const driftRes = runTask(root, ['drift', id, '--json']);
    expect(driftRes.exit).toBe(0);
    const body = JSON.parse(driftRes.out);
    expect(body.bugfix.ok).toBe(false);
    expect(body.verdict_hint).toBe('reject: missing repro_commit');

    const verifyRes = runTask(root, ['verify', id, '--json'], VERIFIER_ENV);
    expect(verifyRes.exit).toBe(0);
    expect(JSON.parse(verifyRes.out).verdict_hint).toBe('reject: missing repro_commit');

    const closeRes = runTask(root, ['close', id], VERIFIER_ENV);
    expect(closeRes.exit).toBe(1);
    expect(closeRes.err).toContain('reject: missing repro_commit');
    expect(stateOf(root, id)).toBe('verifying');
  }, 15_000);

  test('bugfix: true reads repro_commit from report.md when omitted in task.md', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-85`;
    initRepo(root);
    const reproSha = commitFiles(root, {
      'tests/report-repro.test.ts': 'test("repro", () => {});\n',
    }, 'repro commit');
    const fixSha = commitFiles(root, {
      'scripts/fix.ts': 'export const x = 1;\n',
    }, 'fix commit');

    setupSubmittedBugfix(root, id, {
      commit: fixSha,
      planFiles: ['tests/report-repro.test.ts', 'scripts/fix.ts'],
    });
    const reportPath = path.join(root, 'work', id, 'report.md');
    const reportRaw = fs.readFileSync(reportPath, 'utf8');
    fs.writeFileSync(
      reportPath,
      reportRaw.replace('codes: []', `codes: []\nrepro_commit: ${reproSha}`),
      'utf8',
    );

    const driftRes = runTask(root, ['drift', id, '--json']);
    expect(driftRes.exit).toBe(0);
    const body = JSON.parse(driftRes.out);
    expect(body.bugfix.ok).toBe(true);
    expect(body.bugfix.repro_commit).toBe(reproSha);
    expect(body.verdict_hint).toBeNull();
  }, 15_000);
});

// ── WP-2.7: heartbeat budget enforcement and handoff resume ─────────────────

describe('WP-2.7: heartbeat budget enforcement and handoff resume', () => {
  function makeBudgetTask(
    root: string,
    id: string,
    budget: { max_turns?: number; max_tokens?: number; max_cost_usd?: number },
    state = 'claimed',
  ): string {
    const dir = makeTask(root, id, { state });
    const taskPath = path.join(dir, 'task.md');
    const budgetLines = [
      'budget:',
      '  tier: medium',
      ...(budget.max_turns !== undefined ? [`  max_turns: ${budget.max_turns}`] : []),
      ...(budget.max_tokens !== undefined ? [`  max_tokens: ${budget.max_tokens}`] : []),
      ...(budget.max_cost_usd !== undefined ? [`  max_cost_usd: ${budget.max_cost_usd}`] : []),
    ].join('\n');
    const updated = fs.readFileSync(taskPath, 'utf8').replace('budget:\n  tier: fast', budgetLines);
    fs.writeFileSync(taskPath, updated, 'utf8');
    return dir;
  }

  function validHandoffMd(id: string): string {
    return [
      '---',
      `id: ${id}`,
      'from: opencode@t9w#s1',
      'to: fresh',
      'at: 2026-12-21T10:00:00Z',
      '---',
      '',
      '## State',
      'Implemented parser; tests pending.',
      '',
      '## Next step',
      'Add unit tests and run bun test.',
      '',
      '## Open questions',
      '- none',
      '',
      '## Files touched',
      '- scripts/cli/task.ts',
      '',
      '## Facts added',
      '- f1: budget uses 80% threshold',
      '',
    ].join('\n');
  }

  test('heartbeat records turns, tokens, cost in log.jsonl below 80%', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-80`;
    makeBudgetTask(root, id, { max_turns: 20, max_tokens: 10000, max_cost_usd: 1.0 });

    const res = runTask(root, ['heartbeat', id, '--turns', '10', '--tokens', '4000', '--cost', '0.25']);
    expect(res.exit).toBe(0);
    expect(res.out).not.toContain('HANDOFF REQUIRED');
    expect(stateOf(root, id)).toBe('in_progress');
    expect(fieldOf(root, id, 'handoff_required')).toBe('');

    const entry = logOf(root, id).at(-1);
    expect(entry?.turns).toBe(10);
    expect(entry?.tokens).toBe(4000);
    expect(entry?.cost).toBe(0.25);
  });

  test('heartbeat at >= 80% of max_turns, max_tokens, or max_cost_usd sets handoff_required and prints HANDOFF REQUIRED', () => {
    const root = mkRoot(); roots.push(root);

    const idTurns = `T-${todayIdDate()}-81`;
    makeBudgetTask(root, idTurns, { max_turns: 10 });
    const resTurns = runTask(root, ['heartbeat', idTurns, '--turns', '8']);
    expect(resTurns.exit).toBe(0);
    expect(resTurns.out).toContain('HANDOFF REQUIRED');
    expect(stateOf(root, idTurns)).toBe('in_progress');
    expect(fieldOf(root, idTurns, 'handoff_required')).toBe('true');

    const idTokens = `T-${todayIdDate()}-82`;
    makeBudgetTask(root, idTokens, { max_tokens: 1000 });
    const resTokens = runTask(root, ['heartbeat', idTokens, '--tokens', '800']);
    expect(resTokens.exit).toBe(0);
    expect(resTokens.out).toContain('HANDOFF REQUIRED');
    expect(fieldOf(root, idTokens, 'handoff_required')).toBe('true');

    const idCost = `T-${todayIdDate()}-83`;
    makeBudgetTask(root, idCost, { max_cost_usd: 0.3 });
    const resCost = runTask(root, ['heartbeat', idCost, '--cost', '0.24', '--json']);
    expect(resCost.exit).toBe(0);
    const body = JSON.parse(resCost.out);
    expect(body.handoff_required).toBe(true);
    expect(fieldOf(root, idCost, 'handoff_required')).toBe('true');
  });

  test('heartbeat at >= 100% transitions to blocked with code budget and delivers ASSIST', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-84`;
    makeBudgetTask(root, id, { max_turns: 10, max_cost_usd: 1.0 }, 'in_progress');

    const res = runTask(root, ['heartbeat', id, '--turns', '10', '--cost', '1.0']);
    expect(res.exit).toBe(0);
    expect(stateOf(root, id)).toBe('blocked');
    expect(logOf(root, id).at(-1)?.code).toBe('budget');
    expect(outboxOf(root, id)).toContain(`ASSIST ${id} budget`);
  });

  test('handoff validates handoff.md headings and delivers HANDOFF callback', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-85`;
    const dir = makeBudgetTask(root, id, { max_turns: 10 }, 'in_progress');

    const missing = runTask(root, ['handoff', id]);
    expect(missing.exit).toBe(1);
    expect(missing.err).toContain('handoff.md');

    for (const heading of ['## State', '## Next step', '## Open questions', '## Files touched', '## Facts added']) {
      fs.writeFileSync(path.join(dir, 'handoff.md'), validHandoffMd(id).replace(heading, '## Other'), 'utf8');
      const bad = runTask(root, ['handoff', id]);
      expect(bad.exit).toBe(1);
      expect(bad.err).toContain(`missing heading ${heading}`);
    }

    fs.writeFileSync(path.join(dir, 'handoff.md'), validHandoffMd(id), 'utf8');
    const ok = runTask(root, ['handoff', id]);
    expect(ok.exit).toBe(0);
    expect(ok.out).toContain(`handoff work/${id}/handoff.md`);
    expect(stateOf(root, id)).toBe('ready');
    expect(outboxOf(root, id)).toContain(`HANDOFF ${id} work/${id}/handoff.md`);
    expect(logOf(root, id).at(-1)?.command).toBe('handoff');
  });

  test('claim injects existing work/<id>/handoff.md FIRST in work/<id>/context.md', () => {
    const root = mkRoot(); roots.push(root);
    const id = `T-${todayIdDate()}-86`;
    const dir = makeBudgetTask(root, id, { max_turns: 10 }, 'in_progress');
    fs.writeFileSync(path.join(dir, 'handoff.md'), validHandoffMd(id), 'utf8');

    expect(runTask(root, ['handoff', id]).exit).toBe(0);
    expect(runTask(root, ['claim', id], { CLAUDE_SESSION_ID: 's2', HC_TERMINAL_ID: 't9b' }).exit).toBe(0);

    const ctx = fs.readFileSync(path.join(dir, 'context.md'), 'utf8');
    const pHandoff = ctx.indexOf('## Handoff');
    const pState = ctx.indexOf('Implemented parser; tests pending.');
    const pProj = ctx.indexOf('## Project Context');
    const pFacts = ctx.indexOf('\n## Facts\n');
    const pGloss = ctx.indexOf('\n## Glossary\n');
    expect(pHandoff).toBeGreaterThan(0);
    expect(pState).toBeGreaterThan(pHandoff);
    expect(pProj).toBeGreaterThan(pState);
    expect(pFacts).toBeGreaterThan(pProj);
    expect(pGloss).toBeGreaterThan(pFacts);
  });
});
