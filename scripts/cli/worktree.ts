#!/usr/bin/env bun
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir, normalizePathForCompare } from '../lib/common.js';

export interface WorktreeEntry {
  path: string;
  head?: string;
  branch?: string;
}

function runGit(repo: string, args: string[]) {
  const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

export function getWorktreePath(repo: string, id: string, role: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9._-]+/g, '-');
  const safeRole = role.replace(/[^a-zA-Z0-9._-]+/g, '-');
  return path.join(path.resolve(repo), '.town-worktrees', `${safeId}-${safeRole}`);
}

export function getWorktreeBranch(id: string, role: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9._-]+/g, '-');
  const safeRole = role.replace(/[^a-zA-Z0-9._-]+/g, '-');
  return `town/${safeId}-${safeRole}`;
}

export function createWorktree(
  repo: string,
  opts: { id: string; role: string; base?: string },
): { worktreePath: string; branch: string; baseSha: string } {
  const repoPath = path.resolve(repo);
  const worktreePath = getWorktreePath(repoPath, opts.id, opts.role);
  const branch = getWorktreeBranch(opts.id, opts.role);
  const baseRef = opts.base || 'HEAD';

  const headRes = runGit(repoPath, ['rev-parse', baseRef]);
  if (!headRes.ok) {
    throw new Error(`Cannot resolve base ref "${baseRef}" in ${repoPath}: ${headRes.stderr}`);
  }
  const baseSha = headRes.stdout;

  if (fs.existsSync(worktreePath)) {
    return { worktreePath, branch, baseSha };
  }

  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  const branchExists = runGit(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).ok;
  const addArgs = branchExists
    ? ['worktree', 'add', worktreePath, branch]
    : ['worktree', 'add', '-b', branch, worktreePath, baseRef];

  const addRes = runGit(repoPath, addArgs);
  if (!addRes.ok) {
    throw new Error(`git worktree add failed: ${addRes.stderr || addRes.stdout}`);
  }
  return { worktreePath, branch, baseSha };
}

export function listWorktrees(repo: string): WorktreeEntry[] {
  const res = runGit(path.resolve(repo), ['worktree', 'list', '--porcelain']);
  if (!res.ok) throw new Error(`git worktree list failed: ${res.stderr}`);

  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) {
      if (current) entries.push(current);
      current = null;
      continue;
    }
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length).trim() };
    } else if (current && line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim();
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
    }
  }
  if (current) entries.push(current);
  return entries;
}

export function checkWorktreeMerge(
  repo: string,
  opts: { id: string; role: string },
): { clean: boolean; branch: string; diffStat: string; statusShort: string } {
  const worktreePath = getWorktreePath(repo, opts.id, opts.role);
  const branch = getWorktreeBranch(opts.id, opts.role);
  if (!fs.existsSync(worktreePath)) {
    throw new Error(`Worktree not found: ${worktreePath}`);
  }
  const st = runGit(worktreePath, ['status', '--short']);
  const diff = runGit(path.resolve(repo), ['diff', '--stat', `HEAD...${branch}`]);
  return {
    clean: st.ok && st.stdout.length === 0,
    branch,
    diffStat: diff.ok ? diff.stdout : '',
    statusShort: st.stdout,
  };
}

export function removeWorktree(
  repo: string,
  opts: { id: string; role: string; force?: boolean; deleteBranch?: boolean },
): { removed: string; branchDeleted: boolean } {
  const repoPath = path.resolve(repo);
  const worktreePath = getWorktreePath(repoPath, opts.id, opts.role);
  const branch = getWorktreeBranch(opts.id, opts.role);

  if (fs.existsSync(worktreePath)) {
    const args = ['worktree', 'remove', ...(opts.force ? ['--force'] : []), worktreePath];
    const res = runGit(repoPath, args);
    if (!res.ok) throw new Error(`git worktree remove failed: ${res.stderr || res.stdout}`);
  }

  let branchDeleted = false;
  if (opts.deleteBranch) {
    const bRes = runGit(repoPath, ['branch', opts.force ? '-D' : '-d', branch]);
    branchDeleted = bRes.ok;
  }
  return { removed: worktreePath, branchDeleted };
}

function parseCli(argv: string[]) {
  const cmd = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'list';
  const flags: Record<string, any> = { json: false, force: false, 'delete-branch': false };
  for (let i = cmd === argv[0] ? 1 : 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') flags.json = true;
    else if (a === '--force') flags.force = true;
    else if (a === '--delete-branch') flags['delete-branch'] = true;
    else if (a.startsWith('--') && i + 1 < argv.length) flags[a.slice(2)] = argv[++i];
  }
  return { cmd, flags };
}

const isCli =
  process.argv[1] &&
  normalizePathForCompare(path.resolve(process.argv[1])) ===
    normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));

if (isCli) {
  const defaultRepo = getRootDir(import.meta.url);
  const { cmd, flags } = parseCli(process.argv.slice(2));
  const repo = flags.repo ? String(flags.repo) : defaultRepo;

  try {
    if (cmd === 'create') {
      if (!flags.id || !flags.role) throw new Error('create requires --id and --role');
      const res = createWorktree(repo, {
        id: String(flags.id),
        role: String(flags.role),
        ...(flags.base ? { base: String(flags.base) } : {}),
      });
      console.log(flags.json ? JSON.stringify(res, null, 2) : `[worktree] created ${res.worktreePath} (${res.branch} @ ${res.baseSha.slice(0, 7)})`);
    } else if (cmd === 'merge-check' || cmd === 'diff') {
      if (!flags.id || !flags.role) throw new Error(`${cmd} requires --id and --role`);
      const res = checkWorktreeMerge(repo, { id: String(flags.id), role: String(flags.role) });
      console.log(flags.json ? JSON.stringify(res, null, 2) : `[worktree] ${res.branch} clean=${res.clean}\n${res.diffStat || '(no committed diff)'}`);
    } else if (cmd === 'remove') {
      if (!flags.id || !flags.role) throw new Error('remove requires --id and --role');
      const res = removeWorktree(repo, {
        id: String(flags.id),
        role: String(flags.role),
        force: Boolean(flags.force),
        deleteBranch: Boolean(flags['delete-branch']),
      });
      console.log(flags.json ? JSON.stringify(res, null, 2) : `[worktree] removed ${res.removed}`);
    } else {
      const list = listWorktrees(repo);
      if (flags.json) console.log(JSON.stringify(list, null, 2));
      else for (const w of list) console.log(`${w.path} (${w.branch || 'detached'} @ ${(w.head || '').slice(0, 7)})`);
    }
  } catch (err: any) {
    console.error(`[worktree] ERROR: ${err?.message || err}`);
    process.exit(1);
  }
}
