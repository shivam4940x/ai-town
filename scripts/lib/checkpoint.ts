import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonQuarantine, withLock, writeJson } from './state-store.js';

export interface CheckpointEntry {
  id: string;
  ref: string;
  sha: string;
  tree: string;
  repoDir: string;
  createdAt: string;
}

function runGit(repoDir: string, args: string[], env?: NodeJS.ProcessEnv) {
  const res = spawnSync('git', args, { cwd: repoDir, encoding: 'utf8', env });
  return {
    ok: res.status === 0,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

export function getCheckpointLedgerPath(root: string, id: string): string {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '');
  if (!safeId) throw new Error(`Invalid checkpoint id: ${JSON.stringify(id)}`);
  return path.join(root, 'temp', 'checkpoints', `${safeId}.json`);
}

export function listCheckpoints(root: string, id: string): CheckpointEntry[] {
  const ledgerPath = getCheckpointLedgerPath(root, id);
  const { data } = readJsonQuarantine<CheckpointEntry[]>(ledgerPath, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Snapshot `repoDir` via an isolated index (the real index is never touched) so
 * tracked, modified, deleted, and untracked (non-ignored) files are all
 * captured. The commit/tree are stored under `refs/town/checkpoints/<id>/<ts>`.
 * Ledger updates are serialized with `withLock`; git commands run outside the
 * lock.
 */
export function snapshotCheckpoint(
  root: string,
  repoDir: string,
  id: string,
  opts: { force?: boolean } = {},
): CheckpointEntry | null {
  const existing = listCheckpoints(root, id);
  if (existing.length > 0 && !opts.force) {
    return existing[existing.length - 1] ?? null;
  }

  const resolvedRepo = path.resolve(repoDir);
  const inside = runGit(resolvedRepo, ['rev-parse', '--show-toplevel']);
  if (!inside.ok) return null;
  const repoRoot = inside.stdout || resolvedRepo;

  const tmpIndex = path.join(os.tmpdir(), `ai-town-checkpoint-${process.pid}-${Date.now()}.index`);
  let tree = '';
  let sha = '';
  try {
    const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    const readTree = runGit(resolvedRepo, ['read-tree', 'HEAD'], env);
    if (!readTree.ok) return null;

    const add = runGit(resolvedRepo, ['add', '-A'], env);
    if (!add.ok) return null;

    const writeTree = runGit(resolvedRepo, ['write-tree'], env);
    tree = writeTree.stdout;
    if (!tree) return null;

    const ts = Date.now();
    const commit = runGit(resolvedRepo, [
      'commit-tree',
      tree,
      '-p',
      'HEAD',
      '-m',
      `town checkpoint ${id} ${ts}`,
    ], env);
    sha = commit.stdout;
    if (!sha) return null;
  } finally {
    fs.rmSync(tmpIndex, { recursive: true, force: true });
  }

  const ts = Date.now();
  const safeId = id.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '');
  let suffix = `${ts}`;
  let seq = 0;
  while (runGit(resolvedRepo, ['show-ref', '--verify', '--quiet', `refs/town/checkpoints/${safeId}/${suffix}`]).ok) {
    seq += 1;
    suffix = `${ts}-${process.pid}-${seq}`;
  }
  const ref = `refs/town/checkpoints/${safeId}/${suffix}`;
  const treeRef = `refs/town/checkpoints/tree/${safeId}/${suffix}`;
  const upd = runGit(resolvedRepo, ['update-ref', ref, sha]);
  if (!upd.ok) {
    throw new Error(`git update-ref failed for ${ref}: ${upd.stderr}`);
  }
  const updTree = runGit(resolvedRepo, ['update-ref', treeRef, tree]);
  if (!updTree.ok) {
    throw new Error(`git update-ref failed for ${treeRef}: ${updTree.stderr}`);
  }

  const entry: CheckpointEntry = {
    id,
    ref,
    sha,
    tree,
    repoDir: repoRoot,
    createdAt: new Date(ts).toISOString(),
  };

  // Lock only the ledger read-modify-write, not the (potentially slow) git commands.
  const ledgerPath = getCheckpointLedgerPath(root, id);
  withLock(root, `checkpoint-ledger:${safeId}`, () => {
    const current = listCheckpoints(root, id);
    writeJson(ledgerPath, [...current, entry]);
  });

  return entry;
}

/**
 * Restore from a checkpoint ref/SHA.
 *
 * Full restore (no `paths`) uses `git read-tree --reset -u <sha>` to reset the
 * worktree and index to the snapshot, then `git clean -fd` removes untracked
 * files and empty directories created after the snapshot (ignored files are
 * preserved). A final `git reset --mixed HEAD` resets the index so files that
 * were untracked at snapshot time return as untracked rather than staged adds.
 * This is destructive by design and is only called during explicit rollback.
 *
 * Explicit `paths` restore stays checkout-by-path and does not clean.
 */
export function restoreCheckpoint(
  repoDir: string,
  refOrSha: string,
  opts: { paths?: string[] } = {},
): { ok: boolean; error?: string } {
  const resolvedRepo = path.resolve(repoDir);

  if (opts.paths && opts.paths.length > 0) {
    const res = runGit(resolvedRepo, ['checkout', refOrSha, '--', ...opts.paths]);
    return res.ok ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
  }

  // Full, destructive restore: reset worktree+index to the snapshot tree.
  const reset = runGit(resolvedRepo, ['read-tree', '--reset', '-u', refOrSha]);
  if (!reset.ok) {
    return { ok: false, error: reset.stderr || reset.stdout };
  }

  // Remove untracked files and empty directories created after the snapshot;
  // ignored files are preserved because `-x` is intentionally absent.
  const clean = runGit(resolvedRepo, ['clean', '-fd']);
  if (!clean.ok) {
    return { ok: false, error: clean.stderr || clean.stdout };
  }

  // Reset the index without touching the worktree so files that were untracked
  // at snapshot time are restored as untracked, not staged additions.
  const resetIndex = runGit(resolvedRepo, ['reset', '--mixed', 'HEAD']);
  if (!resetIndex.ok) {
    return { ok: false, error: resetIndex.stderr || resetIndex.stdout };
  }

  return { ok: true };
}
