import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { boxedTable, resolveTheme, type ColorMode } from '../../lib/ascii-ui.js';
import { appendEvent } from '../../lib/event-log.js';
import { withLock } from '../../lib/state-store.js';
import { createWorktree } from '../../cli/worktree.js';
import { usage as harnessUsage } from '../../adapters/usage.js';
import {
  CliOptions,
  BoardRow,
  TransitionRun,
  fail,
  getFlag,
  countRejects,
  ensureDir,
  resolveTaskFile,
  normalizeIdInput,
} from './shared.js';
import {
  readMarkdownDoc,
  lintTaskFile,
  findTransition,
  TaskState,
  TaskFrontmatter,
  LintIssue,
  ParsedMarkdownDoc,
  TaskTransition,
  buildCallbackMessage,
  deliverCallback,
  evaluateBudget,
  FAILURE_CODES,
  isFailureCode,
  writeTaskFrontmatter,
  normalizeTaskIdDate,
  getWorkDir,
  getTaskDir,
  getTaskPath,
  getTaskLogPath,
  parseFindingIndices,
  lintReportFile,
} from '../task-model.js';
import { checkBugfixTestFirst, closeProofRerun, checkVerifierTier, runProofWithTimeout, reportHasCommit } from './gates.js';
import { writeTaskContext } from './verify.js';

const TRANSITION_NAMES = new Set<TaskTransition['name']>([
  'ready', 'claim', 'heartbeat', 'block', 'await-user', 'resume', 'submit',
  'verify', 'close', 'reject', 'archive',
]);

export function parseOptions(argv: string[]): CliOptions {
  return {
    json: argv.includes('--json'),
    table: argv.includes('--table'),
    color: argv.includes('--plain') || argv.includes('--no-color')
      ? 'never'
      : argv.includes('--color')
        ? 'always'
        : 'auto',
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
  '--title', '--project', '--kind', '--role', '--repo', '--parent', '--pane', '--code', '--master',
  '--older', '--claim', '--evidence', '--conf', '--confirm-user', '--force', '--by',
  '--base', '--commit',
  '--turns', '--tokens', '--cost', '--auto-usage',
]);

export function collectPositionals(argv: string[], options: CliOptions): string[] {
  const values = new Set(
    [options.title, options.project, options.kind, options.role, options.repo,
      options.parent, options.pane, options.code, options.master, options.older,
      options.claim, options.evidence, options.conf, options.by, options.base, options.commit,
      options.turns, options.tokens, options.cost]
      .filter((v): v is string => typeof v === 'string'),
  );
  return argv.slice(1).filter((a) => !FLAG_NAMES.has(a) && !values.has(a));
}

export function printHelp(): void {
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
  drift <id> [--base ] [--commit ] [--json]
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

function listExistingTaskIds(root: string): Set<string> {
  const ids = new Set<string>();
  const addMatches = (name: string) => {
    const base = name.replace(/\.md$/i, '');
    ids.add(base);
    const re = /T-\d{6}-\d{2}(?:\.\d+)?/g;
    for (const m of base.matchAll(re)) ids.add(m[0]);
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
- <exclusion>
`;
}

export function cmdNew(root: string, options: CliOptions): void {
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

export function formatIssues(issues: LintIssue[]): string {
  return issues.map((i) => `- ${i.path}: ${i.message}`).join('\n');
}

export function cmdLint(root: string, target: string | undefined, options: CliOptions): void {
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

export function collectBoard(root: string): BoardRow[] {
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

export function writeBoardJson(root: string, rows: BoardRow[]): string {
  const outPath = path.join(getWorkDir(root), 'board.json');
  ensureDir(path.dirname(outPath));
  fs.writeFileSync(outPath, JSON.stringify(rows, null, 2) + '\n', 'utf8');
  return outPath;
}

export function renderBoardTable(rows: BoardRow[], options: CliOptions): string {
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

export function cmdBoard(root: string, options: CliOptions): void {
  const rows = collectBoard(root);
  const outPath = writeBoardJson(root, rows);
  if (options.json) {
    console.log(JSON.stringify({ ok: true, path: path.relative(root, outPath).replace(/\\/g, '/'), count: rows.length, rows }, null, 2));
    return;
  }
  console.log(renderBoardTable(rows, options));
  console.log(`board: ${path.relative(root, outPath).replace(/\\/g, '/')}`);
}

export function parseOlder(raw: string | undefined): number {
  const value = (raw || '7d').trim();
  const match = /^(\d+)([smhd])?$/.exec(value);
  if (!match) fail(`Invalid --older: ${value}`);
  const multipliers: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(match[1]) * (multipliers[match[2] || 'd'] || 86_400_000);
}

export function cmdArchive(root: string, options: CliOptions): void {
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

export function resolveIdentity(
  argv: string[],
  root: string,
  id: string,
  fm: TaskFrontmatter,
  reuseStored: boolean,
): { harness: string; pane: string; session: string; raw: string } {
  const pane = getFlag(argv, '--pane') || process.env.HC_TERMINAL_ID
    || (typeof fm.reuse === 'string' ? fm.reuse : 'local');
  const harness = process.env.HC_HARNESS || process.env.TOWN_HARNESS || 'opencode';
  let session = process.env.CLAUDE_SESSION_ID || process.env.OPENCODE_SESSION_ID || process.env.HC_SESSION_ID;
  if (!session && reuseStored) {
    const file = path.join(getTaskDir(root, id), '.session');
    if (fs.existsSync(file)) session = fs.readFileSync(file, 'utf8').trim();
  }
  if (!session) {
    session = `${process.pid}-${Date.now().toString(36)}`;
    if (reuseStored) fs.writeFileSync(path.join(getTaskDir(root, id), '.session'), session, 'utf8');
  }
  return { harness, pane, session, raw: `${harness}@${pane}#${session}` };
}

export function runGuards(run: TransitionRun): void {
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

export function callbackMessage(run: TransitionRun): string | null {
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
      return buildCallbackMessage('REWORK', id, ['verify.md#findings', parseFindingIndicesFromVerify(run.dir)]);
    default:
      return null;
  }
}

export function parseMetricNumber(raw: string | undefined, flag: string, integer: boolean): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) {
    fail(`Invalid ${flag}: ${raw}`);
  }
  return n;
}

export function cmdTransition(
  root: string,
  name: TaskTransition['name'],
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

export function countNumberedSteps(body: string, section: string): number {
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

const ARTIFACT_KINDS: Record<'intent' | 'spec' | 'plan', { file: string; title: string }> = {
  intent: { file: 'intent.md', title: 'Intent' },
  spec: { file: 'spec.md', title: 'Spec' },
  plan: { file: 'plan.md', title: 'Plan' },
};

function readTemplate(_root: string, kind: 'intent' | 'spec' | 'plan'): string {
  const templateRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'town', 'templates');
  const p = path.join(templateRoot, `${kind}.md`);
  if (!fs.existsSync(p)) fail(`Template not found: ${p}`);
  return fs.readFileSync(p, 'utf8');
}

export function cmdArtifactNew(kind: 'intent' | 'spec' | 'plan', root: string, positionals: string[], options: CliOptions): void {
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

export function cmdAccept(root: string, positionals: string[], options: CliOptions): void {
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

export function cmdHandoff(root: string, idOrPath: string | undefined, options: CliOptions, argv: string[]): void {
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

function sameActor(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/#.*$/, '').replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
  return norm(a) === norm(b);
}

function parseFindingIndicesFromVerify(dir: string): string {
  const verifyPath = path.join(dir, 'verify.md');
  if (!fs.existsSync(verifyPath)) return '1';
  return parseFindingIndices(fs.readFileSync(verifyPath, 'utf8'));
}

function lintHandoffFile(filePath: string): LintIssue[] {
  const issues: LintIssue[] = [];
  if (!fs.existsSync(filePath)) return issues;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const heading of ['## State', '## Next step', '## Open questions', '## Files touched', '## Facts added']) {
      if (!raw.includes(heading)) issues.push({ path: filePath, message: `missing heading ${heading}` });
    }
  } catch {
    issues.push({ path: filePath, message: 'unreadable handoff.md' });
  }
  return issues;
}
