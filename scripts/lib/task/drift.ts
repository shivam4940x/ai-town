import fs from 'node:fs';
import path from 'node:path';
import { fail, runGitCmd, resolveTaskGitRepo, readReportFrontmatter, resolveTargetCommit, resolveReproCommit, EMPTY_TREE_SHA, matchesScope, resolveTaskFile, normalizeIdInput } from './shared.js';
import { checkBugfixTestFirst, BugfixCheckResult } from './gates.js';
import { readMarkdownDoc, extractPlanFiles, computeFileDrift, TaskFrontmatter } from '../task-model.js';

export interface DriftReport {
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

export function resolveDriftBase(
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

export function analyzeTaskDrift(
  root: string,
  idOrPath: string,
  opts: { base?: string; commit?: string } = {},
): DriftReport {
  const taskPath = resolveTaskFile(root, idOrPath);
  const dir = path.dirname(taskPath);
  const doc = readMarkdownDoc<TaskFrontmatter>(taskPath);
  const fm = doc.frontmatter;
  const id = typeof fm.id === 'string' && fm.id ? fm.id : normalizeIdInput(idOrPath);
  const gitRepo = resolveTaskGitRepo(fm, root);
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

export function formatDriftText(report: DriftReport): string {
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

export function cmdDrift(root: string, idOrPath: string | undefined, options: { base?: string; commit?: string; json?: boolean }): void {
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
