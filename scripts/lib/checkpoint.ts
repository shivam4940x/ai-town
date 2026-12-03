import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonQuarantine, writeJson } from './state-store.js';

export interface CheckpointEntry {
  id: string;
  ref: string;
  sha: string;
  repoDir: string;
  createdAt: string;
}

function runGit(repoDir: string, args: string[]) {
  const res = spawnSync('git', args, { cwd: repoDir, encoding: 'utf8' });
  return {
    ok: res.status === 0,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

export function getCheckpointLedgerPath(root: string, id: string): string {
  return path.join(root, 'temp', 'checkpoints', `${id}.json`);
}

export function listCheckpoints(root: string, id: string): CheckpointEntry[] {
  const ledgerPath = getCheckpointLedgerPath(root, id);
  const { data } = readJsonQuarantine<CheckpointEntry[]>(ledgerPath, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Snapshot `repoDir` via `git stash create` (or `HEAD` when clean) into
 * `refs/town/checkpoints/<id>/<ts>` without mutating working files or creating a shadow repo.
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

  const stashRes = runGit(resolvedRepo, ['stash', 'create']);
  const sha =
    stashRes.ok && stashRes.stdout
      ? stashRes.stdout
      : runGit(resolvedRepo, ['rev-parse', 'HEAD']).stdout;
  if (!sha) return null;

  const ts = Date.now();
  const safeId = id.replace(/[^a-zA-Z0-9._-]+/g, '-');
  const ref = `refs/town/checkpoints/${safeId}/${ts}`;
  const upd = runGit(resolvedRepo, ['update-ref', ref, sha]);
  if (!upd.ok) {
    throw new Error(`git update-ref failed for ${ref}: ${upd.stderr}`);
  }

  const entry: CheckpointEntry = {
    id,
    ref,
    sha,
    repoDir: inside.stdout || resolvedRepo,
    createdAt: new Date(ts).toISOString(),
  };
  writeJson(getCheckpointLedgerPath(root, id), [...existing, entry]);
  return entry;
}

/** Restore specific files (or all tracked files) from a checkpoint ref/SHA. */
export function restoreCheckpoint(
  repoDir: string,
  refOrSha: string,
  opts: { paths?: string[] } = {},
): { ok: boolean; error?: string } {
  const resolvedRepo = path.resolve(repoDir);
  const args =
    opts.paths && opts.paths.length > 0
      ? ['checkout', refOrSha, '--', ...opts.paths]
      : ['restore', '--source', refOrSha, '--staged', '--worktree', '.'];
  const res = runGit(resolvedRepo, args);
  return res.ok ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}
