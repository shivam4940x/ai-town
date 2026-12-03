import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { listCheckpoints, restoreCheckpoint, snapshotCheckpoint } from '../scripts/lib/checkpoint.js';
import { lintBriefContent } from '../scripts/lint-brief.js';
import { completeTask, startTask } from '../scripts/town-loop.js';
import { buildScorecard } from '../scripts/town-status.js';
import { recordVerifyResult, verifyTask } from '../scripts/verify-task.js';
import { checkWorktreeMerge, createWorktree, listWorktrees, removeWorktree } from '../scripts/worktree.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'ai-town-tools-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initTempGitRepo() {
  const repo = makeTempDir('ai-town-git-');
  const run = (args: string[]) => {
    const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  };
  run(['init', '-b', 'main']);
  run(['config', 'user.email', 'test@example.com']);
  run(['config', 'user.name', 'Test User']);
  run(['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'app.txt'), 'v1\n', 'utf8');
  run(['add', '.']);
  run(['commit', '-m', 'init']);
  return repo;
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('verify-task gate', () => {
  it('validates brief, report, verify artifact, and post-change graph refresh', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'temp', 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'reports'), { recursive: true });

    const missing = verifyTask(root, { id: '010' });
    assert.equal(missing.ok, false);
    assert.equal(missing.reasons.length >= 3, true);

    fs.writeFileSync(path.join(root, 'temp', 'tasks', '010-builder.md'), '# Task 010: Demo\n', 'utf8');
    fs.writeFileSync(
      path.join(root, 'temp', 'reports', '010-builder.md'),
      '# Report 010\n\n## Verification\n- bun test: pass\n',
      'utf8',
    );
    recordVerifyResult(root, { id: '010', cmd: 'bun test', exitCode: 0, sourceChanged: true, graphRefreshed: false });
    const needsGraph = verifyTask(root, { id: '010' });
    assert.equal(needsGraph.ok, false);
    assert.match(needsGraph.reasons.join(' '), /graphRefreshed/);

    recordVerifyResult(root, { id: '010', graphRefreshed: true });
    const ok = verifyTask(root, { id: '010' });
    assert.equal(ok.ok, true);

    startTask(root, { id: '010', role: 'builder', harness: 'opencode' });
    const done = completeTask(root, { id: '010', state: 'done', summary: 'Verified' });
    assert.equal(done.status, 'done');
  });
});

describe('worktree lifecycle wrapper', () => {
  it('creates, lists, merge-checks, and removes worktrees cleanly', () => {
    const repo = initTempGitRepo();
    const created = createWorktree(repo, { id: '007', role: 'builder' });
    assert.equal(fs.existsSync(created.worktreePath), true);
    assert.equal(created.branch, 'town/007-builder');

    const listed = listWorktrees(repo);
    assert.equal(listed.length, 2);

    const mergeCheck = checkWorktreeMerge(repo, { id: '007', role: 'builder' });
    assert.equal(mergeCheck.clean, true);

    const removed = removeWorktree(repo, { id: '007', role: 'builder', deleteBranch: true });
    assert.equal(fs.existsSync(removed.removed), false);
    assert.equal(removed.branchDeleted, true);
  });
});

describe('git-ref checkpoints', () => {
  it('snapshots dirty worktree via git stash create and restores files byte-for-byte', () => {
    const repo = initTempGitRepo();
    const root = makeTempDir();
    const filePath = path.join(repo, 'app.txt');
    fs.writeFileSync(filePath, 'v2-pre-edit\n', 'utf8');

    const snap = snapshotCheckpoint(root, repo, '021');
    assert.ok(snap);
    assert.match(snap!.ref, /^refs\/town\/checkpoints\/021\//);
    assert.equal(listCheckpoints(root, '021').length, 1);

    // Mutate file and restore from checkpoint
    fs.writeFileSync(filePath, 'v3-broken\n', 'utf8');
    const restored = restoreCheckpoint(repo, snap!.ref, { paths: ['app.txt'] });
    assert.equal(restored.ok, true);
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'v2-pre-edit\n');
  });
});

describe('town-status scorecard and lint-brief', () => {
  it('computes task scorecard metrics and validates brief structure', () => {
    const root = makeTempDir();
    startTask(root, { id: '001', role: 'scout', harness: 'pi', goal: 'Recon' });
    completeTask(root, { id: '001', state: 'done', direct: true });
    const card = buildScorecard(root);
    assert.equal(card.tasks.total, 1);
    assert.equal(card.tasks.done, 1);
    assert.equal(card.rates.completionRate, 1);

    const bad = lintBriefContent('# Task 1: Missing sections\n');
    assert.equal(bad.ok, false);
    assert.equal(bad.errors.length >= 3, true);

    const good = lintBriefContent(
      [
        '# Task 001: Valid Brief',
        '- **Master Pane:** `t35`',
        '- **Target Repo / Paths:** `D:\\ai-town`',
        '- **Report Path:** `D:\\ai-town\\temp\\reports\\001-builder.md`',
        '- **Max Retries:** 2 before `ASSIST`',
        '',
        '## Goal',
        'Do work.',
        '## Constraints',
        'Stay scoped.',
        '## Acceptance Criteria',
        '- Tests pass.',
      ].join('\n'),
    );
    assert.equal(good.ok, true);
  });
});
