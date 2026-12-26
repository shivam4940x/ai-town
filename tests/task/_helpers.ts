import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach } from 'bun:test';

export const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

export function mkRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'town-task-'));
}

export function runTask(root: string, args: string[], extraEnv: Record<string, string> = {}) {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'scripts/cli/task.ts', ...args],
    cwd: path.resolve(import.meta.dir, '..', '..'),
    env: {
      ...process.env,
      TOWN_ROOT: root,
      NO_COLOR: '1',
      TOWN_HC_BIN: path.join(root, 'hc-missing'),
      HC_TERMINAL_ID: 't9w',
      HC_HARNESS: 'opencode',
      CLAUDE_SESSION_ID: 's1',
      OPENCODE_SESSION_ID: '',
      HC_SESSION_ID: '',
      HC_MASTER_PANE: 't109',
      ...extraEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exit: proc.exitCode,
    out: new TextDecoder().decode(proc.stdout).trim(),
    err: new TextDecoder().decode(proc.stderr).trim(),
  };
}

export function todayIdDate(d = new Date()): string {
  const yy = String(d.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

export interface MakeOpts {
  project?: string;
  role?: string;
  kind?: string;
  state?: string;
  owner?: string;
  proof?: string[];
  scope?: string[];
  repo?: string;
  title?: string;
  logTs?: string;
  goal?: string;
  plan?: string;
}

export function makeTask(root: string, id: string, opts: MakeOpts = {}): string {
  const dir = path.join(root, 'work', id);
  fs.mkdirSync(dir, { recursive: true });
  const scope = opts.scope ?? ['scripts/**'];
  const proof = opts.proof ?? ['echo ok'];
  const content = [
    '---',
    `id: ${id}`,
    `title: ${opts.title ?? 'Transition test'}`,
    `project: ${opts.project ?? 'ai-town'}`,
    `kind: ${opts.kind ?? 'docs'}`,
    `role: ${opts.role ?? 'builder'}`,
    `repo: ${(opts.repo ?? root).replace(/\\/g, '/')}`,
    'scope:',
    ...(scope.length ? scope.map((s) => `  - ${s}`) : ['  []']),
    'proof:',
    ...(proof.length ? proof.map((c) => `  - ${JSON.stringify(c)}`) : ['  []']),
    'budget:',
    '  tier: fast',
    'reuse: t9w',
    `plan: ${opts.plan ?? 'inline'}`,
    `state: ${opts.state ?? 'draft'}`,
    ...(opts.owner ? [`owner: ${opts.owner}`] : []),
    '---',
    '',
    '## Goal',
    opts.goal ?? 'test',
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
  fs.writeFileSync(path.join(dir, 'task.md'), content, 'utf8');
  if (opts.logTs) {
    fs.writeFileSync(
      path.join(dir, 'log.jsonl'),
      JSON.stringify({ ts: opts.logTs, from: null, to: opts.state ?? 'draft', by: 'test' }) + '\n',
      'utf8',
    );
  }
  return dir;
}

export function stateOf(root: string, id: string): string {
  const raw = fs.readFileSync(path.join(root, 'work', id, 'task.md'), 'utf8');
  return /^state:\s*(\S+)/m.exec(raw)?.[1] ?? '';
}

export function fieldOf(root: string, id: string, key: string): string {
  const raw = fs.readFileSync(path.join(root, 'work', id, 'task.md'), 'utf8');
  return new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(raw)?.[1]?.trim() ?? '';
}

export function logOf(root: string, id: string): Array<Record<string, unknown>> {
  return fs.readFileSync(path.join(root, 'work', id, 'log.jsonl'), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

export function outboxOf(root: string, id: string): string {
  const p = path.join(root, 'work', id, 'outbox.txt');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

export function makeReport(dir: string, id: string, outcome = 'done'): void {
  fs.writeFileSync(path.join(dir, 'report.md'), `---
id: ${id}
author: opencode@t9w#s1
outcome: ${outcome}
codes: []
changed: []
proof_run: []
---

## Summary
- done
`, 'utf8');
}

export function makeVerify(dir: string, id: string, verdict: string, verifier: string): void {
  fs.writeFileSync(path.join(dir, 'verify.md'), `---
id: ${id}
verifier: ${verifier}
verdict: ${verdict}
proof_rerun: []
scope_violations: []
codes: []
---

## Acceptance check
- 1/1 ok

## Findings
- Important: none
`, 'utf8');
}

export const VERIFIER = { CLAUDE_SESSION_ID: 's2', HC_HARNESS: 'claude' };
