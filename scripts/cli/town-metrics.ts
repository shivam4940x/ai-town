#!/usr/bin/env bun
// WP-4.2 town metrics: computed from work/**, memory/town/LEARNINGS.md (read-only) only. No new storage.
import fs from 'node:fs';
import path from 'node:path';
import { table } from '../lib/ascii-ui.js';
import { getRootDir } from '../lib/common.js';
import { readMarkdownDoc, type TaskFrontmatter } from '../lib/task-model.js';
import { runLeakCheck } from './leak-check.js';

export interface LogRow {
  ts: string;
  from: string | null;
  to: string;
  by: string;
  command: string;
  code?: string;
  tokens?: number;
  [key: string]: unknown;
}

export interface TaskRec {
  id: string;
  dir: string;
  fm: TaskFrontmatter;
  log: LogRow[];
}

export interface Metrics {
  generated: string;
  tasks: number;
  open_by_state: Record<string, number>;
  intent_to_plan_hours: { avg: number | null; ids: string[] };
  first_pass_rate: { value: number | null; passed: number; verified: number; ids: string[] };
  first_pass_by_week: Record<string, number>;
  reject_loops_per_task: { value: number | null; ids: string[] };
  assist_codes: Array<{ code: string; role: string; harness: string; count: number }>;
  repeat_mistake_rate: { value: number | null; repeated: number; entries: number };
  verify_queue: { value: number; ids: string[] };
  stale_tasks: { value: number; ids: string[] };
  tokens_per_closed_task: { value: number | null; ids: string[] };
  ledger_effect: null;
  context_hit_rate: null;
  pass_rate: Record<string, Record<string, number>>;
  notes: Record<string, string>;
}

const DAY_MS = 86_400_000;
const STALE_MS = DAY_MS;
const PASS_RATE_WINDOW_MS = 30 * DAY_MS;

export function harnessOf(owner: unknown): string {
  return typeof owner === 'string' && owner.includes('@') ? owner.split('@')[0]! : 'unknown';
}

export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7);
  return `${year}-${String(week).padStart(2, '0')}`;
}

function readLog(file: string): LogRow[] {
  if (!fs.existsSync(file)) return [];
  const rows: LogRow[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line) as LogRow); } catch { /* corrupt line: skip */ }
  }
  return rows;
}

/** Every task under work/ (active `<id>/task.md` and `_archive/<month>/<id>/task.md`). */
export function loadTasks(root: string): TaskRec[] {
  const out: TaskRec[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const sub = path.join(dir, ent.name);
      const taskPath = path.join(sub, 'task.md');
      if (fs.existsSync(taskPath)) {
        try {
          const fm = readMarkdownDoc<TaskFrontmatter>(taskPath).frontmatter;
          out.push({ id: String(fm.id || ent.name), dir: sub, fm, log: readLog(path.join(sub, 'log.jsonl')) });
        } catch { /* unreadable task: skip */ }
      } else {
        walk(sub);
      }
    }
  };
  walk(path.join(root, 'work'));
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function acceptedAt(file: string): number | null {
  if (!fs.existsSync(file)) return null;
  const m = fs.readFileSync(file, 'utf8').match(/## Accepted\s*\n.*? on (\S+)/);
  const t = m ? Date.parse(m[1]!) : NaN;
  return Number.isFinite(t) ? t : null;
}

const round = (n: number) => Math.round(n * 100) / 100;
const avg = (xs: number[]) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export function computeMetrics(root: string, now = new Date()): Metrics {
  const tasks = loadTasks(root);
  const notes: Record<string, string> = {
    ledger_effect: 'no source: per-session Read/Grep/Glob tool-call counts are not recorded in any file yet',
    context_hit_rate: 'no source: verify.md has no verifier-marked context-item field yet',
  };

  const openByState: Record<string, number> = {};
  for (const t of tasks) {
    const s = String(t.fm.state || 'draft');
    if (s !== 'closed' && s !== 'archived') openByState[s] = (openByState[s] || 0) + 1;
  }

  // intent accepted → plan accepted
  const planHours: number[] = [];
  const planIds: string[] = [];
  for (const t of tasks) {
    const a = acceptedAt(path.join(t.dir, 'intent.md'));
    const b = acceptedAt(path.join(t.dir, 'plan.md'));
    if (a !== null && b !== null && b >= a) { planHours.push((b - a) / 3_600_000); planIds.push(t.id); }
  }
  if (!planIds.length) notes.intent_to_plan_hours = 'no task has both intent.md and plan.md accepted';

  // verdicts: first verdict (close|reject) decides first-pass
  let passed = 0;
  const verifiedIds: string[] = [];
  const rejectCounts: number[] = [];
  const weekAgg: Record<string, { pass: number; n: number }> = {};
  const passAgg: Record<string, Record<string, { pass: number; n: number }>> = {};
  for (const t of tasks) {
    const verdicts = t.log.filter((r) => r.command === 'close' || r.command === 'reject');
    if (!verdicts.length) continue;
    const first = verdicts[0]!;
    const ok = first.command === 'close';
    verifiedIds.push(t.id);
    if (ok) passed++;
    rejectCounts.push(verdicts.filter((r) => r.command === 'reject').length);
    const ts = Date.parse(first.ts);
    if (!Number.isFinite(ts)) continue;
    const wk = (weekAgg[isoWeek(new Date(ts))] ??= { pass: 0, n: 0 });
    wk.n++; if (ok) wk.pass++;
    if (now.getTime() - ts <= PASS_RATE_WINDOW_MS) {
      const kind = String(t.fm.kind || 'unknown');
      const slot = ((passAgg[harnessOf(t.fm.owner)] ??= {})[kind] ??= { pass: 0, n: 0 });
      slot.n++; if (ok) slot.pass++;
    }
  }
  const passRate: Record<string, Record<string, number>> = {};
  for (const [h, kinds] of Object.entries(passAgg)) {
    passRate[h] = Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, round(v.pass / v.n)]));
  }

  // ASSIST codes (block transitions + budget auto-blocks)
  const assist = new Map<string, { code: string; role: string; harness: string; count: number }>();
  for (const t of tasks) {
    for (const r of t.log) {
      if (r.to !== 'blocked' || !r.code) continue;
      const role = String(t.fm.role || 'unknown');
      const harness = harnessOf(r.by);
      const key = `${r.code}|${role}|${harness}`;
      const e = assist.get(key) ?? { code: r.code, role, harness, count: 0 };
      e.count++;
      assist.set(key, e);
    }
  }

  // repeat mistakes from LEARNINGS `(seen N×`
  let entries = 0;
  let repeated = 0;
  const learnings = path.join(root, 'memory', 'town', 'LEARNINGS.md');
  if (fs.existsSync(learnings)) {
    for (const m of fs.readFileSync(learnings, 'utf8').matchAll(/seen (\d+)\s*[×x]/g)) {
      entries++;
      if (Number(m[1]) >= 2) repeated++;
    }
  }
  if (!entries) notes.repeat_mistake_rate = 'no `seen N×` entries in memory/town/LEARNINGS.md';

  const queue = tasks.filter((t) => t.fm.state === 'submitted' || t.fm.state === 'verifying').map((t) => t.id);
  const stale = tasks.filter((t) => {
    if (t.fm.state !== 'claimed' && t.fm.state !== 'in_progress') return false;
    const last = Date.parse(t.log.at(-1)?.ts ?? '');
    return !Number.isFinite(last) || now.getTime() - last > STALE_MS;
  }).map((t) => t.id);

  // tokens: heartbeat `tokens` is cumulative (budget semantics) → max per closed task
  const tokenVals: number[] = [];
  const tokenIds: string[] = [];
  for (const t of tasks) {
    if (t.fm.state !== 'closed' && t.fm.state !== 'archived') continue;
    const vals = t.log.map((r) => r.tokens).filter((v): v is number => typeof v === 'number');
    if (vals.length) { tokenVals.push(Math.max(...vals)); tokenIds.push(t.id); }
  }
  if (!tokenIds.length) notes.tokens_per_closed_task = 'no closed task has heartbeat tokens';

  return {
    generated: now.toISOString(),
    tasks: tasks.length,
    open_by_state: openByState,
    intent_to_plan_hours: { avg: avg(planHours), ids: planIds },
    first_pass_rate: { value: verifiedIds.length ? round(passed / verifiedIds.length) : null, passed, verified: verifiedIds.length, ids: verifiedIds },
    first_pass_by_week: Object.fromEntries(Object.entries(weekAgg).sort().map(([w, v]) => [w, round(v.pass / v.n)])),
    reject_loops_per_task: { value: avg(rejectCounts), ids: verifiedIds },
    assist_codes: [...assist.values()].sort((a, b) => b.count - a.count),
    repeat_mistake_rate: { value: entries ? round(repeated / entries) : null, repeated, entries },
    verify_queue: { value: queue.length, ids: queue },
    stale_tasks: { value: stale.length, ids: stale },
    tokens_per_closed_task: { value: avg(tokenVals), ids: tokenIds },
    ledger_effect: null,
    context_hit_rate: null,
    pass_rate: passRate,
    notes,
  };
}

/** Write pass_rate[kind] into town/agents.json per known harness. No-op when the registry is absent. */
export function updateAgentsPassRate(root: string, m: Metrics): boolean {
  const file = path.join(root, 'town', 'agents.json');
  if (!fs.existsSync(file)) return false;
  const reg = JSON.parse(fs.readFileSync(file, 'utf8')) as { agents?: Record<string, { pass_rate?: Record<string, number | null> }> };
  for (const [harness, kinds] of Object.entries(m.pass_rate)) {
    const agent = reg.agents?.[harness];
    if (agent) agent.pass_rate = { ...(agent.pass_rate || {}), ...kinds };
  }
  fs.writeFileSync(file, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  return true;
}

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? 'null' : String(v));
const ids = (xs: string[]) => (xs.length ? xs.join(' ') : '-');

export function metricRows(m: Metrics): string[][] {
  return [
    ['tasks', String(m.tasks), Object.entries(m.open_by_state).map(([s, n]) => `${s}=${n}`).join(' ') || 'none open'],
    ['intent_to_plan_hours', fmt(m.intent_to_plan_hours.avg), ids(m.intent_to_plan_hours.ids)],
    ['first_pass_rate', fmt(m.first_pass_rate.value), `${m.first_pass_rate.passed}/${m.first_pass_rate.verified}`],
    ['reject_loops_per_task', fmt(m.reject_loops_per_task.value), `${m.reject_loops_per_task.ids.length} verified`],
    ['assist_codes', String(m.assist_codes.reduce((a, e) => a + e.count, 0)), m.assist_codes.map((e) => `${e.code}:${e.role}/${e.harness}=${e.count}`).join(' ') || '-'],
    ['repeat_mistake_rate', fmt(m.repeat_mistake_rate.value), `${m.repeat_mistake_rate.repeated}/${m.repeat_mistake_rate.entries}`],
    ['verify_queue', String(m.verify_queue.value), ids(m.verify_queue.ids)],
    ['stale_tasks', String(m.stale_tasks.value), ids(m.stale_tasks.ids)],
    ['tokens_per_closed_task', fmt(m.tokens_per_closed_task.value), ids(m.tokens_per_closed_task.ids)],
    ['ledger_effect', 'null', 'no source'],
    ['context_hit_rate', 'null', 'no source'],
  ];
}

export function renderWeekly(m: Metrics, week: string): string {
  const lines = [`# Town metrics ${week}`, '', `Generated: ${m.generated}`, '', '| Metric | Value | Detail |', '|---|---|---|'];
  for (const [k, v, d] of metricRows(m)) lines.push(`| ${k} | ${v} | ${d} |`);
  lines.push('', '## Pass rate (30 days, first verdict)', '', '| Harness | Kind | Rate |', '|---|---|---|');
  for (const [h, kinds] of Object.entries(m.pass_rate)) for (const [k, r] of Object.entries(kinds)) lines.push(`| ${h} | ${k} | ${r} |`);
  return lines.join('\n') + '\n';
}

/** Leak-check the text on a scratch file inside docs/metrics/, then move it into place. */
export function writeWeekly(root: string, m: Metrics, now = new Date()): string {
  const week = isoWeek(now);
  const dir = path.join(root, 'docs', 'metrics');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${week}.md`);
  const scratch = path.join(dir, `.leakcheck-${week}.md`);
  fs.writeFileSync(scratch, renderWeekly(m, week), 'utf8');
  const res = runLeakCheck({ root, files: [scratch] });
  if (!res.ok) {
    fs.rmSync(scratch, { force: true });
    throw new Error(`leak-check failed: ${res.hits.map((h) => `${h.line}:${h.term}`).join(', ')}`);
  }
  fs.renameSync(scratch, dest);
  return dest;
}

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const htmlTable = (headers: string[], rows: unknown[][]) =>
  `<table><tr>${headers.map((x) => `<th>${esc(x)}</th>`).join('')}</tr>${rows.length
    ? rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${headers.length}">none</td></tr>`}</table>`;

/** Self-contained dashboard: inline CSS + server-rendered data, no scripts, no external URLs. */
export function renderHtml(m: Metrics): string {
  const trend = Object.entries(m.first_pass_by_week).map(([w, r]) =>
    `<div class="bar"><span>${esc(w)}</span><i style="width:${Math.round(r * 100)}%"></i><b>${esc(r)}</b></div>`).join('') || '<p>no verdicts yet</p>';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Town dashboard</title>
<style>
:root{--bg:#fff;--fg:#1d1d1f;--mute:#6b6b70;--line:#e3e3e6;--acc:#2f6fdb}
@media (prefers-color-scheme:dark){:root{--bg:#16171a;--fg:#e8e8ea;--mute:#9a9aa2;--line:#2c2d33;--acc:#6ea1ff}}
body{margin:0 auto;max-width:960px;padding:24px;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,sans-serif}
h1{font-size:20px}h2{font-size:15px;margin-top:28px}small,.mute{color:var(--mute)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.card{border:1px solid var(--line);border-radius:8px;padding:12px}.card b{display:block;font-size:22px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
.bar{display:grid;grid-template-columns:80px 1fr 48px;gap:8px;align-items:center;margin:4px 0}
.bar i{display:block;height:10px;background:var(--acc);border-radius:4px;min-width:2px}
</style></head><body>
<h1>Town dashboard</h1><small>Generated ${esc(m.generated)} · ${esc(m.tasks)} tasks</small>
<div class="grid" style="margin-top:16px">
<div class="card"><small>Verify queue</small><b>${esc(m.verify_queue.value)}</b></div>
<div class="card"><small>First-pass rate</small><b>${esc(fmt(m.first_pass_rate.value))}</b></div>
<div class="card"><small>Tokens / closed task</small><b>${esc(fmt(m.tokens_per_closed_task.value))}</b></div>
<div class="card"><small>Stale tasks</small><b>${esc(m.stale_tasks.value)}</b></div>
<div class="card"><small>Repeat mistakes</small><b>${esc(fmt(m.repeat_mistake_rate.value))}</b></div>
<div class="card"><small>Ledger effect</small><b>${esc(fmt(m.ledger_effect))}</b></div>
</div>
<h2>Open by state</h2>${htmlTable(['state', 'count'], Object.entries(m.open_by_state))}
<h2>Verify queue</h2>${htmlTable(['task'], m.verify_queue.ids.map((i) => [i]))}
<h2>First-pass rate by week</h2>${trend}
<h2>ASSIST codes</h2>${htmlTable(['code', 'role', 'harness', 'count'], m.assist_codes.map((e) => [e.code, e.role, e.harness, e.count]))}
<h2>All metrics</h2>${htmlTable(['metric', 'value', 'detail'], metricRows(m))}
<h2>Notes</h2>${htmlTable(['metric', 'note'], Object.entries(m.notes))}
</body></html>
`;
}

function main(): void {
  const argv = process.argv.slice(2);
  const root = process.env.TOWN_ROOT ? path.resolve(process.env.TOWN_ROOT) : getRootDir(import.meta.url);
  const m = computeMetrics(root);
  if (argv.includes('--html')) {
    const out = path.join(root, 'temp', 'town', 'dashboard.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, renderHtml(m), 'utf8');
    console.log(`wrote ${out}`);
    return;
  }
  if (argv.includes('--write-weekly')) {
    console.log(`wrote ${path.relative(root, writeWeekly(root, m)).replace(/\\/g, '/')}`);
    if (updateAgentsPassRate(root, m)) console.log('updated town/agents.json pass_rate');
    return;
  }
  if (argv.includes('--update-agents')) {
    console.log(updateAgentsPassRate(root, m) ? 'updated town/agents.json pass_rate' : 'town/agents.json absent; skipped');
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(m, null, 2));
    return;
  }
  const color = argv.includes('--plain') || argv.includes('--no-color') ? 'never' : 'auto';
  console.log(table(['metric', 'value', 'detail'], metricRows(m), { color, maxWidth: 120 }));
}

if (import.meta.main) {
  try {
    main();
  } catch (err) {
    console.error(`town-metrics: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
