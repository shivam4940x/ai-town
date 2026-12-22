#!/usr/bin/env bun
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boxedTable, resolveTheme, table, type ColorMode } from '../lib/ascii-ui.js';
import { getRootDir } from '../lib/common.js';
import { appendEvent } from '../lib/event-log.js';
import { withLock } from '../lib/state-store.js';
import { createWorktree } from './worktree.js';
import { loadConfig, suggestHarness, type RegistryAgent } from './model-router.js';
import { usage as harnessUsage } from '../adapters/usage.js';
import {
  buildCallbackMessage,
  deliverCallback,
  evaluateBudget,
  findTransition,
  getTaskDir,
  getTaskLogPath,
  getTaskPath,
  getWorkDir,
  lintHandoffFile,
  lintReportFile,
  lintTaskFile,
  normalizeTaskIdDate,
  parseFindingIndices,
  parseMarkdownDoc,
  readMarkdownDoc,
  renderFrontmatter,
  sameActor,
  FAILURE_CODES,
  isFailureCode,
  writeTaskFrontmatter,
  type LintIssue,
  type ParsedMarkdownDoc,
  type TaskFrontmatter,
  type TaskIdentity,
  type TaskState,
  type TaskTransition,
  type TransitionName,
  buildFactIdentity,
  readFacts,
  appendFact,
  validateFact,
  computeFileDrift,
  extractPlanFiles,
  globToRegex,
  isTestFilePath,
} from '../lib/task-model.js';

interface CliOptions {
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

interface BoardRow {
  id: string;
  title: string;
  project: string;
  kind: string;
  role: string;
  state: string;
  owner: string;
  updated: string;
}

const TRANSITION_NAMES = new Set<TransitionName>([
  'ready', 'claim', 'heartbeat', 'block', 'await-user', 'resume', 'submit',
  'verify', 'close', 'reject', 'archive',
]);

function getFlag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}

function parseOptions(argv: string[]): CliOptions {
  return {
    json: argv.includes('--json'),
    table: argv.includes('--table'),
    color: argv.includes('--plain') || argv.includes('--no-color') ? 'never' : argv.includes('--color') ? 'always' : 'auto',
    title: getFlag(argv, '--title'),
    project: getFlag(argv, '--project'),
    kind: getFlag(argv, '--kind'),
    role: getFlag(argv, '--role'),
    repo: getFlag(argv, '--repo'),
    parent: getFlag(argv, '--parent'),
    pane: getFlag(argv, '--pane'),
    code: getFlag(argv, '--code'),
    master: getFlag(argv, '--master'),
    older: getFlag(argv, '--older'),
    claim: getFlag(argv, '--claim'),
    evidence: getFlag(argv, '--evidence'),
    conf: getFlag(argv, '--conf'),
    confirmUser: argv.includes('--confirm-user'),
    force: argv.includes('--force'),
    by: getFlag(argv, '--by'),
    base: getFlag(argv, '--base'),
    commit: getFlag(argv, '--commit'),
    turns: getFlag(argv, '--turns'),
    tokens: getFlag(argv, '--tokens'),
    cost: getFlag(argv, '--cost'),
  };
}

const FLAG_NAMES = new Set([
  '--json', '--table', '--plain', '--no-color', '--color',
  '--title', '--project', '--kind', '--role', '--repo', '--parent',
  '--pane', '--code', '--master', '--older', '--claim', '--evidence', '--conf', '--confirm-user', '--force', '--by',
  '--base', '--commit',
  '--turns', '--tokens', '--cost', '--auto-usage',
]);

function collectPositionals(argv: string[], options: CliOptions): string[] {
  const values = new Set(
    [options.title, options.project, options.kind, options.role, options.repo,
      options.parent, options.pane, options.code, options.master, options.older,
      options.claim, options.evidence, options.conf, options.by, options.base, options.commit,
      options.turns, options.tokens, options.cost]
      .filter((v): v is string => typeof v === 'string'),
  );
  return argv.slice(1).filter((a) => !FLAG_NAMES.has(a) && !values.has(a));
}

function printHelp(): void {
  console.log(`Usage: bun scripts/cli/task.ts <command> [args] [options]

Commands:
  new --title <t> --project <p> --kind <k> --role <r> --repo <abs-path> [--parent <id>]
  lint <id|path>
  board [--table|--json]
  ready <id> [--force]
  claim <id> [--pane <pane>] [--master <pane>]
  heartbeat <id> [--turns <n>] [--tokens <n>] [--cost <usd>] [--auto-usage] [--pane <pane>]
  handoff <id> [--pane <pane>] [--master <pane>]
  block <id> "<reason>" --code <code> [--pane <pane>]
  await-user <id> "<question>" [--pane <pane>]
  resume <id> [--pane <pane>]
  submit <id> [--pane <pane>]
  verify <id> [--pane <pane>]
  close <id> [--pane <pane>]
  reject <id> "<why>" [--pane <pane>]
  drift <id> [--base <ref>] [--commit <ref>] [--json]
  suggest <id> [--json]   cheapest harness by town/agents.json pass_rate (escalates after reject #2)
  verify-pack <id>
  archive [--older 7d]
  fact add <id> --kind <k> --claim <c> --evidence <e> [--conf high|med|low] [--pane <pane>]
  fact ls <id> [--kind <k>] [--json]
  fact refute <id> <fid> --claim <c> --evidence <e> [--conf high|med|low] [--pane <pane>]

Options:
  --json      Machine-readable output
  --table     ASCII table output
  --plain     No ANSI color
`);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function normalizeIdInput(input: string): string {
  return input.replace(/\\/g, '/').replace(/\/task\.md$/i, '').replace(/\/$/, '').split('/').pop() || input;
}

function resolveTaskFile(root: string, idOrPath: string): string {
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

function listExistingTaskIds(root: string): Set<string> {
  const ids = new Set<string>();
  const addMatches = (name: string) => {
    const base = name.replace(/\.md$/i, '');
    ids.add(base);
    // Capture full v2 ids (T-YYMMDD-NN or T-YYMMDD-NN.N) wherever they appear.
    const re = /T-\d{6}-\d{2}(?:\.\d+)?/g;
    for (const m of base.matchAll(re)) ids.add(m[0]);
    // v1 numeric ids like "006-..." / "006"
    const num = /^(\d{1,6})(?:[-_.]|$)/.exec(base);
    if (num) ids.add(num[1]!);
  };

  const workDir = getWorkDir(root);
  if (fs.existsSync(workDir)) {
    for (const ent of fs.readdirSync(workDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      addMatches(ent.name);
      const taskPath = path.join(workDir, ent.name, 'task.md');
      if (fs.existsSync(taskPath)) {
        try {
          const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
          if (typeof doc.frontmatter.id === 'string' && doc.frontmatter.id) addMatches(doc.frontmatter.id);
        } catch {
          // ignore unreadable task files during allocation scan
        }
      }
    }
  }

  // v1/v2 collision guard: scan temp/ (covers temp/tasks, temp/<project>/tasks, etc.)
  const tempRoot = path.join(root, 'temp');
  const scan = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        addMatches(ent.name);
        scan(full);
      } else if (ent.isFile()) {
        addMatches(ent.name);
      }
    }
  };
  scan(tempRoot);
  return ids;
}

function allocateTaskId(root: string, now = new Date()): string {
  return withLock(root, 'task-id', () => {
    const date = normalizeTaskIdDate(now);
    const used = listExistingTaskIds(root);
    let max = 0;
    const re = new RegExp(`^T-${date}-(\\d{2})(?:\\.\\d+)?$`);
    for (const id of used) {
      const m = re.exec(id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    // also guard against exact collisions by bumping
    let n = max + 1;
    while (true) {
      const candidate = `T-${date}-${String(n).padStart(2, '0')}`;
      if (!used.has(candidate) && !fs.existsSync(getTaskDir(root, candidate))) return candidate;
      n++;
      if (n > 999) fail(`No available task id for date ${date}`);
    }
  });
}

function yamlQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@#\\-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

function renderTaskTemplate(opts: {
  id: string;
  title: string;
  project: string;
  kind: string;
  role: string;
  repo: string;
  parent: string | undefined;
}): string {
  const parent = opts.parent ? yamlQuote(opts.parent) : 'null';
  const scope = opts.kind === 'build' ? '  - <path-or-glob>' : '[]';
  const proof = opts.kind === 'recon' ? '[]' : '  - <command>';
  return `---
id: ${opts.id}
title: ${yamlQuote(opts.title)}
project: ${yamlQuote(opts.project)}
kind: ${opts.kind}
role: ${opts.role}
repo: ${yamlQuote(opts.repo)}
scope:
${scope === '[]' ? '  []' : scope}
proof:
${proof === '[]' ? '  []' : proof}
budget:
  tier: medium
  max_turns: 20
parent: ${parent}
skills: []
reuse: <pane-or-spawn-reason>
plan: inline
state: draft
---

## Goal
${opts.title}

## Context
- Intent/Spec/Plan: <link>
- Files: <paths>
- Prior tasks: <ids>

## Constraints
- Stay within declared scope.
- Do not touch node_modules/, .git/, graphify-out/.

## Acceptance
- <checkable bullet mapped to proof>

## Out of scope
- <explicit exclusion>
`;
}

function cmdNew(root: string, options: CliOptions): void {
  const title = options.title?.trim();
  const project = options.project?.trim();
  const kind = options.kind?.trim();
  const role = options.role?.trim();
  const repo = options.repo?.trim();
  const parent = options.parent?.trim();
  if (!title || !project || !kind || !role || !repo) {
    fail('task new requires --title --project --kind --role --repo');
  }
  const allowedKinds = new Set(['recon', 'build', 'review', 'ops', 'graph-refresh', 'docs']);
  const allowedRoles = new Set(['master', 'builder', 'scout', 'reviewer', 'ops', 'co-lead']);
  if (!allowedKinds.has(kind)) fail(`Invalid --kind: ${kind}`);
  if (!allowedRoles.has(role)) fail(`Invalid --role: ${role}`);
  if (!path.isAbsolute(repo)) fail(`--repo must be an absolute path: ${repo}`);
  if (parent && !/^T-\d{6}-\d{2}(?:\.\d+)?$/.test(parent)) fail(`Invalid --parent: ${parent}`);

  const id = allocateTaskId(root);
  const dir = getTaskDir(root, id);
  const taskPath = getTaskPath(root, id);
  ensureDir(dir);
  if (fs.existsSync(taskPath)) fail(`Task already exists: ${taskPath}`);

  const content = renderTaskTemplate({ id, title, project, kind, role, repo, parent });
  fs.writeFileSync(taskPath, content, 'utf8');

  const ts = new Date().toISOString();
  const logEntry = { ts, from: null, to: 'draft', by: 'task-cli', command: 'new' };
  fs.appendFileSync(getTaskLogPath(root, id), JSON.stringify(logEntry) + '\n', 'utf8');
  appendEvent(root, {
    type: 'task.new',
    actor: 'task-cli',
    state: 'ok',
    detail: `Created ${id} (${kind}/${role})`,
    source: 'task',
    meta: { id, project, kind, role, repo, parent: parent ?? null, path: path.relative(root, taskPath) },
  });

  const rel = path.relative(root, taskPath).replace(/\\/g, '/');
  if (options.json) {
    console.log(JSON.stringify({ ok: true, id, path: rel, state: 'draft' }, null, 2));
  } else {
    console.log(`${id} ${rel}`);
  }
}

function formatIssues(issues: LintIssue[]): string {
  return issues.map((i) => `- ${i.path}: ${i.message}`).join('\n');
}

function cmdLint(root: string, target: string | undefined, options: CliOptions): void {
  if (!target) fail('task lint requires <id|path>');
  const file = resolveTaskFile(root, target);
  const issues = lintTaskFile(file);
  const ok = issues.length === 0;
  const rel = path.relative(root, file).replace(/\\/g, '/');
  if (options.json) {
    console.log(JSON.stringify({ ok, path: rel, issues }, null, 2));
  } else if (ok) {
    console.log(`OK ${rel}`);
  } else {
    console.error(`FAIL ${rel}\n${formatIssues(issues)}`);
  }
  process.exit(ok ? 0 : 2);
}

function readLastLogEntry(logPath: string): Record<string, unknown> | null {
  if (!fs.existsSync(logPath)) return null;
  try {
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) return null;
    return JSON.parse(lines[lines.length - 1]!) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function collectBoard(root: string): BoardRow[] {
  const workDir = getWorkDir(root);
  if (!fs.existsSync(workDir)) return [];
  const rows: BoardRow[] = [];
  for (const ent of fs.readdirSync(workDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const taskPath = path.join(workDir, ent.name, 'task.md');
    if (!fs.existsSync(taskPath)) continue;
    try {
      const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
      const fm = doc.frontmatter;
      const last = readLastLogEntry(path.join(workDir, ent.name, 'log.jsonl'));
      const updated = (typeof last?.ts === 'string' && last.ts) || fs.statSync(taskPath).mtime.toISOString();
      rows.push({
        id: typeof fm.id === 'string' ? fm.id : ent.name,
        title: typeof fm.title === 'string' ? fm.title : '',
        project: typeof fm.project === 'string' ? fm.project : '',
        kind: typeof fm.kind === 'string' ? fm.kind : '',
        role: typeof fm.role === 'string' ? fm.role : '',
        state: typeof fm.state === 'string' ? fm.state : 'unknown',
        owner: typeof fm.owner === 'string' ? fm.owner : typeof fm.reuse === 'string' ? fm.reuse : '',
        updated,
      });
    } catch {
      rows.push({
        id: ent.name,
        title: '(unreadable task.md)',
        project: '',
        kind: '',
        role: '',
        state: 'error',
        owner: '',
        updated: fs.statSync(taskPath).mtime.toISOString(),
      });
    }
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  return rows;
}

function writeBoardJson(root: string, rows: BoardRow[]): string {
  const outPath = path.join(getWorkDir(root), 'board.json');
  ensureDir(path.dirname(outPath));
  fs.writeFileSync(outPath, JSON.stringify(rows, null, 2) + '\n', 'utf8');
  return outPath;
}

function renderBoardTable(rows: BoardRow[], options: CliOptions): string {
  const theme = resolveTheme();
  const headers = ['ID', 'State', 'Kind', 'Role', 'Title', 'Owner'];
  const body = rows.map((r) => [r.id, r.state, r.kind, r.role, r.title, r.owner]);
  const width = Math.max(60, Math.min(process.stdout?.columns ?? 100, 140));
  return boxedTable('Town Board', headers, body, {
    theme,
    color: options.color,
    width,
  });
}

function cmdBoard(root: string, options: CliOptions): void {
  const rows = collectBoard(root);
  const outPath = writeBoardJson(root, rows);
  if (options.json) {
    console.log(JSON.stringify({ ok: true, path: path.relative(root, outPath).replace(/\\/g, '/'), count: rows.length, rows }, null, 2));
    return;
  }
  console.log(renderBoardTable(rows, options));
  console.log(`board: ${path.relative(root, outPath).replace(/\\/g, '/')}`);
}

// ── State machine transitions ────────────────────────────────────────────────

interface TransitionRun {
  root: string;
  id: string;
  dir: string;
  taskPath: string;
  name: TransitionName;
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

/** Worker commands reuse work/<id>/.session; verifier commands get a fresh process id. */
function resolveIdentity(
  argv: string[],
  root: string,
  id: string,
  fm: TaskFrontmatter,
  reuseStored: boolean,
): TaskIdentity {
  const pane = getFlag(argv, '--pane') || process.env.HC_TERMINAL_ID
    || (typeof fm.reuse === 'string' ? fm.reuse : 'local');
  const harness = process.env.HC_HARNESS || process.env.TOWN_HARNESS || 'opencode';
  let session = process.env.CLAUDE_SESSION_ID || process.env.OPENCODE_SESSION_ID || process.env.HC_SESSION_ID;
  if (!session && reuseStored) {
    const file = path.join(getTaskDir(root, id), '.session');
    if (fs.existsSync(file)) session = fs.readFileSync(file, 'utf8').trim();
  }
  if (!session) {
    // shortcut: process-local session id; verifiers should pass a harness env id.
    session = `${process.pid}-${Date.now().toString(36)}`;
    if (reuseStored) fs.writeFileSync(path.join(getTaskDir(root, id), '.session'), session, 'utf8');
  }
  return { harness, pane, session, raw: `${harness}@${pane}#${session}` };
}

function countRejects(dir: string): number {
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

function runGuards(run: TransitionRun): void {
  for (const guard of run.transition.guards) {
    switch (guard) {
      case 'dor': {
        const issues = lintTaskFile(run.taskPath);
        if (issues.length) fail(`DoR failed for ${run.id}: ${formatIssues(issues)}`);
        break;
      }
      case 'verify-capacity': {
        if (run.fm.kind === 'build' && !run.options.force) {
          const busyCount = collectBoard(run.root).filter(
            (r) => r.state === 'submitted' || r.state === 'verifying',
          ).length;
          if (busyCount > 3) {
            fail(
              `ready refused for ${run.id}: verify capacity exceeded (${busyCount} submitted/verifying; max 3). Use --force to override.`,
            );
          }
        }
        break;
      }
      case 'plan-accepted': {
        if (run.fm.kind === 'build') {
          const planMd = path.join(run.dir, 'plan.md');
          const hasAcceptedPlan =
            fs.existsSync(planMd) && /^## Accepted\s*$/m.test(fs.readFileSync(planMd, 'utf8'));
          const inlineOk =
            run.fm.plan === 'inline' && countNumberedSteps(run.doc.body, 'Goal') >= 3;
          if (!hasAcceptedPlan && !inlineOk) {
            const message = buildCallbackMessage(
              'ASSIST',
              run.id,
              ['ambiguous-spec', '', 'plan not accepted'],
            );
            deliverCallback({
              root: run.root,
              id: run.id,
              message,
              bin: process.env.TOWN_HC_BIN || 'hc',
              master: run.options.master ?? 'master',
            });
            fail(
              `claim refused for ${run.id}: plan not accepted (plan.md has no accepted ## Accepted section, or plan is not inline with >= 3 numbered Goal steps)`,
            );
          }
        }
        break;
      }
      case 'worktree': {
        if (run.fm.kind === 'build') {
          const wt = createWorktree(run.fm.repo, { id: run.id, role: run.fm.role });
          withLock(run.root, `wt-${wt.worktreePath}`, () => true);
          run.patch.worktree = wt.worktreePath;
          run.extras.worktree = wt.worktreePath;
        }
        break;
      }
      case 'report-lint': {
        const report = path.join(run.dir, 'report.md');
        if (!fs.existsSync(report)) fail(`submit requires report.md: ${report}`);
        const issues = lintReportFile(report);
        if (issues.length) fail(`report.md lint failed: ${formatIssues(issues)}`);
        const doc = readMarkdownDoc<TaskFrontmatter>(report);
        if (doc.frontmatter.id !== run.id) fail(`report.md id mismatch: expected ${run.id}`);
        break;
      }
      case 'not-self': {
        const owner = run.fm.owner;
        if (typeof owner === 'string' && sameActor(owner, run.identity.raw)) {
          fail(`Self-verify refused: ${run.identity.raw} is author ${owner}`);
        }
        const verifyPath = path.join(run.dir, 'verify.md');
        if (fs.existsSync(verifyPath) && typeof owner === 'string') {
          const verifier = readMarkdownDoc<TaskFrontmatter>(verifyPath).frontmatter.verifier;
          if (typeof verifier === 'string' && sameActor(verifier, owner)) {
            fail(`Self-verify refused: verify.md verifier ${verifier} is author ${owner}`);
          }
        }
        break;
      }
      case 'verify-pass': {
        const verifyPath = path.join(run.dir, 'verify.md');
        if (!fs.existsSync(verifyPath)) fail(`close requires verify.md: ${verifyPath}`);
        const verdict = readMarkdownDoc<TaskFrontmatter>(verifyPath).frontmatter.verdict;
        if (verdict !== 'pass') fail(`verify.md verdict must be pass (got ${String(verdict)})`);
        break;
      }
      case 'proof-rerun': {
        if (run.name === 'close' && reportHasCommit(run)) break; // handled by closeProofRerun in cmdTransition
        const proof = Array.isArray(run.fm.proof) ? run.fm.proof.filter((c): c is string => typeof c === 'string') : [];
        if (proof.length === 0) break;
        const cwd = typeof run.fm.worktree === 'string' && fs.existsSync(run.fm.worktree)
          ? run.fm.worktree
          : run.fm.repo;
        const shell = process.platform === 'win32' ? 'cmd' : 'sh';
        const shellArgs = (cmd: string) => (process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd]);
        const results = proof.map((cmd) => {
          const res = spawnSync(shell, shellArgs(cmd), { cwd, encoding: 'utf8', stdio: 'pipe' });
          return { cmd, exit: res.status ?? 1 };
        });
        fs.writeFileSync(
          path.join(run.dir, 'proof.jsonl'),
          results.map((r) => JSON.stringify(r)).join('\n') + '\n',
          'utf8',
        );
        run.extras.proof = results;
        const failed = results.filter((r) => r.exit !== 0);
        if (failed.length) {
          fail(`proof re-run failed: ${failed.map((r) => `${r.cmd} -> ${r.exit}`).join(', ')}`);
        }
        break;
      }
      case 'loop-limit': {
        const rejects = countRejects(run.dir);
        if (rejects >= 2) fail(`Max rejection loops (2) reached for ${run.id}; escalate to human`);
        break;
      }
      case 'older':
        break; // archive range checked by cmdArchive
    }
  }
}

function resolveFindingIndices(dir: string): string {
  const verifyPath = path.join(dir, 'verify.md');
  if (!fs.existsSync(verifyPath)) return '1';
  return parseFindingIndices(fs.readFileSync(verifyPath, 'utf8'));
}

function callbackMessage(run: TransitionRun): string | null {
  const id = run.id;
  const reasonOrWhy = run.positionals.slice(1).join(' ');
  switch (run.transition.verb) {
    case 'CLAIM':
      return buildCallbackMessage('CLAIM', id, [run.identity.pane, `work/${id}/task.md`]);
    case 'DONE':
      return buildCallbackMessage('DONE', id, ['', `work/${id}/report.md`]);
    case 'ASSIST':
      return buildCallbackMessage('ASSIST', id, [run.options.code || 'scope', '', reasonOrWhy]);
    case 'ASK':
      return buildCallbackMessage('ASK', id, [`work/${id}/task.md`, '', reasonOrWhy]);
    case 'CLOSE':
      return buildCallbackMessage('CLOSE', id, ['pass', `work/${id}/verify.md`]);
    case 'REWORK':
      return buildCallbackMessage('REWORK', id, ['verify.md#findings', resolveFindingIndices(run.dir)]);
    default:
      return null;
  }
}

function parseMetricNumber(raw: string | undefined, flag: string, integer: boolean): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) {
    fail(`Invalid ${flag}: ${raw}`);
  }
  return n;
}

function cmdTransition(
  root: string,
  name: TransitionName,
  idOrPath: string | undefined,
  positionals: string[],
  options: CliOptions,
  argv: string[],
): void {
  if (!idOrPath) fail(`task ${name} requires <id>`);
  const taskPath = resolveTaskFile(root, idOrPath);
  const dir = path.dirname(taskPath);
  const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
  const fm = doc.frontmatter;
  const id = typeof fm.id === 'string' && fm.id ? fm.id : normalizeIdInput(idOrPath);
  const state = (typeof fm.state === 'string' ? fm.state : 'draft') as TaskState;
  const transition = findTransition(name, state);
  if (!transition) fail(`Illegal transition: ${name} from ${state} (${id})`);

  const verifierCommand = name === 'verify' || name === 'close' || name === 'reject';
  const identity = resolveIdentity(argv, root, id, fm, !verifierCommand);
  const patch: Record<string, unknown> = {};
  const extras: Record<string, unknown> = {};
  const run: TransitionRun = {
    root, id, dir, taskPath, name, transition, doc, fm, state,
    to: transition.to === '@previous'
      ? ((typeof fm.awaiting_from === 'string' ? fm.awaiting_from : 'in_progress') as TaskState)
      : transition.to,
    identity, positionals, options, patch, extras,
  };

  if (name === 'await-user') {
    if (!positionals.slice(1).join(' ').trim()) fail('await-user requires a question');
    patch.awaiting_from = state;
  }
  if (name === 'resume' && state === 'awaiting_user') patch.awaiting_from = undefined;
  if (name === 'claim') {
    patch.owner = identity.raw;
    if (fm.handoff_required) patch.handoff_required = undefined;
  }
  let budgetHandoffRequired = false;
  let budgetExceeded = false;
  if (name === 'heartbeat') {
    const turns = parseMetricNumber(options.turns, '--turns', true);
    let tokens = parseMetricNumber(options.tokens, '--tokens', true);
    if (argv.includes('--auto-usage')) {
      const usage = harnessUsage(identity.harness);
      if (usage) {
        extras.usage = usage;
        tokens ??= usage.input_tokens + usage.output_tokens;
      } else {
        console.warn(`task: --auto-usage: no usage source for harness ${identity.harness}`);
      }
    }
    const cost = parseMetricNumber(options.cost, '--cost', false);
    if (turns !== undefined) extras.turns = turns;
    if (tokens !== undefined) extras.tokens = tokens;
    if (cost !== undefined) extras.cost = cost;
    const budgetEval = evaluateBudget(
      fm.budget as unknown as Record<string, unknown> | undefined,
      { turns, tokens, cost },
    );
    budgetHandoffRequired = budgetEval.handoffRequired;
    budgetExceeded = budgetEval.exceeded;
    if (budgetHandoffRequired) patch.handoff_required = true;
    if (budgetExceeded) {
      run.to = 'blocked';
      extras.code = 'budget';
      extras.reason = `budget limit reached (${budgetEval.breaches.join(', ')})`;
    }
  }
  if (name === 'block') {
    const code = options.code?.trim();
    if (!code) fail('block requires --code');
    if (!isFailureCode(code)) fail(`block --code must be one of ${[...FAILURE_CODES].join('|')}`);
    extras.code = code;
    extras.reason = positionals.slice(1).join(' ');
  }
  if (name === 'reject') extras.reason = positionals.slice(1).join(' ');

  runGuards(run);

  // ── WP-2.3: bugfix test-first check on verify + close ──
  if (name === 'verify' || name === 'close') {
    const bugfix = checkBugfixTestFirst(root, dir, fm);
    if (bugfix.required && !bugfix.ok) {
      const msg = `${bugfix.verdict_hint}${bugfix.reason ? ` (${bugfix.reason})` : ''}`;
      if (name === 'close') {
        fail(`close refused: ${msg}`);
      }
      extras.verdict_hint = bugfix.verdict_hint;
      extras.bugfix_ok = false;
      console.warn(`task: verdict_hint: ${msg}`);
    }
  }

  // ── WP-2.5: close proof re-run in temp worktree + verifier tier check ──
  if (name === 'close') {
    const pr = closeProofRerun(root, dir, fm);
    if (!pr.ok) {
      const msg = pr.violations.length
        ? `scope violation(s): ${pr.violations.join(', ')}`
        : 'proof re-run failed';
      const message = buildCallbackMessage('ASSIST', id, ['scope', '', msg]);
      const master = options.master || process.env.HC_MASTER_PANE
        || (typeof fm.master_pane === 'string' ? fm.master_pane : 'master');
      deliverCallback({ root, id, message, bin: process.env.TOWN_HC_BIN || 'hc', master });
      fail(`close refused: ${msg}`);
    }
    checkVerifierTier(root, dir, fm.owner ?? '', identity.raw);
  }

  // ── WP-2.5: reject flaky detection ──
  let skipStandardCallback = false;
  if (name === 'reject') {
    const proof = Array.isArray(fm.proof) ? fm.proof.filter((c): c is string => typeof c === 'string') : [];
    if (proof.length > 0) {
      const r1 = runProofWithTimeout(proof, root);
      const r2 = runProofWithTimeout(proof, root);
      const differ = r1.length !== r2.length || r1.some((r, i) => r.exit !== (r2[i]?.exit ?? -1));
      if (differ) {
        const prev = Array.isArray(extras.codes) ? extras.codes : [];
        extras.codes = [...prev, 'test-flaky'];
        const opsPane = process.env.HC_MASTER_PANE || 'master';
        const message = buildCallbackMessage('ASSIST', id, ['test-flaky', '', 'proof results differ; routed to ops']);
        deliverCallback({ root, id, message, bin: process.env.TOWN_HC_BIN || 'hc', master: opsPane });
        skipStandardCallback = true;
      }
    }
  }

  patch.state = run.to;
  const updated = writeTaskFrontmatter(taskPath, patch);

  if (name === 'claim') {
    writeTaskContext(root, id, fm, doc.body);
  }

  const logEntry = {
    ts: new Date().toISOString(),
    from: state,
    to: run.to,
    by: identity.raw,
    command: name,
    ...extras,
  };
  fs.appendFileSync(getTaskLogPath(root, id), JSON.stringify(logEntry) + '\n', 'utf8');
  writeBoardJson(root, collectBoard(root));
  appendEvent(root, {
    type: `task.${name}`,
    actor: identity.raw,
    state: 'ok',
    detail: `${id} ${state} -> ${run.to}`,
    source: 'task',
    meta: { id, from: state, to: run.to, command: name },
  });

  let callback: { ok: boolean; warning?: string } | null = null;
  if (name === 'heartbeat' && budgetExceeded) {
    const message = buildCallbackMessage('ASSIST', id, ['budget']);
    const master = options.master || process.env.HC_MASTER_PANE
      || (typeof fm.master_pane === 'string' ? fm.master_pane : 'master');
    callback = deliverCallback({
      root, id, message,
      bin: process.env.TOWN_HC_BIN || 'hc',
      master,
    });
    if (callback.warning) console.warn(`task: ${callback.warning}`);
  } else if (transition.effects.includes('callback') && !skipStandardCallback) {
    const message = callbackMessage(run);
    if (message) {
      const master = options.master || process.env.HC_MASTER_PANE
        || (typeof fm.master_pane === 'string' ? fm.master_pane : 'master');
      callback = deliverCallback({
        root, id, message,
        bin: process.env.TOWN_HC_BIN || 'hc',
        master,
      });
      if (callback.warning) console.warn(`task: ${callback.warning}`);
    }
  }

  const fmOut = updated.frontmatter;
  if (options.json) {
    console.log(JSON.stringify({
      ok: true,
      id,
      command: name,
      from: state,
      to: run.to,
      state: fmOut.state,
      owner: typeof fmOut.owner === 'string' ? fmOut.owner : null,
      ...(fmOut.handoff_required ? { handoff_required: true } : {}),
      ...(budgetExceeded ? { code: 'budget' } : {}),
      callback,
      ...(typeof extras.verdict_hint === 'string' ? { verdict_hint: extras.verdict_hint } : {}),
    }, null, 2));
  } else {
    const hintSuffix = typeof extras.verdict_hint === 'string' ? ` [${extras.verdict_hint}]` : '';
    console.log(`${id} ${state} -> ${run.to}${hintSuffix}`);
    if (budgetHandoffRequired) console.log('HANDOFF REQUIRED');
  }
}

function parseOlder(raw: string | undefined): number {
  const value = (raw || '7d').trim();
  const match = /^(\d+)([smhd])?$/.exec(value);
  if (!match) fail(`Invalid --older: ${value}`);
  const multipliers: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(match[1]) * (multipliers[match[2] || 'd'] || 86_400_000);
}

function cmdArchive(root: string, options: CliOptions): void {
  const olderMs = parseOlder(options.older);
  const workDir = getWorkDir(root);
  if (!fs.existsSync(workDir)) {
    if (options.json) console.log(JSON.stringify({ ok: true, archived: [] }, null, 2));
    else console.log('archive: 0 task(s)');
    return;
  }
  const now = Date.now();
  const archived: string[] = [];
  for (const ent of fs.readdirSync(workDir, { withFileTypes: true })) {
    if (!ent.isDirectory() || ent.name === '_archive' || ent.name.startsWith('.')) continue;
    const taskPath = path.join(workDir, ent.name, 'task.md');
    if (!fs.existsSync(taskPath)) continue;
    try {
      const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
      if (doc.frontmatter.state !== 'closed') continue;
      const last = readLastLogEntry(path.join(workDir, ent.name, 'log.jsonl'));
      const ts = typeof last?.ts === 'string' ? last.ts : fs.statSync(taskPath).mtime.toISOString();
      const age = now - Date.parse(ts);
      if (!Number.isFinite(age) || age <= olderMs) continue;

      const id = typeof doc.frontmatter.id === 'string' && doc.frontmatter.id ? doc.frontmatter.id : ent.name;
      fs.appendFileSync(
        path.join(workDir, ent.name, 'log.jsonl'),
        JSON.stringify({
          ts: new Date().toISOString(), from: 'closed', to: 'archived',
          by: 'task-cli', command: 'archive',
        }) + '\n',
        'utf8',
      );
      writeTaskFrontmatter(taskPath, { state: 'archived' });
      const month = ts.slice(0, 7);
      const dest = path.join(workDir, '_archive', month, ent.name);
      ensureDir(path.dirname(dest));
      fs.renameSync(path.join(workDir, ent.name), dest);
      appendEvent(root, {
        type: 'task.archive',
        actor: 'task-cli',
        state: 'ok',
        detail: `${id} closed -> archived`,
        source: 'task',
        meta: { id, from: 'closed', to: 'archived', command: 'archive' },
      });
      archived.push(path.relative(root, dest).replace(/\\/g, '/'));
    } catch (err) {
      console.warn(`archive: skipped ${ent.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  writeBoardJson(root, collectBoard(root));
  if (options.json) console.log(JSON.stringify({ ok: true, archived }, null, 2));
  else if (archived.length) for (const p of archived) console.log(`archived ${p}`);
  else console.log('archive: 0 task(s)');
}

function requireTask(root: string, id: string): void {
  if (!fs.existsSync(getTaskPath(root, id))) fail(`Task not found: ${id}`);
}

/** Count numbered steps (`1.`, `2.`, ...) inside a `## <section>` section of task.md body. */
function countNumberedSteps(body: string, section: string): number {
  const lines = body.split(/\r?\n/);
  let capture = false;
  let count = 0;
  for (const line of lines) {
    if (/^##\s/.test(line)) {
      if (capture) break;
      if (line.trim() === `## ${section}`) { capture = true; continue; }
      continue;
    }
    if (capture && /^\d+\.\s/.test(line.trim())) count++;
  }
  return count;
}

// ── WP-2.5: verifier helpers ──────────────────────────────────────────────

function reportHasCommit(run: TransitionRun): boolean {
  const reportPath = path.join(run.dir, 'report.md');
  if (!fs.existsSync(reportPath)) return false;
  try {
    const fm = readFrontmatterFile(reportPath).fm;
    return typeof fm.commit === 'string' && fm.commit.length > 0;
  } catch {
    return false;
  }
}

interface ProofRun { cmd: string; exit: number }

function runProofWithTimeout(commands: string[], cwd: string, timeoutMs = 180_000): ProofRun[] {
  const shell = process.platform === 'win32' ? 'cmd' : 'sh';
  const shellArgs = (cmd: string) => (process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd]);
  return commands.map((cmd) => {
    const res = spawnSync(shell, shellArgs(cmd), { cwd, encoding: 'utf8', stdio: 'pipe', timeout: timeoutMs });
    return { cmd, exit: res.status ?? 1 };
  });
}

function matchesScope(file: string, scope: string[]): boolean {
  if (scope.length === 0) return true;
  return scope.some((g) => globToRegex(g).test(file));
}

// ── WP-2.3: plan vs reality drift + bugfix test-first check ───────────────

const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

interface BugfixCheckResult {
  required: boolean;
  ok: boolean;
  repro_commit: string | null;
  test_files: string[];
  edited_after_repro: string[];
  verdict_hint: string | null;
  reason?: string;
}

interface DriftReport {
  ok: boolean;
  id: string;
  repo: string;
  base: string;
  commit: string;
  plan_found: boolean;
  planned: string[];
  changed: string[];
  unplanned: string[];
  untouched: string[];
  has_drift: boolean;
  bugfix: BugfixCheckResult;
  verdict_hint: string | null;
}

function runGitCmd(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  return {
    ok: res.status === 0,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
  };
}

function resolveTaskGitRepo(root: string, fm: TaskFrontmatter): string {
  if (typeof fm.worktree === 'string' && fm.worktree && fs.existsSync(fm.worktree)) return fm.worktree;
  if (typeof fm.repo === 'string' && fm.repo && fs.existsSync(fm.repo)) return fm.repo;
  return root;
}

function readReportFrontmatter(dir: string): Record<string, unknown> {
  const reportPath = path.join(dir, 'report.md');
  if (!fs.existsSync(reportPath)) return {};
  try {
    return readMarkdownDoc(reportPath).frontmatter;
  } catch {
    return {};
  }
}

function resolveTargetCommit(fm: TaskFrontmatter, reportFm: Record<string, unknown>, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  if (typeof reportFm.commit === 'string' && reportFm.commit.trim() && !reportFm.commit.trim().startsWith('<')) {
    return reportFm.commit.trim();
  }
  return 'HEAD';
}

function resolveReproCommit(fm: TaskFrontmatter, reportFm: Record<string, unknown>): string | null {
  for (const val of [fm.repro_commit, reportFm.repro_commit]) {
    if (typeof val === 'string' && val.trim() && !val.trim().startsWith('<')) return val.trim();
  }
  return null;
}

function checkBugfixTestFirst(
  root: string,
  dir: string,
  fm: TaskFrontmatter,
  explicitCommit?: string,
): BugfixCheckResult {
  const isBugfix = fm.bugfix === true || String(fm.bugfix) === 'true';
  if (!isBugfix) {
    return {
      required: false,
      ok: true,
      repro_commit: null,
      test_files: [],
      edited_after_repro: [],
      verdict_hint: null,
    };
  }

  const reportFm = readReportFrontmatter(dir);
  const repro = resolveReproCommit(fm, reportFm);
  if (!repro) {
    return {
      required: true,
      ok: false,
      repro_commit: null,
      test_files: [],
      edited_after_repro: [],
      verdict_hint: 'reject: missing repro_commit',
      reason: 'bugfix: true requires repro_commit in task.md or report.md',
    };
  }

  const gitRepo = resolveTaskGitRepo(root, fm);
  const verifyRepro = runGitCmd(gitRepo, ['rev-parse', '--verify', `${repro}^{commit}`]);
  if (!verifyRepro.ok) {
    return {
      required: true,
      ok: false,
      repro_commit: repro,
      test_files: [],
      edited_after_repro: [],
      verdict_hint: 'reject: invalid repro_commit',
      reason: `cannot resolve repro_commit ${repro}`,
    };
  }

  const reproTree = runGitCmd(gitRepo, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', repro]);
  if (!reproTree.ok) {
    return {
      required: true,
      ok: false,
      repro_commit: repro,
      test_files: [],
      edited_after_repro: [],
      verdict_hint: 'reject: invalid repro_commit',
      reason: reproTree.stderr || `git diff-tree failed for ${repro}`,
    };
  }

  const testFiles = reproTree.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).filter(isTestFilePath);
  if (testFiles.length === 0) {
    return {
      required: true,
      ok: false,
      repro_commit: repro,
      test_files: [],
      edited_after_repro: [],
      verdict_hint: 'reject: repro_commit has no test files',
      reason: `repro_commit ${repro} did not change any test files`,
    };
  }

  const targetCommit = resolveTargetCommit(fm, reportFm, explicitCommit);
  const diffRes = runGitCmd(gitRepo, ['diff', '--name-only', `${repro}..${targetCommit}`, '--', ...testFiles]);
  if (!diffRes.ok) {
    return {
      required: true,
      ok: false,
      repro_commit: repro,
      test_files: testFiles,
      edited_after_repro: [],
      verdict_hint: 'reject: invalid commit range',
      reason: diffRes.stderr || `git diff ${repro}..${targetCommit} failed`,
    };
  }

  const edited = diffRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (edited.length > 0) {
    return {
      required: true,
      ok: false,
      repro_commit: repro,
      test_files: testFiles,
      edited_after_repro: edited,
      verdict_hint: 'reject: test edited after repro',
      reason: `test file(s) edited after repro_commit: ${edited.join(', ')}`,
    };
  }

  return {
    required: true,
    ok: true,
    repro_commit: repro,
    test_files: testFiles,
    edited_after_repro: [],
    verdict_hint: null,
  };
}

function resolveDriftBase(
  gitRepo: string,
  fm: TaskFrontmatter,
  reportFm: Record<string, unknown>,
  commit: string,
  reproCommit: string | null,
  explicitBase?: string,
): string {
  if (explicitBase && explicitBase.trim()) return explicitBase.trim();
  if (typeof fm.base === 'string' && fm.base.trim()) return fm.base.trim();
  if (typeof reportFm.base === 'string' && reportFm.base.trim()) return reportFm.base.trim();

  const commitSha = runGitCmd(gitRepo, ['rev-parse', '--verify', commit]);
  if (typeof fm.worktree === 'string' && fm.worktree && typeof fm.repo === 'string' && fm.repo) {
    if (path.resolve(fm.worktree) !== path.resolve(fm.repo) && fs.existsSync(fm.repo)) {
      const repoHead = runGitCmd(fm.repo, ['rev-parse', '--verify', 'HEAD']);
      if (repoHead.ok && repoHead.stdout) {
        const mb = runGitCmd(gitRepo, ['merge-base', repoHead.stdout, commit]);
        if (mb.ok && mb.stdout && (!reproCommit || (commitSha.ok && mb.stdout !== commitSha.stdout))) {
          return mb.stdout;
        }
      }
    }
  }

  if (reproCommit) {
    const reproParent = runGitCmd(gitRepo, ['rev-parse', '--verify', `${reproCommit}~1`]);
    if (reproParent.ok && reproParent.stdout) return reproParent.stdout;
    return EMPTY_TREE_SHA;
  }

  const parent = runGitCmd(gitRepo, ['rev-parse', '--verify', `${commit}~1`]);
  if (parent.ok && parent.stdout) return parent.stdout;
  return EMPTY_TREE_SHA;
}

function analyzeTaskDrift(
  root: string,
  idOrPath: string,
  opts: { base?: string; commit?: string } = {},
): DriftReport {
  const taskPath = resolveTaskFile(root, idOrPath);
  const dir = path.dirname(taskPath);
  const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
  const fm = doc.frontmatter;
  const id = typeof fm.id === 'string' && fm.id ? fm.id : normalizeIdInput(idOrPath);
  const gitRepo = resolveTaskGitRepo(root, fm);
  if (!runGitCmd(gitRepo, ['rev-parse', '--git-dir']).ok) {
    fail(`Not a git repository: ${gitRepo}`);
  }

  const planPath = path.join(dir, 'plan.md');
  const planFound = fs.existsSync(planPath);
  const planned = planFound ? extractPlanFiles(fs.readFileSync(planPath, 'utf8')) : [];
  const reportFm = readReportFrontmatter(dir);
  const commit = resolveTargetCommit(fm, reportFm, opts.commit);
  const bugfix = checkBugfixTestFirst(root, dir, fm, opts.commit);
  const base = resolveDriftBase(gitRepo, fm, reportFm, commit, bugfix.repro_commit, opts.base);

  const commitSha = runGitCmd(gitRepo, ['rev-parse', '--verify', commit]);
  const baseSha = base === EMPTY_TREE_SHA ? { ok: true, stdout: EMPTY_TREE_SHA } : runGitCmd(gitRepo, ['rev-parse', '--verify', base]);
  let changed: string[] = [];
  if (!commitSha.ok) {
    fail(`Cannot resolve commit "${commit}" in ${gitRepo}`);
  }
  if (!baseSha.ok) {
    fail(`Cannot resolve base "${base}" in ${gitRepo}`);
  }
  if (baseSha.stdout !== commitSha.stdout) {
    const diffRes = runGitCmd(gitRepo, ['diff', '--name-only', `${base}..${commit}`]);
    if (!diffRes.ok) fail(`git diff failed: ${diffRes.stderr}`);
    changed = diffRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }

  const drift = computeFileDrift(planned, changed);
  const hasDrift = drift.unplanned.length > 0 || drift.untouched.length > 0;
  const verdictHint = bugfix.verdict_hint;

  return {
    ok: !hasDrift && bugfix.ok,
    id,
    repo: gitRepo,
    base,
    commit,
    plan_found: planFound,
    planned: drift.planned,
    changed: drift.changed,
    unplanned: drift.unplanned,
    untouched: drift.untouched,
    has_drift: hasDrift,
    bugfix,
    verdict_hint: verdictHint,
  };
}

function formatDriftText(report: DriftReport): string {
  const lines: string[] = [
    `drift ${report.id} (${report.base}..${report.commit})`,
    `plan_found: ${report.plan_found ? 'yes' : 'no'}  planned: ${report.planned.length}  changed: ${report.changed.length}  unplanned: ${report.unplanned.length}  untouched: ${report.untouched.length}`,
    'unplanned:',
    ...(report.unplanned.length ? report.unplanned.map((f) => `  - ${f}`) : ['  - none']),
    'untouched:',
    ...(report.untouched.length ? report.untouched.map((f) => `  - ${f}`) : ['  - none']),
  ];
  if (report.bugfix.required) {
    lines.push(
      `bugfix: ${report.bugfix.ok ? 'pass' : 'fail'} (repro_commit: ${report.bugfix.repro_commit ?? 'missing'})`,
    );
    if (report.bugfix.edited_after_repro.length) {
      lines.push(`edited_after_repro: ${report.bugfix.edited_after_repro.join(', ')}`);
    }
  }
  if (report.verdict_hint) {
    lines.push(`verdict_hint: ${report.verdict_hint}`);
  }
  return lines.join('\n');
}

function cmdDrift(root: string, idOrPath: string | undefined, options: CliOptions): void {
  if (!idOrPath) fail('task drift requires <id>');
  const report = analyzeTaskDrift(root, idOrPath, {
    ...(options.base ? { base: options.base } : {}),
    ...(options.commit ? { commit: options.commit } : {}),
  });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatDriftText(report));
  }
}

function readFrontmatterFile(filePath: string): { fm: Record<string, unknown>; body: string; raw: string } {
  const raw = fs.readFileSync(filePath, 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let fm: Record<string, unknown> = {};
  let body = raw;
  if (m) {
    try { fm = JSON.parse(JSON.stringify(m[1])); } catch { fm = {}; }
    // naive flat scalar parse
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

function writeFrontmatterFile(filePath: string, fm: Record<string, unknown>, body: string): void {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(fm)) {
    if (v === undefined) continue;
    lines.push(`${k}: ${JSON.stringify(v)}`);
  }
  fs.writeFileSync(filePath, `---\n${lines.join('\n')}\n---\n${body ? '\n' + body : ''}`, 'utf8');
}

/** WP-2.5 close proof re-run in a temp detached worktree at report.commit. */
function closeProofRerun(root: string, dir: string, fm: TaskFrontmatter): { ok: boolean; violations: string[] } {
  const reportPath = path.join(dir, 'report.md');
  if (!fs.existsSync(reportPath)) return { ok: true, violations: [] };
  const report = readMarkdownDoc(reportPath).frontmatter;
  const commit = typeof report.commit === 'string' ? report.commit : '';
  if (!commit) return { ok: true, violations: [] }; // fallback handled by standard guard

  const proof = Array.isArray(fm.proof) ? fm.proof.filter((c): c is string => typeof c === 'string') : [];
  const scope = Array.isArray(fm.scope) ? fm.scope.filter((s): s is string => typeof s === 'string') : [];
  const repoDir = typeof fm.repo === 'string' && fs.existsSync(fm.repo) ? fm.repo : root;
  const fallbackCwd = typeof fm.worktree === 'string' && fs.existsSync(fm.worktree) ? fm.worktree : repoDir;

  let tempWt: string | null = null;
  let proofCwd = fallbackCwd;
  const hasCommit = spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: repoDir, encoding: 'utf8' }).status === 0;
  if (hasCommit) {
    const wtRoot = path.join(root, '.town-worktrees');
    fs.mkdirSync(wtRoot, { recursive: true });
    const candidate = path.join(wtRoot, `_verify-${Date.now()}-${process.pid}`);
    const added = spawnSync('git', ['worktree', 'add', '--detach', candidate, commit], { cwd: repoDir, encoding: 'utf8' });
    if (added.status === 0) {
      tempWt = candidate;
      proofCwd = candidate;
    }
  }

  let results: ProofRun[] = [];
  try {
    results = runProofWithTimeout(proof, proofCwd, 180_000);
  } finally {
    if (tempWt) {
      spawnSync('git', ['worktree', 'remove', '--force', tempWt], { cwd: repoDir, encoding: 'utf8' });
      spawnSync('git', ['worktree', 'prune'], { cwd: repoDir, encoding: 'utf8' });
    }
  }
  const proofRun = results.map((r) => ({ cmd: r.cmd, exit: r.exit }));

  // Compute changed files: git diff --name-only base..commit
  const base = `${commit}~1`;
  const diffRes = spawnSync('git', ['diff', '--name-only', base, commit], { cwd: repoDir, encoding: 'utf8' });
  const changed = diffRes.stdout.split(/\r?\n/).filter(Boolean);
  const violations = changed.filter((f: string) => !matchesScope(f, scope));

  // Write proof_rerun + scope_violations into verify.md front-matter.
  const verifyPath = path.join(dir, 'verify.md');
  if (fs.existsSync(verifyPath)) {
    writeTaskFrontmatter(verifyPath, { proof_rerun: proofRun, scope_violations: violations });
  } else {
    writeFrontmatterFile(verifyPath, { proof_rerun: proofRun, scope_violations: violations }, '');
  }

  const ok = results.every((r) => r.exit === 0) && violations.length === 0;
  return { ok, violations };
}

/** WP-2.5: verifier tier check for risk: high tasks. */
function checkVerifierTier(root: string, dir: string, authorActor: string, verifierActor: string): void {
  const taskPath = path.join(dir, 'task.md');
  if (!fs.existsSync(taskPath)) return;
  const tf = readFrontmatterFile(taskPath);
  const risk = typeof tf.fm.risk === 'string' ? tf.fm.risk : '';
  if (risk !== 'high') return;
  const authorTier = typeof tf.fm.budget === 'string' ? tf.fm.budget : '';
  // author's budget tier from task front-matter budget.tier
  let authorTierVal = 'medium';
  if (typeof tf.fm.budget_tier === 'string') authorTierVal = tf.fm.budget_tier;
  else if (typeof tf.fm.budget === 'object' && tf.fm.budget !== null) {
    const b = tf.fm.budget as Record<string, unknown>;
    if (typeof b.tier === 'string') authorTierVal = b.tier;
  }
  const rank = (t: string) => (t === 'high' ? 3 : t === 'medium' ? 2 : t === 'fast' ? 1 : 0);
  // verifier tier: read verifier's own task? We don't have it; use verifierActor budget if present in verify.md
  const verifyPath = path.join(dir, 'verify.md');
  let verifierTierVal = 'medium';
  if (fs.existsSync(verifyPath)) {
    const vf = readFrontmatterFile(verifyPath);
    const vt = vf.fm.budget_tier ?? vf.fm.tier;
    if (typeof vt === 'string') verifierTierVal = vt;
  }
  if (rank(verifierTierVal) < rank(authorTierVal)) {
    fail(`close refused: verifier tier ${verifierTierVal} < author tier ${authorTierVal} for risk: high task`);
  }
}

/** WP-2.5: print verify-pack bundle (excludes report.md body). */
function verifyPack(root: string, id: string): void {
  const dir = path.join(root, 'work', id);
  const taskPath = path.join(dir, 'task.md');
  const planPath = path.join(dir, 'plan.md');
  const reportPath = path.join(dir, 'report.md');
  const verifyPath = path.join(dir, 'verify.md');
  const out: Record<string, unknown> = { id, task: null, plan: null, report_frontmatter: null, verify: null };
  if (fs.existsSync(taskPath)) out.task = fs.readFileSync(taskPath, 'utf8');
  if (fs.existsSync(planPath)) out.plan = fs.readFileSync(planPath, 'utf8');
  if (fs.existsSync(reportPath)) {
    const rf = readFrontmatterFile(reportPath);
    out.report_frontmatter = rf.fm;
  }
  if (fs.existsSync(verifyPath)) out.verify = fs.readFileSync(verifyPath, 'utf8');
  // diff stat + diff
  const diffStat = spawnSync('git', ['diff', '--stat'], { cwd: root, encoding: 'utf8' });
  const diff = spawnSync('git', ['diff'], { cwd: root, encoding: 'utf8' });
  out.diff_stat = diffStat.stdout;
  out.diff = diff.stdout;
  try {
    out.drift = analyzeTaskDrift(root, id);
  } catch {
    out.drift = null;
  }
  console.log(JSON.stringify(out, null, 2));
}

function tierMaxChars(tier: string | undefined): number {
  switch (tier) {
    case 'fast': return 8000;
    case 'high': return 40000;
    default: return 20000;
  }
}

function glossaryTerms(root: string, body: string): string[] {
  const p = path.join(root, 'town', 'glossary.md');
  if (!fs.existsSync(p)) return [];
  let text: string;
  try { text = fs.readFileSync(p, 'utf8'); } catch { return []; }
  const lowerBody = body.toLowerCase();
  return text.split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*]\s*/, '').replace(/\*\*/g, '').trim())
    .filter((t) => t.length >= 3 && lowerBody.includes(t.toLowerCase()));
}

/** WP-3.4: `stack:` / `domain:` from memory/projects/<p>/README.md front-matter, with generic fallbacks. */
function readProjectProfile(root: string, project: string): { stack: string; domain: string } {
  const profile = { stack: "the target repo's stack", domain: "the target repo's domain" };
  if (!project || /[\\/]|\.\./.test(project)) return profile;
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'memory', 'projects', project, 'README.md'), 'utf8'); } catch { return profile; }
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  for (const line of fmMatch?.[1]?.split(/\r?\n/) ?? []) {
    const m = line.match(/^(stack|domain):\s*["']?(.+?)["']?\s*$/);
    if (m?.[1] && m[2]) profile[m[1] as 'stack' | 'domain'] = m[2];
  }
  return profile;
}

/** WP-3.4: the role card's Identity section with {{PROJECT_STACK}} / {{PROJECT_DOMAIN}} rendered. */
function renderRoleIdentity(root: string, role: string, project: string): string {
  let card = '';
  try { card = fs.readFileSync(path.join(root, 'town', 'roles', `${role}.md`), 'utf8'); } catch { return ''; }
  const identity = card.match(/^## Identity\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim() ?? '';
  const { stack, domain } = readProjectProfile(root, project);
  return identity.replace(/\{\{PROJECT_STACK\}\}/g, stack).replace(/\{\{PROJECT_DOMAIN\}\}/g, domain);
}

/** WP-1.7: write work/<id>/context.md on claim — role identity -> project context -> facts -> glossary. */
function writeTaskContext(root: string, id: string, fm: TaskFrontmatter, body: string): void {
  const project = typeof fm.project === 'string' ? fm.project : '';
  const maxChars = tierMaxChars((fm.budget as unknown as Record<string, unknown> | undefined)?.tier as string | undefined);
  const dir = getTaskDir(root, id);

  let contextMd = '';
  let unverified = false;
  try {
    const res = spawnSync(process.execPath, [
      path.join(root, 'scripts', 'cli', 'project-context.ts'),
      '--project', project,
      '--strict-freshness',
      '--max-chars', String(maxChars),
      '--dedupe-task', id,
      '--json',
    ], { cwd: root, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NO_COLOR: '1' } });
    if (res.status === 2) unverified = true;
    let parsed: { markdown?: string } = {};
    try { parsed = res.stdout ? JSON.parse(res.stdout) : {}; } catch {}
    contextMd = typeof parsed.markdown === 'string' ? parsed.markdown : '';
  } catch {
    contextMd = `# Project Context: ${project}\n\n> Project context unavailable.\n`;
    unverified = true;
  }

  const facts = readFacts(root, id);
  const factsMd = facts.length
    ? facts.map((f) => `- ${f.id} ${f.kind} ${f.conf} ${f.at}  ${f.claim}`).join('\n')
    : '_No facts._';

  const terms = glossaryTerms(root, body);
  const glossaryMd = terms.length
    ? terms.map((t) => `- ${t}`).join('\n')
    : '_No glossary terms matched._';

  const unverifiedBanner = unverified
    ? '\n## Unverified\n> Some project context files failed strict freshness; treat as unverified.\n'
    : '';

  const handoffPath = path.join(dir, 'handoff.md');
  const handoffSection = fs.existsSync(handoffPath)
    ? ['## Handoff', '', fs.readFileSync(handoffPath, 'utf8').trim(), '']
    : [];

  const identity = renderRoleIdentity(root, String(fm.role ?? ''), project);
  const content = [
    '# Task Context',
    '',
    ...(identity ? [`Role (${fm.role}): ${identity}`, ''] : []),
    ...handoffSection,
    '## Project Context',
    '',
    contextMd,
    '',
    '## Facts',
    '',
    factsMd,
    '',
    '## Glossary',
    '',
    glossaryMd,
    unverifiedBanner,
  ].join('\n');

  fs.writeFileSync(path.join(dir, 'context.md'), content, 'utf8');
}

// ── WP-2.1: intent/spec/plan artifacts and accept stamps ────────────────────

const ARTIFACT_KINDS: Record<'intent' | 'spec' | 'plan', { file: string; title: string }> = {
  intent: { file: 'intent.md', title: 'Intent' },
  spec: { file: 'spec.md', title: 'Spec' },
  plan: { file: 'plan.md', title: 'Plan' },
};

function readTemplate(root: string, kind: 'intent' | 'spec' | 'plan'): string {
  const templateRoot = path.resolve(getRootDir(import.meta.url), 'town', 'templates');
  const p = path.join(templateRoot, `${kind}.md`);
  if (!fs.existsSync(p)) fail(`Template not found: ${p}`);
  return fs.readFileSync(p, 'utf8');
}

function cmdArtifactNew(kind: 'intent' | 'spec' | 'plan', root: string, positionals: string[], options: CliOptions): void {
  const { file } = ARTIFACT_KINDS[kind];
  if (positionals[0] !== 'new') fail(`task ${kind} new requires <id>`);
  const id = positionals[1];
  if (!id) fail(`task ${kind} new requires <id>`);
  const dir = getTaskDir(root, id);
  const artifactPath = path.join(dir, file);
  ensureDir(dir);
  if (fs.existsSync(artifactPath)) fail(`${file} already exists: ${artifactPath}`);

  let template = readTemplate(root, kind);
  const project = options.project ?? '';
  if (kind === 'intent') {
    if (!project) fail(`task intent new requires --project <p>`);
    template = template
      .replace(/<intent-id>/g, id)
      .replace(/<project>/g, project)
      .replace(/<owner>/g, options.pane ?? 'local');
  } else {
    template = template
      .replace(/<spec-id>/g, id)
      .replace(/<plan-id>/g, id)
      .replace(/<intent-id>/g, id)
      .replace(/<project>/g, project);
  }
  fs.writeFileSync(artifactPath, template, 'utf8');

  appendEvent(root, {
    type: `task.${kind}.new`,
    actor: 'task-cli',
    state: 'ok',
    detail: `Created ${id}/${file}`,
    source: 'task',
    meta: { id, kind: file, path: path.relative(root, artifactPath) },
  });
  console.log(`${id} ${file}`);
}

function cmdAccept(root: string, positionals: string[], options: CliOptions): void {
  const id = positionals[0];
  const kindArg = positionals[1];
  if (!id || !kindArg) fail('task accept <id> <intent|spec|plan> --by <user|master-pane> [--confirm-user]');
  const kind = kindArg.toLowerCase() as 'intent' | 'spec' | 'plan';
  if (!Object.keys(ARTIFACT_KINDS).includes(kind)) fail(`Invalid accept target: ${kindArg} (use intent|spec|plan)`);
  const by = options.by;
  if (!by) fail('task accept requires --by <user|master-pane>');
  if (by === 'user' && !options.confirmUser) fail('task accept --by user requires --confirm-user');

  const dir = getTaskDir(root, id);
  const artifactPath = path.join(dir, ARTIFACT_KINDS[kind].file);
  if (!fs.existsSync(artifactPath)) fail(`${artifactPath} not found`);

  const raw = fs.readFileSync(artifactPath, 'utf8');
  const missingHeadings = requiredHeadings(kind).filter((h) => !raw.includes(h));
  if (missingHeadings.length) fail(`${artifactPath} missing required heading(s): ${missingHeadings.join(', ')}`);

  if (raw.includes('## Accepted')) fail(`${artifactPath} already accepted; second accept refused`);

  const stamp = `\n## Accepted\n${by} on ${new Date().toISOString()}\n`;
  fs.writeFileSync(artifactPath, raw.endsWith('\n') ? raw + stamp : raw + '\n' + stamp, 'utf8');

  appendEvent(root, {
    type: 'task.accept',
    actor: by,
    state: 'ok',
    detail: `${id} ${kind} accepted by ${by}`,
    source: 'task',
    meta: { id, kind, by },
  });
  console.log(`${id} ${kind} accepted by ${by}`);
}

function requiredHeadings(kind: string): string[] {
  switch (kind) {
    case 'intent': return ['## Problem', '## Outcome', '## Why now', '## Non-goals', '## Success signals'];
    case 'spec': return ['## Summary', '## Users / Actors', '## Requirements', '## Non-functional', '## Acceptance', '## Open questions'];
    case 'plan': return ['## Approach', '## Steps', '## Files / Scope', '## Risks', '## Proof', '## Rollback'];
    default: return [];
  }
}

function cmdFact(root: string, positionals: string[], options: CliOptions): void {
  const sub = positionals[0];
  if (!sub) fail('fact requires <add|ls|refute>');
  const pane = options.pane;

  if (sub === 'add') {
    const id = positionals[1];
    if (!id) fail('fact add <id> --kind <k> --claim <c> --evidence <e>');
    requireTask(root, id);
    const kind = options.kind;
    const claim = options.claim;
    const evidence = options.evidence;
    if (!kind || !claim || evidence === undefined) fail('fact add requires --kind, --claim and --evidence');
    const identity = buildFactIdentity(root, id, pane);
    const entry = appendFact(root, id, {
      by: identity.raw, kind: kind as any, claim, evidence,
      conf: (options.conf as any) ?? 'low',
    });
    if (options.json) console.log(JSON.stringify({ ok: true, id, fact: entry }, null, 2));
    else console.log(`fact ${entry.id} added to ${id}`);
    return;
  }

  if (sub === 'ls') {
    const id = positionals[1];
    if (!id) fail('fact ls <id>');
    const facts = readFacts(root, id);
    const filtered = options.kind ? facts.filter((f) => f.kind === options.kind) : facts;
    if (options.json) {
      console.log(JSON.stringify({ ok: true, id, count: filtered.length, facts: filtered }, null, 2));
    } else {
      for (const f of filtered) console.log(`${f.id} ${f.kind} ${f.conf} ${f.at}  ${f.claim}`);
      if (!filtered.length) console.log(`(no facts for ${id})`);
    }
    return;
  }

  if (sub === 'refute') {
    const id = positionals[1];
    const fid = positionals[2];
    if (!id || !fid) fail('fact refute <id> <fid> --claim <c> --evidence <e>');
    requireTask(root, id);
    const claim = options.claim;
    const evidence = options.evidence;
    if (!claim || evidence === undefined) fail('fact refute requires --claim and --evidence');
    const identity = buildFactIdentity(root, id, pane);
    const entry = appendFact(root, id, {
      by: identity.raw, kind: 'refutes', claim, evidence,
      conf: (options.conf as any) ?? 'low', ref: fid,
    });
    if (options.json) console.log(JSON.stringify({ ok: true, id, fact: entry }, null, 2));
    else console.log(`fact ${entry.id} refutes ${fid} on ${id}`);
    return;
  }

  fail(`Unknown fact subcommand: ${sub}`);
}

/** WP-2.7: validate work/<id>/handoff.md, reopen for next claim, and deliver HANDOFF callback. */
function cmdHandoff(root: string, idOrPath: string | undefined, options: CliOptions, argv: string[]): void {
  if (!idOrPath) fail('task handoff requires <id>');
  const taskPath = resolveTaskFile(root, idOrPath);
  const dir = path.dirname(taskPath);
  const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
  const fm = doc.frontmatter;
  const id = typeof fm.id === 'string' && fm.id ? fm.id : normalizeIdInput(idOrPath);

  const handoffPath = path.join(dir, 'handoff.md');
  if (!fs.existsSync(handoffPath)) fail(`handoff requires handoff.md: ${handoffPath}`);
  const issues = lintHandoffFile(handoffPath);
  if (issues.length) fail(`handoff.md validation failed:\n${formatIssues(issues)}`);

  const identity = resolveIdentity(argv, root, id, fm, true);
  const state = (typeof fm.state === 'string' ? fm.state : 'draft') as TaskState;
  const nextState: TaskState = state === 'claimed' || state === 'in_progress' || state === 'blocked' ? 'ready' : state;
  if (nextState !== state || fm.handoff_required) {
    writeTaskFrontmatter(taskPath, {
      ...(nextState !== state ? { state: nextState } : {}),
      ...(fm.handoff_required ? { handoff_required: undefined } : {}),
    });
  }

  const pointer = `work/${id}/handoff.md`;
  fs.appendFileSync(
    getTaskLogPath(root, id),
    JSON.stringify({
      ts: new Date().toISOString(),
      from: state,
      to: nextState,
      by: identity.raw,
      command: 'handoff',
      path: pointer,
    }) + '\n',
    'utf8',
  );
  writeBoardJson(root, collectBoard(root));
  appendEvent(root, {
    type: 'task.handoff',
    actor: identity.raw,
    state: 'ok',
    detail: `${id} handoff ${pointer}`,
    source: 'task',
    meta: { id, from: state, to: nextState, path: pointer },
  });

  const message = buildCallbackMessage('HANDOFF', id, [pointer]);
  const master = options.master || process.env.HC_MASTER_PANE
    || (typeof fm.master_pane === 'string' ? fm.master_pane : 'master');
  const callback = deliverCallback({
    root, id, message,
    bin: process.env.TOWN_HC_BIN || 'hc',
    master,
  });
  if (callback.warning) console.warn(`task: ${callback.warning}`);

  if (options.json) {
    console.log(JSON.stringify({ ok: true, id, command: 'handoff', from: state, to: nextState, path: pointer, callback }, null, 2));
  } else {
    console.log(`${id} handoff ${pointer}`);
  }
}

function cmdSuggest(root: string, idOrPath: string | undefined, options: CliOptions): void {
  if (!idOrPath) fail('task suggest requires <id>');
  const registryPath = path.join(root, 'town', 'agents.json');
  if (!fs.existsSync(registryPath)) fail(`task suggest: ${registryPath} not found (capability registry missing)`);
  const agents = (JSON.parse(fs.readFileSync(registryPath, 'utf8')).agents ?? {}) as Record<string, RegistryAgent>;
  const taskPath = resolveTaskFile(root, idOrPath);
  const fm = readMarkdownDoc<TaskFrontmatter>(taskPath).frontmatter;
  const owner = typeof fm.owner === 'string' ? fm.owner.split('@')[0]! : '';
  const rejects = countRejects(path.dirname(taskPath));
  let minPassRate: number | undefined;
  try { minPassRate = loadConfig().routing?.minPassRate; } catch { /* default threshold */ }
  const s = suggestHarness(agents, {
    role: String(fm.role), kind: String(fm.kind), rejects, minPassRate,
    currentTier: agents[owner]?.tier ?? fm.budget?.tier,
  });
  if (!s) fail(`task suggest: no harness in town/agents.json has role ${fm.role}`);
  if (options.json) console.log(JSON.stringify({ id: fm.id, rejects, ...s }, null, 2));
  else console.log(`${fm.id} -> ${s.harness} (${s.tier}) ${s.reason}`);
}

function main(): void {
  const root = process.env.TOWN_ROOT ? path.resolve(process.env.TOWN_ROOT) : getRootDir(import.meta.url);
  const argv = process.argv.slice(2);
  const command = argv[0];
  const options = parseOptions(argv);
  const positionals = collectPositionals(argv, options);
  const positional = positionals[0];

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printHelp();
    return;
  }

  if (command === 'new') {
    cmdNew(root, options);
    return;
  }
  if (command === 'lint') {
    cmdLint(root, positional, options);
    return;
  }
  if (command === 'board') {
    cmdBoard(root, options);
    return;
  }
  if (command === 'archive') {
    cmdArchive(root, options);
    return;
  }
  if (command === 'fact') {
    cmdFact(root, positionals, options);
    return;
  }
  if (command === 'intent' || command === 'spec' || command === 'plan') {
    cmdArtifactNew(command as 'intent' | 'spec' | 'plan', root, positionals, options);
    return;
  }
  if (command === 'accept') {
    cmdAccept(root, positionals, options);
    return;
  }
  if (command === 'verify-pack') {
    const vId = positionals[0];
    if (!vId) fail('verify-pack requires <id>');
    verifyPack(root, vId);
    return;
  }
  if (command === 'drift') {
    cmdDrift(root, positional, options);
    return;
  }
  if (command === 'handoff') {
    cmdHandoff(root, positional, options, argv);
    return;
  }
  if (command === 'suggest') {
    cmdSuggest(root, positional, options);
    return;
  }
  if (TRANSITION_NAMES.has(command as TransitionName)) {
    cmdTransition(root, command as TransitionName, positional, positionals, options, argv);
    return;
  }
  fail(`Unknown command: ${command}`);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = fileURLToPath(import.meta.url);
if (entry === self) {
  try {
    main();
  } catch (err) {
    console.error(`task: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
