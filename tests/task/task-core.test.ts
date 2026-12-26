import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildCallbackMessage, deliverCallback, isFailureCode, parseFrontmatter, readFacts } from '../../scripts/lib/task-model.js';
import {
  VERIFIER,
  fieldOf,
  logOf,
  makeReport,
  makeTask,
  makeVerify,
  mkRoot,
  outboxOf,
  roots,
  runTask,
  stateOf,
  todayIdDate,
} from './_helpers.js';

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
    const root = path.resolve(import.meta.dir, '..', '..');
    for (const name of ['task-build.md', 'task-recon.md']) {
      const res = runTask(root, ['lint', path.join(root, 'town', 'examples', name), '--json']);
      expect(res.exit).toBe(0);
      const body = JSON.parse(res.out);
      expect(body.ok).toBe(true);
      expect(body.issues).toEqual([]);
    }
  });

  test('rejects raw templates', () => {
    const root = path.resolve(import.meta.dir, '..', '..');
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
        cwd: path.resolve(import.meta.dir, '..', '..'),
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
