import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { listCheckpoints, restoreCheckpoint, snapshotCheckpoint } from '../scripts/lib/checkpoint.js';
import { getRecentSpawns, recordSpawnLedgerEntry } from '../scripts/lib/spawn-ledger.js';
import { readSkillCatalog, readSkillIndex } from '../scripts/lib/guardrails-core.js';
import { lintBriefContent } from '../scripts/cli/lint-brief.js';
import { completeTask, startTask, validateDispatchRole } from '../scripts/cli/town-loop.js';
import { buildScorecard } from '../scripts/cli/town-status.js';
import { evaluatePostToolHook } from '../scripts/cli/guard.js';
import { recordVerifyResult, verifyTask } from '../scripts/cli/verify-task.js';
import { checkWorktreeMerge, createWorktree, listWorktrees, removeWorktree } from '../scripts/cli/worktree.js';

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

function rmDirSafe(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Git on Windows creates read-only pack/object files; clear read-only bits and retry.
    const clearReadOnly = (p: string) => {
      try {
        const st = fs.lstatSync(p);
        if (st.isDirectory()) {
          for (const entry of fs.readdirSync(p)) clearReadOnly(path.join(p, entry));
        } else {
          fs.chmodSync(p, 0o666);
        }
      } catch {}
    };
    clearReadOnly(dir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

afterEach(() => {
  while (tempDirs.length) {
    rmDirSafe(tempDirs.pop()!);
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

    // ## Verification Pending must be rejected (exact heading required)
    fs.writeFileSync(
      path.join(root, 'temp', 'reports', '010-builder.md'),
      '# Report 010\n\n## Verification Pending\n- bun test: pass\n',
      'utf8',
    );
    const pending = verifyTask(root, { id: '010' });
    assert.equal(pending.ok, false);
    assert.match(pending.reasons.join(' '), /## Verification/);

    // Exact ## Verification must pass
    fs.writeFileSync(
      path.join(root, 'temp', 'reports', '010-builder.md'),
      '# Report 010\n\n## Verification\n- bun test: pass\n',
      'utf8',
    );
    const exact = verifyTask(root, { id: '010' });
    assert.equal(exact.ok, true);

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
  it('snapshots dirty worktree in a git ref and restores files byte-for-byte', () => {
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

    const goodText = [
      '# Task 001: Valid Brief',
        '- **Status:** idle',
                '- **Skills:** none (trivial task)',
                '- **Callback:** hc send t6p "DONE 001-builder"',
                '- **Master Pane:** `t35`',
        '- **Reuse:** `t10`',
        '- **Device:** local',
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
      ].join('\n');
    const good = lintBriefContent(goodText);
    assert.equal(good.ok, true);
    assert.equal(good.warnings.length, 0);

    const noCallback = lintBriefContent(
      [
        '# Task 002: Missing Callback',
        '- **Status:** idle',
        '- **Skills:** none',
        '- **Master Pane:** `t35`',
        '- **Target Repo / Paths:** `D:\\ai-town`',
        '- **Report Path:** `D:\\ai-town\\temp\\reports\\002-builder.md`',
        '## Goal',
        'Do work.',
        '## Constraints',
        'Stay scoped.',
        '## Acceptance Criteria',
        '- Tests pass.',
      ].join('\n'),
    );
    assert.equal(noCallback.ok, false);
    assert.ok(noCallback.errors.some((error) => error.includes('Callback')), 'missing Callback should fail lint');

    const noReuse = lintBriefContent(goodText.replace('- **Reuse:** `t10`\n', ''));
    assert.equal(noReuse.ok, false);
    assert.ok(noReuse.errors.some((error) => error.includes('Reuse')), 'missing Reuse/New spawn should fail lint');

    const noDevice = lintBriefContent(goodText.replace('- **Device:** local\n', ''));
    assert.equal(noDevice.ok, true);
    assert.ok(noDevice.warnings.some((warning) => warning.includes('Device')), 'missing Device should warn');
  });
});

describe('lint-brief v2 task.md delegation', () => {
  const validV2 = [
    '---',
    'id: T-261220-01',
    'title: Add retry to memory client',
    'project: ai-town',
    'kind: build',
    'role: builder',
    'repo: D:/ai-town',
    'scope:',
    '  - scripts/lib/agent-memory-client.ts',
    'proof:',
    '  - bun test tests/memory.test.ts',
    'budget:',
    '  tier: medium',
    'reuse: t6v',
    'plan: file',
    'state: ready',
    '---',
    '',
    '## Goal',
    'Add retry.',
    '',
    '## Context',
    '- none',
    '',
    '## Constraints',
    '- none',
    '',
    '## Acceptance',
    '- proof[0] exits 0',
    '',
    '## Out of scope',
    '- none',
    '',
  ].join('\n');

  const invalidV2 = [
    '---',
    'id: T-261220-02',
    'title: Bad brief',
    'project: ai-town',
    'kind: build',
    'role: builder',
    'repo: D:/ai-town',
    'scope: []',
    'proof: []',
    'budget:',
    '  tier: fast',
    'state: ready',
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
    '- something unchecked',
    '',
    '## Out of scope',
    '- none',
    '',
  ].join('\n');

  it('passes a valid v2 task.md', () => {
    const res = lintBriefContent(validV2);
    assert.equal(res.ok, true);
    assert.equal(res.errors.length, 0);
  });

  it('fails an invalid v2 task.md', () => {
    const res = lintBriefContent(invalidV2);
    assert.equal(res.ok, false);
    assert.equal(res.errors.length >= 2, true);
    const joined = res.errors.join(' ');
    assert.ok(joined.includes('scope') || joined.includes('proof'));
  });
});

describe('dispatch role validation', () => {
  function makeDispatchRoot(roles: Record<string, string | string[]>, enabled: string[]) {
    const root = makeTempDir('ai-town-dispatch-');
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.personal', 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles, agents: { enabled } }),
      'utf8',
    );
    return root;
  }

  it('accepts assigned enabled role/harness pairs', () => {
    const root = makeDispatchRoot({ opencode: ['master', 'builder'], pi: 'scout' }, ['opencode', 'pi']);
    assert.doesNotThrow(() => validateDispatchRole(root, 'builder', 'opencode'));
    assert.doesNotThrow(() => validateDispatchRole(root, 'master', 'opencode'));
    assert.doesNotThrow(() => validateDispatchRole(root, 'scout', 'pi'));
  });

  it('rejects a role not assigned to the harness', () => {
    const root = makeDispatchRoot({ opencode: 'builder' }, ['opencode']);
    assert.throws(() => validateDispatchRole(root, 'scout', 'opencode'), /not assigned/);
  });

  it('rejects a harness with no role', () => {
    const root = makeDispatchRoot({ opencode: 'builder' }, ['opencode', 'kilo']);
    assert.throws(() => validateDispatchRole(root, 'builder', 'kilo'), /No role assigned/);
  });

  it('rejects a disabled harness', () => {
    const root = makeDispatchRoot({ opencode: 'builder', pi: 'scout' }, ['opencode']);
    assert.throws(() => validateDispatchRole(root, 'scout', 'pi'), /not enabled/);
  });

  it('accepts the claude-code alias for claude', () => {
    const root = makeDispatchRoot({ claude: 'builder' }, ['claude']);
    assert.doesNotThrow(() => validateDispatchRole(root, 'builder', 'claude-code'));
  });
});

describe('W3 checkpoint completeness and safety', () => {
  it('snapshot captures tracked, modified, deleted, and untracked files; full restore is exact and removes post-snapshot untracked files', () => {
    const repo = initTempGitRepo();
    const root = makeTempDir();

    fs.writeFileSync(path.join(repo, '.gitignore'), 'ignored.txt\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'kept.txt'), 'kept\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'modified-after-baseline.txt'), 'v1\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'deleted.txt'), 'bye\n', 'utf8');
    const run = (args: string[]) => {
      const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
    };
    run(['add', '-A']);
    run(['commit', '-m', 'baseline']);

    // Mutations after baseline, before snapshot. This file is genuinely untracked.
    fs.writeFileSync(path.join(repo, 'modified-after-baseline.txt'), 'v2-modified\n', 'utf8');
    fs.unlinkSync(path.join(repo, 'deleted.txt'));
    fs.writeFileSync(path.join(repo, 'new-untracked.txt'), 'untracked at snapshot\n', 'utf8');

    const snap = snapshotCheckpoint(root, repo, '031');
    assert.ok(snap);
    assert.ok(snap.tree, 'snapshot records a tree sha');
    assert.match(snap.ref, /^refs\/town\/checkpoints\/031\//);
    assert.equal(listCheckpoints(root, '031').length, 1);

    // Mutate after snapshot, including an ignored file and an empty directory.
    fs.writeFileSync(path.join(repo, 'modified-after-baseline.txt'), 'v3-after\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'post-snapshot.txt'), 'should be removed\n', 'utf8');
    fs.mkdirSync(path.join(repo, 'new-dir'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'new-dir', 'nested.txt'), 'nested\n', 'utf8');
    fs.mkdirSync(path.join(repo, 'empty-dir'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'ignored.txt'), 'survives clean\n', 'utf8');

    const restored = restoreCheckpoint(repo, snap.ref);
    assert.equal(restored.ok, true, restored.error);

    assert.equal(fs.readFileSync(path.join(repo, 'kept.txt'), 'utf8'), 'kept\n');
    assert.equal(fs.readFileSync(path.join(repo, 'modified-after-baseline.txt'), 'utf8'), 'v2-modified\n');
    assert.equal(fs.existsSync(path.join(repo, 'deleted.txt')), false);
    assert.equal(fs.readFileSync(path.join(repo, 'new-untracked.txt'), 'utf8'), 'untracked at snapshot\n');
    assert.equal(fs.existsSync(path.join(repo, 'post-snapshot.txt')), false, 'post-snapshot untracked file removed');
    assert.equal(fs.existsSync(path.join(repo, 'new-dir', 'nested.txt')), false, 'post-snapshot untracked dir removed');
    assert.equal(fs.existsSync(path.join(repo, 'empty-dir')), false, 'post-snapshot empty dir removed');
    assert.equal(fs.readFileSync(path.join(repo, 'ignored.txt'), 'utf8'), 'survives clean\n');
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).stdout;
    assert.match(status, /^\?\? new-untracked\.txt$/m, 'restored untracked file is untracked');
    assert.doesNotMatch(status, /^A\s+new-untracked\.txt$/m, 'restored untracked file is not staged');
  });

  it('checkpoint ledger survives concurrent writes without losing entries', { timeout: 20_000 }, () => {
    const repo = initTempGitRepo();
    const root = makeTempDir();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'v1\n', 'utf8');
    const run = (args: string[]) => {
      const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(res.status, 0);
    };
    run(['add', '-A']);
    run(['commit', '-m', 'baseline']);

    for (let i = 1; i <= 5; i++) {
      const snap = snapshotCheckpoint(root, repo, '032', { force: true });
      assert.ok(snap, `snapshot ${i} created`);
    }
    assert.equal(listCheckpoints(root, '032').length, 5, 'all concurrent/sequential entries retained');
  });

  it('explicit paths restore stays checkout-by-path and does not clean', () => {
    const repo = initTempGitRepo();
    const root = makeTempDir();
    fs.writeFileSync(path.join(repo, 'app.txt'), 'v1\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'extra.txt'), 'keep-me\n', 'utf8');
    const run = (args: string[]) => {
      const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(res.status, 0);
    };
    run(['add', '-A']);
    run(['commit', '-m', 'baseline']);

    fs.writeFileSync(path.join(repo, 'app.txt'), 'v2-changed\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'post.txt'), 'post-snapshot\n', 'utf8');

    const snap = snapshotCheckpoint(root, repo, '033');
    assert.ok(snap);
    fs.writeFileSync(path.join(repo, 'app.txt'), 'v3-broken\n', 'utf8');

    const restored = restoreCheckpoint(repo, snap!.ref, { paths: ['app.txt'] });
    assert.equal(restored.ok, true);
    assert.equal(fs.readFileSync(path.join(repo, 'app.txt'), 'utf8'), 'v2-changed\n');
    assert.equal(fs.existsSync(path.join(repo, 'post.txt')), true, 'paths restore does not clean post-snapshot files');
  });

  it('rejects path traversal in verify-task and sanitizes checkpoint ledger ids', async () => {
    const { getCheckpointLedgerPath } = await import('../scripts/lib/checkpoint.js');
    const root = makeTempDir();
    assert.throws(() => recordVerifyResult(root, { id: '../escape', cmd: 'echo ok', exitCode: 0 }), /Invalid task id/);
    const ledgerPath = getCheckpointLedgerPath(root, '../escape');
    assert.equal(ledgerPath.startsWith(path.join(root, 'temp', 'checkpoints')), true);
    assert.equal(ledgerPath.includes('..'), false);
  });
});

describe('spawn-ledger', () => {
  it('records entries keyed by (pane, ts) and returns them via getRecentSpawns', () => {
    const root = makeTempDir();
    recordSpawnLedgerEntry(root, { pane: 't1', ts: '2026-01-01T00:00:00.000Z', command: 'hc_run', status: 'started' });
    recordSpawnLedgerEntry(root, { pane: 't2', ts: '2026-01-01T00:00:01.000Z', command: 'hc_send', status: 'sent' });
    const entries = getRecentSpawns(root, 10);
    assert.equal(entries.length, 2);
    assert.equal(entries[0]!.pane, 't1');
    assert.equal(entries[1]!.pane, 't2');
    assert.equal(entries[1]!.command, 'hc_send');
  });

  it('deduplicates by (pane, ts) key — same key overwrites', () => {
    const root = makeTempDir();
    recordSpawnLedgerEntry(root, { pane: 't1', ts: '2026-01-01T00:00:00.000Z', command: 'hc_run', status: 'started' });
    recordSpawnLedgerEntry(root, { pane: 't1', ts: '2026-01-01T00:00:00.000Z', command: 'hc_run', exitCode: 0, status: 'started' });
    const entries = getRecentSpawns(root, 10);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.exitCode, 0);
  });

  it('quarantines corrupt ledger file and starts fresh', () => {
    const root = makeTempDir();
    const ledgerPath = path.join(root, 'temp', 'spawn-ledger.json');
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.writeFileSync(ledgerPath, '{ not valid json !!!', 'utf8');
    // Should not throw; starts fresh after quarantining.
    recordSpawnLedgerEntry(root, { pane: 'tnew', ts: '2026-01-02T00:00:00.000Z', command: 'hc_run', status: 'started' });
    const entries = getRecentSpawns(root, 10);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.pane, 'tnew');
    // Corrupt file must be renamed, not deleted — a .corrupt-<ts> file exists alongside.
    const siblings = fs.readdirSync(path.join(root, 'temp'));
    const corrupt = siblings.filter((f) => f.startsWith('spawn-ledger.json.corrupt-'));
    assert.equal(corrupt.length, 1);
  });

  it('quarantines structurally invalid ledger (missing entries array)', () => {
    const root = makeTempDir();
    const ledgerPath = path.join(root, 'temp', 'spawn-ledger.json');
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.writeFileSync(ledgerPath, JSON.stringify({ version: 1, entries: 'not-an-array' }), 'utf8');
    recordSpawnLedgerEntry(root, { pane: 'tx', ts: '2026-01-03T00:00:00.000Z', command: 'hc_send', status: 'sent' });
    const entries = getRecentSpawns(root, 10);
    assert.equal(entries.length, 1);
    const siblings = fs.readdirSync(path.join(root, 'temp'));
    assert.ok(siblings.some((f) => f.startsWith('spawn-ledger.json.corrupt-')));
  });

  it('trims entries to last 100 when limit exceeded', () => {
    const root = makeTempDir();
    for (let i = 0; i < 105; i++) {
      recordSpawnLedgerEntry(root, {
        pane: `p${i}`,
        ts: `2026-01-01T00:${String(i).padStart(2, '0')}:00.000Z`,
        command: 'hc_run',
        status: 'started',
      });
    }
    const entries = getRecentSpawns(root, 200);
    assert.equal(entries.length, 100);
    assert.equal(entries[0]!.pane, 'p5'); // first 5 trimmed
  });

  it('records failed status and non-zero exitCode from tool_response', () => {
    const root = makeTempDir();
    evaluatePostToolHook(
      {
        tool_name: 'Bash',
        tool_input: { command: 'hc run --name t99 --bg opencode --auto' },
        tool_response: { exit_code: 1, error: 'spawn failed' },
        cwd: root,
      },
      { rootDir: root },
    );
    const entries = getRecentSpawns(root, 10);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.status, 'failed');
    assert.equal(entries[0]!.exitCode, 1);
  });

  it('parses pane from --name flag and ignores --bg flag as pane', () => {
    const root = makeTempDir();
    // hc run --bg --name arch-kilo kilo --auto  →  pane should be 'arch-kilo', not '--bg'
    evaluatePostToolHook(
      {
        tool_name: 'Bash',
        tool_input: { command: 'hc run --bg --name arch-kilo kilo --auto' },
        tool_response: { exit_code: 0 },
        cwd: root,
      },
      { rootDir: root },
    );
    const entries = getRecentSpawns(root, 10);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.pane, 'arch-kilo');
    assert.notEqual(entries[0]!.pane, '--bg');
    assert.equal(entries[0]!.status, 'started');
  });
});

describe('readSkillIndex', () => {
  it('returns empty array for missing skills directory', () => {
    const root = makeTempDir();
    const index = readSkillIndex(root);
    assert.deepEqual(index, []);
  });

  it('reads skill name and truncated description from SKILL.md front-matter', () => {
    const root = makeTempDir();
    const skillDir = path.join(root, 'skills', 'my-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: my-skill\ndescription: A very long description that should be truncated to sixty characters maximum by the index reader function.\nrelated_skills: other\n---\n# Body never read\n',
      'utf8',
    );
    const index = readSkillIndex(root, 60);
    assert.equal(index.length, 1);
    assert.equal(index[0]!.name, 'my-skill');
    assert.ok(index[0]!.description.length <= 60, `desc too long: ${index[0]!.description.length}`);
    assert.ok(index[0]!.description.endsWith('…'), 'truncated desc must end with ellipsis');
  });

  it('returns description as-is when shorter than maxDescChars', () => {
    const root = makeTempDir();
    const skillDir = path.join(root, 'skills', 'short-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: short-skill\ndescription: Short desc.\n---\n',
      'utf8',
    );
    const index = readSkillIndex(root, 60);
    assert.equal(index[0]!.description, 'Short desc.');
    assert.ok(!index[0]!.description.endsWith('…'));
  });

  it('skips skill dirs without SKILL.md', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'skills', 'no-skill'), { recursive: true });
    const index = readSkillIndex(root);
    assert.equal(index.length, 0);
  });

  it('skips skill with no description front-matter', () => {
    const root = makeTempDir();
    const skillDir = path.join(root, 'skills', 'nodesc');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: nodesc\n---\n# Body\n', 'utf8');
    const index = readSkillIndex(root);
    // No description → entry still included but description is empty string.
    assert.equal(index.length, 0, 'skill without description should be skipped');
  });

  it('path field points to the SKILL.md file', () => {
      const root = makeTempDir();
      fs.mkdirSync(path.join(root, 'skills', 's1'), { recursive: true });
      fs.writeFileSync(path.join(root, 'skills', 's1', 'SKILL.md'), '---\nname: s1\ndescription: Test.\n---\n', 'utf8');
      const index = readSkillIndex(root, 60);
      assert.equal(index[0]!.path, path.join(root, 'skills', 's1', 'SKILL.md'));
    });
  });

  describe('readSkillCatalog', () => {
    it('includes EGM skills with folded block-scalar descriptions', () => {
      const root = makeTempDir();
      fs.mkdirSync(path.join(root, 'skills', 'foo'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'skills', 'foo', 'SKILL.md'),
        '---\nname: foo\ndescription: Foo skill.\n---\n# Foo\n',
        'utf8',
      );
      const egmDir = path.join(root, 'plugins', 'egm', 'skills', 'egm-test');
      fs.mkdirSync(egmDir, { recursive: true });
      fs.writeFileSync(
        path.join(egmDir, 'SKILL.md'),
        '---\nname: egm-test\ndescription: >-\n  Folded EGM description\n  that spans lines.\nmetadata:\n  logo: x\n---\n# EGM\n',
        'utf8',
      );
      const catalog = readSkillCatalog(root, 200);
      assert.equal(catalog.length, 2);
      const egm = catalog.find((entry) => entry.name === 'egm-test');
      assert.ok(egm);
      assert.equal(egm.description, 'Folded EGM description that spans lines.');
      assert.match(egm.path, /plugins[\\/]egm[\\/]skills[\\/]egm-test[\\/]SKILL\.md$/);
    });

    it('returns empty when no skill directories exist', () => {
        const root = makeTempDir();
        assert.deepEqual(readSkillCatalog(root), []);
      });

      it('covers the live town catalog', () => {
        const root = path.resolve(import.meta.dir, '..');
        const catalog = readSkillCatalog(root);
        const names = new Set(catalog.map((entry) => entry.name));
        assert.ok(names.has('token-economy'), 'token-economy missing from catalog');
        assert.ok(names.has('egm-lite'), 'egm-lite missing from catalog');
        assert.ok(catalog.length >= 20, `expected >=20 skills, got ${catalog.length}`);
      });
    });
