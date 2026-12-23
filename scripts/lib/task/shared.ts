import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ColorMode } from '../ascii-ui.js';
import {
  TaskState,
  TaskFrontmatter,
  LintIssue,
  ParsedMarkdownDoc,
  TaskTransition,
  TaskIdentity,
  readMarkdownDoc,
  getTaskPath,
  getTaskDir,
  getTaskLogPath,
  globToRegex,
} from '../task-model.js';

export interface CliOptions {
  json: boolean;
  table: boolean;
  color: ColorMode;
  title: string | undefined;
  project: string | undefined;
  kind: string | undefined;
  role: string | undefined;
  repo: string | undefined;
  parent: string | undefined;
  pane: string | undefined;
  code: string | undefined;
  master: string | undefined;
  older: string | undefined;
  claim: string | undefined;
  evidence: string | undefined;
  conf: string | undefined;
  confirmUser: boolean;
  force: boolean;
  by: string | undefined;
  base: string | undefined;
  commit: string | undefined;
  turns: string | undefined;
  tokens: string | undefined;
  cost: string | undefined;
  positional?: string | undefined;
}

export interface BoardRow {
  id: string;
  title: string;
  project: string;
  kind: string;
  role: string;
  state: string;
  owner: string;
  updated: string;
}

export interface TransitionRun {
  root: string;
  id: string;
  dir: string;
  taskPath: string;
  name: string;
  transition: TaskTransition;
  doc: ParsedMarkdownDoc<TaskFrontmatter>;
  fm: TaskFrontmatter;
  state: TaskState;
  to: TaskState;
  identity: TaskIdentity;
  positionals: string[];
  options: CliOptions;
  patch: Record<string, unknown>;
  extras: Record<string, unknown>;
}

export const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function runGitCmd(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  return {
    ok: res.status === 0,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

export function resolveTaskGitRepo(fm: TaskFrontmatter, root: string): string {
  if (typeof fm.worktree === 'string' && fm.worktree && fs.existsSync(fm.worktree)) return fm.worktree;
  if (typeof fm.repo === 'string' && fm.repo && fs.existsSync(fm.repo)) return fm.repo;
  return root;
}

export function readReportFrontmatter(dir: string): Record<string, unknown> {
  const reportPath = path.join(dir, 'report.md');
  if (!fs.existsSync(reportPath)) return {};
  try {
    return readMarkdownDoc(reportPath).frontmatter;
  } catch {
    return {};
  }
}

export function resolveTargetCommit(
  fm: TaskFrontmatter,
  reportFm: Record<string, unknown>,
  explicit?: string,
): string {
  if (explicit && explicit.trim()) return explicit.trim();
  if (typeof reportFm.commit === 'string' && reportFm.commit.trim() && !reportFm.commit.trim().startsWith('<')) {
    return reportFm.commit.trim();
  }
  return 'HEAD';
}

export function resolveReproCommit(
  fm: TaskFrontmatter,
  reportFm: Record<string, unknown>,
): string | null {
  for (const val of [fm.repro_commit, reportFm.repro_commit]) {
    if (typeof val === 'string' && val.trim() && !val.trim().startsWith('<')) return val.trim();
  }
  return null;
}

export function readFrontmatterFile(filePath: string): {
  fm: Record<string, unknown>;
  body: string;
  raw: string;
} {
  const raw = fs.readFileSync(filePath, 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let fm: Record<string, unknown> = {};
  let body = raw;
  if (m) {
    try {
      fm = JSON.parse(JSON.stringify(m[1]));
    } catch {
      fm = {};
    }
    const parsed: Record<string, unknown> = {};
    for (const line of m[1]!.split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (kv) parsed[kv[1]!] = kv[2]!.trim();
    }
    fm = parsed;
    body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').trimStart();
  }
  return { fm, body, raw };
}

export function writeFrontmatterFile(
  filePath: string,
  fm: Record<string, unknown>,
  body: string,
): void {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(fm)) {
    if (v === undefined) continue;
    lines.push(`${k}: ${JSON.stringify(v)}`);
  }
  fs.writeFileSync(filePath, `---\n${lines.join('\n')}\n---\n${body ? '\n' + body : ''}`, 'utf8');
}

export function matchesScope(file: string, scope: string[]): boolean {
  if (scope.length === 0) return true;
  return scope.some((g) => globToRegex(g).test(file));
}

export function normalizeIdInput(input: string): string {
  return input.replace(/\\/g, '/').replace(/\/task\.md$/i, '').replace(/\/$/, '').split('/').pop() || input;
}

export function resolveTaskFile(root: string, idOrPath: string): string {
  if (idOrPath.endsWith('.md')) {
    const abs = path.isAbsolute(idOrPath) ? idOrPath : path.resolve(root, idOrPath);
    if (!fs.existsSync(abs)) fail(`Task file not found: ${abs}`);
    return abs;
  }
  const id = normalizeIdInput(idOrPath);
  const p = getTaskPath(root, id);
  if (fs.existsSync(p)) return p;
  fail(`Task not found: ${id} (${p})`);
}

export function requireTask(root: string, id: string): void {
  if (!fs.existsSync(getTaskPath(root, id))) fail(`Task not found: ${id}`);
}

export function countRejects(dir: string): number {
  const logPath = path.join(dir, 'log.jsonl');
  if (!fs.existsSync(logPath)) return 0;
  let count = 0;
  for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as Record<string, unknown>;
      if (entry.command === 'reject' || entry.to === 'rejected') count++;
    } catch {
      // ignore corrupt line
    }
  }
  return count;
}

export function getFlag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}
