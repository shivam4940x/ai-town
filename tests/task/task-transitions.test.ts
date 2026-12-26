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
