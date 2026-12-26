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
