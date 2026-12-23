import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fail, runGitCmd, resolveTaskGitRepo, readReportFrontmatter, resolveTargetCommit, resolveReproCommit, readFrontmatterFile, writeFrontmatterFile, matchesScope } from './shared.js';
import { readMarkdownDoc, isTestFilePath, TaskFrontmatter, writeTaskFrontmatter } from '../task-model.js';

export interface ProofRun { cmd: string; exit: number }

export interface BugfixCheckResult {
  required: boolean;
  ok: boolean;
  repro_commit: string | null;
  test_files: string[];
  edited_after_repro: string[];
  verdict_hint: string | null;
  reason?: string;
}

export function reportHasCommit(run: { dir: string }): boolean {
  const reportPath = path.join(run.dir, 'report.md');
  if (!fs.existsSync(reportPath)) return false;
  try {
    const fm = readFrontmatterFile(reportPath).fm;
    return typeof fm.commit === 'string' && fm.commit.length > 0;
  } catch {
    return false;
  }
}

export function runProofWithTimeout(commands: string[], cwd: string, timeoutMs = 180_000): ProofRun[] {
  const shell = process.platform === 'win32' ? 'cmd' : 'sh';
  const shellArgs = (cmd: string) => (process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd]);
  return commands.map((cmd) => {
    const res = spawnSync(shell, shellArgs(cmd), { cwd, encoding: 'utf8', stdio: 'pipe', timeout: timeoutMs });
    return { cmd, exit: res.status ?? 1 };
  });
}

/** WP-2.3: plan vs reality drift + bugfix test-first check. */
export function checkBugfixTestFirst(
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

  const gitRepo = resolveTaskGitRepo(fm, root);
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

/** WP-2.5: verifier tier check for risk: high tasks. */
export function checkVerifierTier(root: string, dir: string, authorActor: string, verifierActor: string): void {
  const taskPath = path.join(dir, 'task.md');
  if (!fs.existsSync(taskPath)) return;
  const tf = readFrontmatterFile(taskPath);
  const risk = typeof tf.fm.risk === 'string' ? tf.fm.risk : '';
  if (risk !== 'high') return;
  const authorTier = typeof tf.fm.budget === 'string' ? tf.fm.budget : '';
  let authorTierVal = 'medium';
  if (typeof tf.fm.budget_tier === 'string') authorTierVal = tf.fm.budget_tier;
  else if (typeof tf.fm.budget === 'object' && tf.fm.budget !== null) {
    const b = tf.fm.budget as Record<string, unknown>;
    if (typeof b.tier === 'string') authorTierVal = b.tier;
  }
  const rank = (t: string) => (t === 'high' ? 3 : t === 'medium' ? 2 : t === 'fast' ? 1 : 0);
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

/** WP-2.5 close proof re-run in a temp detached worktree at report.commit. */
export function closeProofRerun(root: string, dir: string, fm: TaskFrontmatter): { ok: boolean; violations: string[] } {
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

  const base = `${commit}~1`;
  const diffRes = spawnSync('git', ['diff', '--name-only', base, commit], { cwd: repoDir, encoding: 'utf8' });
  const changed = diffRes.stdout.split(/\r?\n/).filter(Boolean);
  const violations = changed.filter((f: string) => !matchesScope(f, scope));

  const verifyPath = path.join(dir, 'verify.md');
  if (fs.existsSync(verifyPath)) {
    writeTaskFrontmatter(verifyPath, { proof_rerun: proofRun, scope_violations: violations });
  } else {
    writeFrontmatterFile(verifyPath, { proof_rerun: proofRun, scope_violations: violations }, '');
  }

  const ok = results.every((r) => r.exit === 0) && violations.length === 0;
  return { ok, violations };
}
