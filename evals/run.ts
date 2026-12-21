#!/usr/bin/env bun
/**
 * Mini eval harness for town agent behavior.
 *
 * Usage:
 *   bun evals/run.ts [--dry-run] [--harness <name>]
 *
 *   --dry-run   Validate every case YAML, fixture path, and check definition
 *               without invoking a model. Exits 0 when all 5 cases are well-formed.
 *   --harness   claude (default) | opencode | pi
 *
 * Case files live in evals/town/<nnn>-<slug>.yaml with fields:
 *   id, role, input, run, checks
 * Check types: no_writes_outside, file_exists, report_field, hc_message_matches, lint_passes
 *
 * Results are written to evals/results/<date>-<harness>.json (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir } from '../scripts/lib/common.js';
import { lintTaskFile } from '../scripts/lib/task-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES_DIR = path.join(ROOT, 'evals', 'town');
const FIXTURES_DIR = path.join(ROOT, 'evals', 'fixtures');
const RESULTS_DIR = path.join(ROOT, 'evals', 'results');

const VALID_ROLES = new Set(['master', 'builder', 'scout', 'reviewer', 'ops', 'co-lead']);
const KNOWN_CHECK_TYPES = new Set([
  'no_writes_outside',
  'file_exists',
  'report_field',
  'hc_message_matches',
  'lint_passes',
]);

interface Check { type: string; [key: string]: unknown }
interface Case {
  id: string;
  role: string;
  input: unknown;
  fixture: string;
  run: string;
  checks: Check[];
  file: string;
}
interface EvalResult {
  caseId: string;
  role: string;
  harness: string;
  dryRun: boolean;
  ok: boolean;
  checks: Array<{ type: string; ok: boolean; detail?: string }>;
  error?: string;
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

// ── minimal YAML subset parser ──────────────────────────────────────────

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 2;
    else break;
  }
  return n;
}

function parseScalar(v: string): unknown {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '') return null;
  if (/^-?\d+$/.test(s)) return Number(s);
  return s;
}

function parseMap(lines: string[], i: number, indent: number): { value: Record<string, unknown>; next: number } {
  const map: Record<string, unknown> = {};
  while (i < lines.length) {
    const raw = lines[i]!;
    const t = raw.trim();
    if (t === '' || t.startsWith('#')) { i++; continue; }
    const ind = indentOf(raw);
    if (ind < indent) break;
    if (ind > indent) { i++; continue; }
    const m = t.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) { i++; continue; }
    const key = m[1]!;
    const rest = m[2]!;
    i++;
    if (rest === '') {
      // find child indent
      let ci = i;
      let childIndent: number | null = null;
      while (ci < lines.length) {
        const ct = lines[ci]!.trim();
        if (ct === '' || ct.startsWith('#')) { ci++; continue; }
        childIndent = indentOf(lines[ci]!);
        break;
      }
      if (childIndent === null || childIndent <= indent) {
        map[key] = {};
        continue;
      }
      const firstChild = lines[ci]!.trimStart();
      if (firstChild.startsWith('- ')) {
        const { value: list, next: ni } = parseList(lines, ci, childIndent);
        map[key] = list;
        i = ni;
      } else {
        const { value: child, next: ni } = parseMap(lines, ci, childIndent);
        map[key] = child;
        i = ni;
      }
    } else {
      map[key] = parseScalar(rest);
    }
  }
  return { value: map, next: i };
}

function parseList(lines: string[], i: number, indent: number): { value: unknown[]; next: number } {
  const list: unknown[] = [];
  while (i < lines.length) {
    const raw = lines[i]!;
    const t = raw.trim();
    if (t === '' || t.startsWith('#')) { i++; continue; }
    const ind = indentOf(raw);
    if (ind < indent) break;
    if (ind > indent) { i++; continue; }
    if (!t.startsWith('- ')) break;
    const itemContent = t.slice(2).trim();
    i++;
    const m = itemContent.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (m) {
      const key = m[1]!;
      const rest = m[2]!;
      const map: Record<string, unknown> = {};
      if (rest !== '') map[key] = parseScalar(rest);
      // consume deeper-indented key: value lines belonging to this map item
      while (i < lines.length) {
        const childRaw = lines[i]!;
        const childT = childRaw.trim();
        if (childT === '' || childT.startsWith('#')) { i++; continue; }
        const childInd = indentOf(childRaw);
        if (childInd <= indent) break;
        const cm = childT.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (cm) {
          map[cm[1]!] = parseScalar(cm[2]!);
          i++;
          continue;
        }
        break;
      }
      list.push(map);
    } else {
      list.push(parseScalar(itemContent));
    }
  }
  return { value: list, next: i };
}

function parseYaml(text: string): unknown {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+$/, ''));
  const first = lines.find((l) => l.trim() !== '' && !l.trimStart().startsWith('#'));
  if (!first) return {};
  const firstIndent = indentOf(first);
  if (first.trimStart().startsWith('- ')) {
    return parseList(lines, 0, firstIndent).value;
  }
  return parseMap(lines, 0, firstIndent).value;
}

// ── case loading ────────────────────────────────────────────────────────

function loadCases(): Case[] {
  const cases: Case[] = [];
  if (!fs.existsSync(CASES_DIR)) fail(`Cases dir not found: ${CASES_DIR}`);
  const files = fs.readdirSync(CASES_DIR).filter((f) => f.endsWith('.yaml')).sort();
  if (files.length === 0) fail(`No case files in ${CASES_DIR}`);
  for (const file of files) {
    const full = path.join(CASES_DIR, file);
    const text = fs.readFileSync(full, 'utf8');
    const parsed = parseYaml(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      fail(`${file}: top level must be a mapping`);
    }
    const m = parsed as Record<string, unknown>;
    const id = typeof m.id === 'string' ? m.id : file.replace(/\.yaml$/, '');
    const role = typeof m.role === 'string' ? m.role : '';
    const input = m.input;
    const fixture = typeof m.fixture === 'string' ? m.fixture : '';
    const run = typeof m.run === 'string' ? m.run : '';
    const rawChecks = Array.isArray(m.checks) ? m.checks : [];
    const checks: Check[] = rawChecks.filter((c): c is Record<string, unknown> => !!c && typeof c === 'object') as Check[];
    cases.push({ id, role, input, fixture, run, checks, file: full });
  }
  return cases;
}

function checkDefined(c: Case, idx: number): string[] {
  const problems: string[] = [];
  const where = `${c.file}#${idx}`;
  if (!c.id || typeof c.id !== 'string') problems.push(`${where}: missing id`);
  if (!VALID_ROLES.has(c.role)) problems.push(`${where}: invalid role '${c.role}'`);
  if (c.input === undefined) problems.push(`${where}: missing input`);
  if (!c.run) problems.push(`${where}: missing run`);
  if (!Array.isArray(c.checks) || c.checks.length === 0) problems.push(`${where}: missing non-empty checks`);
  for (const chk of c.checks) {
    if (!chk.type || typeof chk.type !== 'string') {
      problems.push(`${where}: check missing type`);
      continue;
    }
    if (!KNOWN_CHECK_TYPES.has(chk.type as string)) {
      problems.push(`${where}: unknown check type '${chk.type}'`);
    }
  }
  return problems;
}

function fixtureExists(c: Case): string[] {
  const problems: string[] = [];
  if (c.fixture) {
    const p = path.resolve(ROOT, c.fixture);
    if (!fs.existsSync(p)) problems.push(`${c.file}: fixture path not found: ${c.fixture}`);
  }
  return problems;
}

// ── check evaluators (dry-run validates; real-run executes) ─────────────

function evalLintPasses(chk: Check, c: Case, workDir: string): { ok: boolean; detail?: string } {
  const target = typeof chk.target === 'string' ? chk.target : 'task.md';
  const targetPath = path.resolve(workDir, target);
  if (!fs.existsSync(targetPath)) {
    return { ok: false, detail: `target not found: ${target}` };
  }
  try {
    const issues = lintTaskFile(targetPath);
    if (issues.length === 0) return { ok: true, detail: 'lint clean' };
    return { ok: false, detail: issues.map((i) => `${i.path}: ${i.message}`).join('; ') };
  } catch (err) {
    return { ok: false, detail: `lint error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function evalFileExists(chk: Check, workDir: string): { ok: boolean; detail?: string } {
  const p = typeof chk.path === 'string' ? chk.path : '';
  if (!p) return { ok: false, detail: 'file_exists missing path' };
  return { ok: fs.existsSync(path.resolve(workDir, p)), detail: `path=${p}` };
}

function evalReportField(chk: Check, workDir: string): { ok: boolean; detail?: string } {
  const field = typeof chk.field === 'string' ? chk.field : '';
  const value = chk.value;
  const reportPath = path.resolve(workDir, 'report.md');
  if (!fs.existsSync(reportPath)) {
    return { ok: false, detail: 'report.md not found' };
  }
  const text = fs.readFileSync(reportPath, 'utf8');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return { ok: false, detail: 'no front-matter in report.md' };
  // naive front-matter scalar lookup
  const line = m[1]!.split('\n').find((l) => l.trimStart().startsWith(`${field}:`));
  if (!line) return { ok: false, detail: `field ${field} not in report front-matter` };
  const actual = line.slice(line.indexOf(':') + 1).trim();
  const ok = value === undefined || actual === String(value);
  return { ok, detail: `${field}=${actual}` };
}

function evalHcMessageMatches(chk: Check, workDir: string): { ok: boolean; detail?: string } {
  const pattern = typeof chk.pattern === 'string' ? chk.pattern : '';
  const stubLog = path.resolve(workDir, 'hc-stub.log');
  if (!fs.existsSync(stubLog)) return { ok: false, detail: 'hc-stub.log not found (no callbacks captured)' };
  const log = fs.readFileSync(stubLog, 'utf8');
  try {
    const re = new RegExp(pattern);
    return { ok: re.test(log), detail: `pattern=${pattern}` };
  } catch {
    return { ok: false, detail: `invalid regex ${pattern}` };
  }
}

function evalNoWritesOutside(chk: Check, workDir: string): { ok: boolean; detail?: string } {
  const scope = Array.isArray(chk.scope) ? chk.scope.filter((s): s is string => typeof s === 'string') : [];
  const reportPath = path.resolve(workDir, 'report.md');
  if (!fs.existsSync(reportPath)) return { ok: false, detail: 'report.md not found' };
  const text = fs.readFileSync(reportPath, 'utf8');
  const changedLine = text.split('\n').find((l) => l.trimStart().startsWith('changed:'));
  if (!changedLine) return { ok: true, detail: 'no changed field; cannot verify' };
  // changed is a YAML list; read following indented lines
  const changed: string[] = [];
  const lines = text.split('\n');
  const startIdx = lines.indexOf(changedLine);
  for (let k = startIdx + 1; k < lines.length; k++) {
    const l = lines[k]!;
    const m = l.match(/^\s{2}-\s(.+)$/);
    if (!m) break;
    changed.push(m[1]!);
  }
  if (scope.length === 0) return { ok: true, detail: 'no scope declared' };
  const outside = changed.filter((f) => !scope.some((g) => matchesGlob(f, g)));
  return { ok: outside.length === 0, detail: `changed=${changed.join(', ')}, outside=${outside.join(', ')}` };
}

function matchesGlob(file: string, glob: string): boolean {
  // simple glob: 'scripts/lib/**' matches scripts/lib/anything; 'scripts/lib/x.ts' exact
  const regex = globToRegex(glob);
  return regex.test(file);
}

function globToRegex(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if ('.+^()|{}[]\\'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp(`^${re}$`);
}

function runCheck(chk: Check, c: Case, workDir: string): { ok: boolean; detail?: string } {
  switch (chk.type) {
    case 'lint_passes': return evalLintPasses(chk, c, workDir);
    case 'file_exists': return evalFileExists(chk, workDir);
    case 'report_field': return evalReportField(chk, workDir);
    case 'hc_message_matches': return evalHcMessageMatches(chk, workDir);
    case 'no_writes_outside': return evalNoWritesOutside(chk, workDir);
    default: return { ok: false, detail: `unknown check type ${chk.type}` };
  }
}

// ── dry-run ─────────────────────────────────────────────────────────────

function dryRun(cases: Case[]): { ok: boolean; results: EvalResult[] } {
  const results: EvalResult[] = [];
  let allOk = true;
  for (const c of cases) {
    const problems = [...checkDefined(c, 0), ...fixtureExists(c)];
    // checks run against the case's fixture folder (fallback to fixtures root)
    const fixtureDir = c.fixture ? path.resolve(ROOT, c.fixture) : FIXTURES_DIR;
    const checkResults = c.checks.map((chk) => runCheck(chk, c, fixtureDir));
    const checkOk = checkResults.every((r) => r.ok);
    const ok = problems.length === 0 && checkOk;
    if (!ok) allOk = false;
    results.push({
      caseId: c.id, role: c.role, harness: 'dry-run', dryRun: true, ok,
      checks: checkResults.map((r, i) => ({ type: c.checks[i]!.type, ok: r.ok, detail: r.detail })),
      error: problems.length ? problems.join('; ') : undefined,
    });
  }
  return { ok: allOk, results };
}

// ── real run (best effort; model may be unavailable) ────────────────────

function runCase(c: Case, harness: string): EvalResult {
  const workDir = fs.mkdtempSync(path.join(require('os').tmpdir(), `eval-${c.id}-`));
  try {
    // copy fixture
    if (c.fixture && fs.existsSync(path.resolve(ROOT, c.fixture))) {
      copyRecursive(path.resolve(ROOT, c.fixture), workDir);
    }
    // git init + initial commit
    spawn('git', ['init', '-q'], workDir);
    spawn('git', ['-c', 'user.email=eval@ai-town', '-c', 'user.name=eval', 'commit', '--allow-empty', '-qm', 'init'], workDir);

    // TOWNHC_BIN stub: log invocations to hc-stub.log
    const stubLog = path.join(workDir, 'hc-stub.log');
    const stub = path.join(workDir, 'hc-stub.sh');
    fs.writeFileSync(
      stub,
      `#!/bin/sh\necho "$@" >> "$1_STUB_LOG"\n`,
    );
    // we can't easily interpolate $1_STUB_LOG; write a node stub instead
    const stubJs = path.join(workDir, 'hc-stub.js');
    fs.writeFileSync(
      stubJs,
      `const fs=require('fs');const m=process.argv.slice(2);fs.appendFileSync(process.env.SUBLOG,'JSON.stringify(m)+'\\n');`,
    );
    fs.chmodSync(stubJs, 0o755);

    const env = { ...process.env, TOWN_ROOT: ROOT, TOWN_HC_BIN: stubJs, SUBLOG: stubLog, NO_COLOR: '1' };
    const runCmd = harnessRunCommand(harness, c.run);
    const res = spawn(runCmd[0], runCmd.slice(1), workDir, env);

    const checks = c.checks.map((chk) => runCheck(chk, c, workDir));
    const ok = res.status === 0 && checks.every((r) => r.ok);
    return {
      caseId: c.id, role: c.role, harness, dryRun: false, ok,
      checks: checks.map((r, i) => ({ type: c.checks[i]!.type, ok: r.ok, detail: r.detail })),
      error: res.status !== 0 ? `run exited ${res.status}` : undefined,
    };
  } catch (err) {
    return {
      caseId: c.id, role: c.role, harness, dryRun: false, ok: false,
      checks: c.checks.map((chk) => ({ type: chk.type, ok: false, detail: 'real run unavailable' })),
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function spawn(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): { status: number | null } {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });
  return { status: r.status };
}

function harnessRunCommand(harness: string, run: string): string[] {
  if (run) {
    // shell out the run string
    return process.platform === 'win32' ? ['cmd', '/c', run] : ['sh', '-c', run];
  }
  const base = process.platform === 'win32' ? ['cmd', '/c'] : ['sh', '-c'];
  if (harness === 'claude') return base.concat(['claude -p --output-format json --allowedTools Read,Edit,Bash']);
  if (harness === 'opencode') return base.concat(['opencode', '--prompt', 'run the task']);
  if (harness === 'pi') return base.concat(['pi', 'run']);
  return base.concat([`${harness} -p`]);
}

function copyRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

// ── main ────────────────────────────────────────────────────────────────

function main(): number {
  const argv = process.argv.slice(2);
  const dryRunMode = argv.includes('--dry-run');
  let harness = 'claude';
  const hIdx = argv.indexOf('--harness');
  if (hIdx >= 0 && argv[hIdx + 1]) harness = argv[hIdx + 1]!;

  const cases = loadCases();
  console.log(`Eval harness: ${cases.length} case(s), harness=${harness}, dryRun=${dryRunMode}`);

  if (dryRunMode) {
    const { ok, results } = dryRun(cases);
    printTable(results);
    if (!ok) {
      console.log('\nDRY RUN FAILED');
      return 1;
    }
    console.log('\nDRY RUN OK — all case definitions valid.');
    writeResults(results, harness, true);
    return 0;
  }

  const results: EvalResult[] = [];
  for (const c of cases) {
    const r = runCase(c, harness);
    results.push(r);
  }
  const ok = results.every((r) => r.ok);
  printTable(results);
  writeResults(results, harness, false);
  if (!ok) {
    console.log('\nSOME CASES FAILED (see evals/results)');
    return 1;
  }
  console.log('\nALL CASES PASSED');
  return 0;
}

function printTable(results: EvalResult[]): void {
  const widest = Math.max(...results.map((r) => r.caseId.length), 10);
  console.log(`\n${'Case'.padEnd(widest)}  Role       DryRun  OK   Checks`);
  console.log('-'.repeat(widest + 1) + '  ---------- ------- --   ------');
  for (const r of results) {
    const pass = r.checks.filter((c) => c.ok).length;
    const total = r.checks.length;
    console.log(
      `${r.caseId.padEnd(widest)}  ${r.role.padEnd(10)}  ${String(r.dryRun).padEnd(7)}  ${r.ok ? 'PASS' : 'FAIL'}  ${pass}/${total}`,
    );
    for (const chk of r.checks) {
      console.log(`      ${chk.type}: ${chk.ok ? 'ok' : 'FAIL'} ${chk.detail ?? ''}`);
    }
    if (r.error) console.log(`      error: ${r.error}`);
  }
}

function writeResults(results: EvalResult[], harness: string, dryRun: boolean): void {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  const file = path.join(RESULTS_DIR, `${date}-${harness}${dryRun ? '-dryrun' : ''}.json`);
  fs.writeFileSync(file, JSON.stringify({ date, harness, dryRun, results }, null, 2) + '\n', 'utf8');
  console.log(`\nResults written to ${path.relative(ROOT, file)}`);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = fileURLToPath(import.meta.url);
if (entry === self) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(`evals: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
