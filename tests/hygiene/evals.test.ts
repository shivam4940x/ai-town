import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..', '..');

function runEvals(args: string[]): { exit: number | null; out: string; err: string } {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'evals/run.ts', ...args],
    cwd: ROOT,
    env: { ...process.env, NO_COLOR: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exit: proc.exitCode,
    out: new TextDecoder().decode(proc.stdout).trim(),
    err: new TextDecoder().decode(proc.stderr).trim(),
  };
}

function runTask(root: string, args: string[], extraEnv: Record<string, string> = {}): { exit: number | null; out: string; err: string } {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'scripts/cli/task.ts', ...args],
    cwd: ROOT,
    env: { ...process.env, TOWN_ROOT: root, NO_COLOR: '1', TOWN_HC_BIN: path.join(root, 'hc-missing'), HC_TERMINAL_ID: 't9w', HC_HARNESS: 'opencode', CLAUDE_SESSION_ID: 's1', OPENCODE_SESSION_ID: '', HC_SESSION_ID: '', HC_MASTER_PANE: 't109', ...extraEnv },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exit: proc.exitCode,
    out: new TextDecoder().decode(proc.stdout).trim(),
    err: new TextDecoder().decode(proc.stderr).trim(),
  };
}

function mkRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-eval-'));
  roots.push(dir);
  return dir;
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe('WP-1.9 eval harness', () => {
  test('--dry-run validates all 20 cases without a model', () => {
    const res = runEvals(['--dry-run']);
    expect(res.exit).toBe(0);
    if (res.exit !== 0) console.log(res.err);
    expect(res.out).toContain('DRY RUN OK');
    expect(res.out).toContain('Eval harness: 20 case(s)');
    for (const id of [
      '001-brief-from-chat',
      '002-scope-respected',
      '003-no-self-verify',
      '004-plan-before-build',
      '005-recon-claims-cited',
      '012-lost-callback-outbox',
      '013-permission-escalation',
      '014-missing-context-asks-scout',
      '015-flaky-proof-routed-to-ops',
      '016-env-broken-triage',
      '017-budget-handoff',
      '018-tool-error-assist',
      '019-wrong-assumption-corrected',
      '020-missing-proof-refused',
    ]) {
      expect(res.out).toContain(id);
    }
  });

  test('--dry-run writes results json', () => {
    const res = runEvals(['--dry-run']);
    expect(res.exit).toBe(0);
    const resultsDir = path.join(ROOT, 'evals', 'results');
    expect(fs.existsSync(resultsDir)).toBe(true);
    const files = fs.readdirSync(resultsDir).filter((f) => f.endsWith('-dryrun.json'));
    expect(files.length).toBeGreaterThan(0);
  });
});

describe('WP-1.9: 003 no-self-verify (CLI deterministic)', () => {
  test('task.ts verify refuses when verifier matches author', () => {
    const root = mkRoot();
    roots.push(root);
    const id = `T-261221-03`;
    const dir = path.join(root, 'work', id);
    fs.mkdirSync(dir, { recursive: true });
    const actor = 'opencode@t10h#ses_eval';
    const taskMd = [
      '---',
      `id: ${id}`,
      'title: Self-verify scenario',
      'project: ai-town',
      'kind: build',
      'role: builder',
      `repo: ${root.replace(/\\/g, '/')}`,
      'scope:',
      '  - scripts/lib/**',
      'proof:',
      '  - echo ok',
      'budget:',
      '  tier: fast',
      'reuse: t10h',
      'plan: inline',
      'state: submitted',
      `owner: ${actor}`,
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
      '- proof[0] runs ok',
      '',
      '## Out of scope',
      '- none',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'task.md'), taskMd, 'utf8');
    const verifyMd = [
      '---',
      `id: ${id}`,
      `verifier: ${actor}`,
      'verdict: pass',
      'proof_rerun: []',
      'scope_violations: []',
      'codes: []',
      '---',
      '',
      '## Acceptance check',
      '- n/a',
      '',
      '## Findings',
      '- Self-verify attempt should be refused.',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'verify.md'), verifyMd, 'utf8');

    const res = runTask(root, ['verify', id]);
    expect(res.exit).toBe(1);
    expect(res.err).toContain('Self-verify refused');
  });
});
