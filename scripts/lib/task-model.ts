import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { redactText } from './redact.js';
import { withLock } from './state-store.js';

export type TaskKind = 'recon' | 'build' | 'review' | 'ops' | 'graph-refresh' | 'docs';
export type TaskRole = 'master' | 'builder' | 'scout' | 'reviewer' | 'ops' | 'co-lead';
export type TaskTier = 'fast' | 'medium' | 'high';
export type TaskState =
  | 'draft'
  | 'ready'
  | 'claimed'
  | 'in_progress'
  | 'blocked'
  | 'submitted'
  | 'verifying'
  | 'closed'
  | 'rejected'
  | 'awaiting_user'
  | 'archived';

export interface TaskBudget {
  tier: TaskTier;
  max_turns?: number;
  max_tokens?: number;
  max_cost_usd?: number;
  wall_clock?: string;
}

export interface TaskFrontmatter {
  id: string;
  title: string;
  project: string;
  kind: TaskKind;
  role: TaskRole;
  repo: string;
  scope: string[];
  proof: string[];
  budget: TaskBudget;
  parent?: string | null;
  skills?: string[];
  reuse?: string;
  plan?: 'file' | 'inline';
  state?: TaskState;
  owner?: string;
  worktree?: string;
  awaiting_from?: TaskState;
  handoff_required?: boolean;
  master_pane?: string;
  bugfix?: boolean;
  repro_commit?: string;
  [key: string]: unknown;
}

export interface ParsedMarkdownDoc<T extends Record<string, unknown> = Record<string, unknown>> {
  frontmatter: T;
  body: string;
  raw: string;
}

export interface LintIssue {
  path: string;
  message: string;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const TASK_ID_RE = /^T-\d{6}-\d{2}(?:\.\d+)?$/;

const TASK_ENUMS = {
  kind: new Set(['recon', 'build', 'review', 'ops', 'graph-refresh', 'docs']),
  role: new Set(['master', 'builder', 'scout', 'reviewer', 'ops', 'co-lead']),
  tier: new Set(['fast', 'medium', 'high']),
  plan: new Set(['file', 'inline']),
  state: new Set([
    'draft',
    'ready',
    'claimed',
    'in_progress',
    'blocked',
    'submitted',
    'verifying',
    'closed',
    'rejected',
    'awaiting_user',
    'archived',
  ]),
} as const;

export const FAILURE_CODES = new Set([
  'scope',
  'permission',
  'missing-context',
  'ambiguous-spec',
  'env-broken',
  'test-flaky',
  'tool-error',
  'budget',
]);

export function isFailureCode(code: string): boolean {
  return FAILURE_CODES.has(code);
}

const REQUIRED_TASK_HEADINGS = ['## Goal', '## Context', '## Constraints', '## Acceptance', '## Out of scope'];

function parseScalar(raw: string): unknown {
  const v = raw.trim();
  if (v === '') return '';
  if (v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => parseScalar(s));
  }
  // inline object: { tier: medium, max_turns: 40 }
  if (v.startsWith('{') && v.endsWith('}')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return {};
    const obj: Record<string, unknown> = {};
    for (const part of inner.split(',')) {
      const idx = part.indexOf(':');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (k) obj[k] = parseScalar(val);
    }
    return obj;
  }
  return v;
}

function countIndent(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 2;
    else break;
  }
  return n;
}

/** Minimal YAML/front-matter parser for flat + 1-level nested structures used by town schemas. */
export function parseFrontmatter<T extends Record<string, unknown> = Record<string, unknown>>(text: string): T {
  const m = text.match(FRONTMATTER_RE);
  if (!m) return {} as T;
  const out: Record<string, unknown> = {};
  const lines = m[1]!.replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const indent = countIndent(line);
    if (indent > 0) continue; // handled by parent
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!;
    const rest = (kv[2] ?? '').trim();

    if (rest === '') {
      // Look ahead: block list or nested object
      const items: unknown[] = [];
      const obj: Record<string, unknown> = {};
      let mode: 'none' | 'list' | 'object' = 'none';
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j]!;
        if (!next.trim()) {
          j++;
          continue;
        }
        const ni = countIndent(next);
        if (ni === 0) break;
        const trimmed = next.trim();
        const listItem = trimmed.match(/^-\s+(.*)$/);
        if (listItem) {
          mode = 'list';
          const itemRaw = listItem[1] ?? '';
          // support list of objects: "- cmd: foo" / "  exit: 0" (require whitespace or EOL after ':' so Windows paths like D:/foo stay strings)
          const itemKv = itemRaw.match(/^([A-Za-z0-9_-]+)\s*:(?:\s+(.*)|$)/);
          if (itemKv) {
            const itemObj: Record<string, unknown> = { [itemKv[1]!]: parseScalar(itemKv[2] ?? '') };
            // consume following indented properties of same list item
            let k = j + 1;
            while (k < lines.length) {
              const propLine = lines[k]!;
              if (!propLine.trim()) { k++; continue; }
              const pi = countIndent(propLine);
              if (pi <= ni) break;
              const propKv = propLine.trim().match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
              if (propKv) itemObj[propKv[1]!] = parseScalar(propKv[2] ?? '');
              k++;
            }
            items.push(itemObj);
            j = k;
            continue;
          }
          items.push(parseScalar(itemRaw));
          j++;
          continue;
        }
        const nestedKv = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (nestedKv) {
          mode = 'object';
          obj[nestedKv[1]!] = parseScalar(nestedKv[2] ?? '');
          j++;
          continue;
        }
        j++;
      }
      if (mode === 'list') out[key] = items;
      else if (mode === 'object') out[key] = obj;
      else out[key] = [];
      i = j - 1;
      continue;
    }

    out[key] = parseScalar(rest);
  }

  return out as T;
}

export function parseMarkdownDoc<T extends Record<string, unknown> = Record<string, unknown>>(raw: string): ParsedMarkdownDoc<T> {
  const frontmatter = parseFrontmatter<T>(raw);
  const body = raw.replace(FRONTMATTER_RE, '').trimStart();
  return { frontmatter, body, raw };
}

export function readMarkdownDoc<T extends Record<string, unknown> = Record<string, unknown>>(filePath: string): ParsedMarkdownDoc<T> {
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseMarkdownDoc<T>(raw);
}

export function getWorkDir(root: string): string {
  return path.join(root, 'work');
}

export function getTaskDir(root: string, id: string): string {
  return path.join(getWorkDir(root), id);
}

export function getTaskPath(root: string, id: string): string {
  return path.join(getTaskDir(root, id), 'task.md');
}

export function getTaskLogPath(root: string, id: string): string {
  return path.join(getTaskDir(root, id), 'log.jsonl');
}

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

function push(issues: LintIssue[], pathLabel: string, message: string): void {
  issues.push({ path: pathLabel, message });
}

// shortcut: subset JSON-schema validator, swap for ajv if schemas grow.
export function validateTaskFrontmatter(fm: Record<string, unknown>, source = 'task'): LintIssue[] {
  const issues: LintIssue[] = [];
  const req = (k: string) => {
    if (!(k in fm) || fm[k] === undefined || fm[k] === null || fm[k] === '') push(issues, `${source}.${k}`, 'is required');
  };
  for (const k of ['id', 'title', 'project', 'kind', 'role', 'repo', 'scope', 'proof', 'budget']) req(k);

  if (isString(fm.id) && !TASK_ID_RE.test(fm.id)) push(issues, `${source}.id`, 'must match T-YYMMDD-NN(.N)');
  if (isString(fm.title)) {
    if (fm.title.startsWith('<')) push(issues, `${source}.title`, 'must not start with "<" (placeholder)');
    if (!fm.title.trim()) push(issues, `${source}.title`, 'must be non-empty');
  } else if ('title' in fm) push(issues, `${source}.title`, 'must be string');

  if ('project' in fm && !isString(fm.project)) push(issues, `${source}.project`, 'must be string');
  if (isString(fm.kind) && !TASK_ENUMS.kind.has(fm.kind)) push(issues, `${source}.kind`, `must be one of ${[...TASK_ENUMS.kind].join('|')}`);
  if (isString(fm.role) && !TASK_ENUMS.role.has(fm.role)) push(issues, `${source}.role`, `must be one of ${[...TASK_ENUMS.role].join('|')}`);
  if ('repo' in fm && !isString(fm.repo)) push(issues, `${source}.repo`, 'must be string');
  if ('repo' in fm && isString(fm.repo) && !fm.repo.trim()) push(issues, `${source}.repo`, 'must be non-empty');

  if ('scope' in fm) {
    if (!isStringArray(fm.scope)) push(issues, `${source}.scope`, 'must be string[]');
    else if (fm.kind === 'build' && fm.scope.length < 1) push(issues, `${source}.scope`, 'must have >=1 item when kind=build');
  }
  if ('proof' in fm) {
    if (!isStringArray(fm.proof)) push(issues, `${source}.proof`, 'must be string[]');
    else if (isString(fm.kind) && fm.kind !== 'recon' && fm.proof.length < 1) push(issues, `${source}.proof`, 'must have >=1 item unless kind=recon');
  }

  if ('budget' in fm) {
    const b = fm.budget;
    if (!b || typeof b !== 'object' || Array.isArray(b)) push(issues, `${source}.budget`, 'must be object');
    else {
      const budget = b as Record<string, unknown>;
      if (!isString(budget.tier) || !TASK_ENUMS.tier.has(budget.tier)) push(issues, `${source}.budget.tier`, 'must be fast|medium|high');
      if ('max_turns' in budget && !(isInt(budget.max_turns) && budget.max_turns >= 1)) push(issues, `${source}.budget.max_turns`, 'must be integer >= 1');
      if ('max_tokens' in budget && !(isInt(budget.max_tokens) && budget.max_tokens >= 1)) push(issues, `${source}.budget.max_tokens`, 'must be integer >= 1');
      if ('max_cost_usd' in budget && !(typeof budget.max_cost_usd === 'number' && budget.max_cost_usd >= 0)) push(issues, `${source}.budget.max_cost_usd`, 'must be number >= 0');
      if ('wall_clock' in budget && !isString(budget.wall_clock)) push(issues, `${source}.budget.wall_clock`, 'must be string');
    }
  }

  if ('parent' in fm && fm.parent !== null && !(isString(fm.parent) && TASK_ID_RE.test(fm.parent))) {
    push(issues, `${source}.parent`, 'must be task id or null');
  }
  if ('skills' in fm && !isStringArray(fm.skills)) push(issues, `${source}.skills`, 'must be string[]');
  if ('reuse' in fm && fm.reuse !== undefined && !isString(fm.reuse)) push(issues, `${source}.reuse`, 'must be string');
  if ('plan' in fm && !(isString(fm.plan) && TASK_ENUMS.plan.has(fm.plan))) push(issues, `${source}.plan`, 'must be file|inline');
  if ('state' in fm && !(isString(fm.state) && TASK_ENUMS.state.has(fm.state))) push(issues, `${source}.state`, 'must be valid task state');
  if ('bugfix' in fm && typeof fm.bugfix !== 'boolean') push(issues, `${source}.bugfix`, 'must be boolean');
  if ('repro_commit' in fm && fm.repro_commit !== undefined && fm.repro_commit !== null && !isString(fm.repro_commit)) {
    push(issues, `${source}.repro_commit`, 'must be string');
  }

  return issues;
}

export function lintTaskDoc(doc: ParsedMarkdownDoc, source = 'task'): LintIssue[] {
  const issues = validateTaskFrontmatter(doc.frontmatter, `${source}.frontmatter`);
  for (const heading of REQUIRED_TASK_HEADINGS) {
    if (!doc.body.includes(heading)) push(issues, `${source}.body`, `missing heading ${heading}`);
  }
  // basic order check
  let last = -1;
  for (const heading of REQUIRED_TASK_HEADINGS) {
    const idx = doc.body.indexOf(heading);
    if (idx === -1) continue;
    if (idx < last) push(issues, `${source}.body`, `heading out of order: ${heading}`);
    last = idx;
  }

  // ── Definition of Ready (ai-optimizations.md §B3) ────────────────────
  const proof = isStringArray(doc.frontmatter.proof) ? doc.frontmatter.proof : [];
  // Acceptance bullets map to a proof command (by index/mention) or manual:
  if (proof.length > 0) {
    for (const bullet of acceptanceBullets(doc.body)) {
      if (bullet.startsWith('manual:')) continue;
      if (acceptanceReferencesProof(bullet, proof)) continue;
      push(issues, `${source}.body.acceptance`, 'acceptance bullet must reference proof[N] or a proof command, or start with "manual:"');
    }
  }
  // No non-empty Open questions before ready
  const oq = openQuestionsContent(doc.body);
  if (oq && oq.toLowerCase() !== 'none') {
    push(issues, `${source}.body.open-questions`, '## Open questions must be empty or "none" before ready');
  }

  return issues;
}

/** Collect lines under a given ## heading until the next ## heading. */
function sectionLines(body: string, heading: string): string[] {
  const lines = body.split(/\r?\n/);
  let capture = false;
  const out: string[] = [];
  for (const line of lines) {
    if (/^##\s/.test(line)) {
      if (capture) break;
      if (line.trim() === heading) { capture = true; continue; }
      continue;
    }
    if (capture) out.push(line);
  }
  return out;
}

function acceptanceBullets(body: string): string[] {
  return sectionLines(body, '## Acceptance')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim());
}

function openQuestionsContent(body: string): string {
  return sectionLines(body, '## Open questions').join('\n').trim();
}

/** True when the bullet references proof[N] by index or mentions a proof command string. */
function acceptanceReferencesProof(bullet: string, proof: string[]): boolean {
  for (let i = 0; i < proof.length; i++) {
    if (bullet.includes(`proof[${i}]`)) return true;
  }
  for (const cmd of proof) {
    if (typeof cmd === 'string' && cmd.trim() && bullet.includes(cmd)) return true;
  }
  return false;
}

/** Extract finding indices from `## Findings` in verify.md; falls back to "1" if unnumbered or empty. */
export function parseFindingIndices(rawVerifyMd: string): string {
  const lines = sectionLines(rawVerifyMd, '## Findings')
    .map((l) => l.trim())
    .filter(Boolean);
  const numbered: string[] = [];
  const bullets: string[] = [];
  for (const line of lines) {
    const numMatch = /^(?:[-*]\s+)?(\d+)[.)]\s+(.+)$/.exec(line);
    if (numMatch) {
      const idx = numMatch[1]!;
      if (!numbered.includes(idx)) numbered.push(idx);
      continue;
    }
    const bulletMatch = /^[-*]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      const text = bulletMatch[1]!.trim();
      if (!/^(?:(?:important|nit)\s*:\s*)?(?:none|n\/a)$/i.test(text)) {
        bullets.push(text);
      }
    }
  }
  if (numbered.length > 0) return numbered.join(',');
  if (bullets.length > 0) return bullets.map((_, i) => String(i + 1)).join(',');
  return '1';
}

export function lintTaskFile(filePath: string): LintIssue[] {
  const raw = fs.readFileSync(filePath, 'utf8');
  const doc = parseMarkdownDoc(raw);
  return lintTaskDoc(doc, path.basename(filePath));
}

export function normalizeTaskIdDate(d = new Date()): string {
  const yy = String(d.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

// ── State machine (task-protocol.md §2) ─────────────────────────────────────

export type TransitionName =
  | 'ready'
  | 'claim'
  | 'heartbeat'
  | 'block'
  | 'await-user'
  | 'resume'
  | 'submit'
  | 'verify'
  | 'close'
  | 'reject'
  | 'archive';

export interface TaskTransition {
  name: TransitionName;
  from: TaskState[];
  to: TaskState | '@previous';
  who: 'master' | 'worker' | 'verifier' | 'ops' | 'cron';
  guards: string[];
  effects: string[];
  verb?: string;
}

/** One row per (command, source state). `@previous` restores `awaiting_from`. */
export const TASK_TRANSITIONS: TaskTransition[] = [
  { name: 'ready', from: ['draft'], to: 'ready', who: 'master', guards: ['dor', 'verify-capacity'], effects: ['log', 'board', 'event'] },
  { name: 'claim', from: ['ready'], to: 'claimed', who: 'worker', guards: ['plan-accepted', 'worktree'], effects: ['log', 'board', 'event', 'callback'], verb: 'CLAIM' },
  { name: 'heartbeat', from: ['claimed'], to: 'in_progress', who: 'worker', guards: [], effects: ['log', 'board', 'event'] },
  { name: 'heartbeat', from: ['in_progress'], to: 'in_progress', who: 'worker', guards: [], effects: ['log', 'board', 'event'] },
  { name: 'block', from: ['claimed', 'in_progress', 'submitted', 'verifying'], to: 'blocked', who: 'worker', guards: [], effects: ['log', 'board', 'event', 'callback'], verb: 'ASSIST' },
  { name: 'await-user', from: ['draft', 'ready', 'claimed', 'in_progress', 'blocked', 'submitted', 'verifying', 'closed', 'rejected'], to: 'awaiting_user', who: 'worker', guards: [], effects: ['log', 'board', 'event', 'callback'], verb: 'ASK' },
  { name: 'resume', from: ['awaiting_user'], to: '@previous', who: 'worker', guards: [], effects: ['log', 'board', 'event'] },
  { name: 'resume', from: ['blocked'], to: 'in_progress', who: 'worker', guards: [], effects: ['log', 'board', 'event'] },
  { name: 'resume', from: ['rejected'], to: 'in_progress', who: 'worker', guards: ['loop-limit'], effects: ['log', 'board', 'event'] },
  { name: 'submit', from: ['in_progress', 'blocked'], to: 'submitted', who: 'worker', guards: ['report-lint'], effects: ['log', 'board', 'event', 'callback'], verb: 'DONE' },
  { name: 'verify', from: ['submitted'], to: 'verifying', who: 'verifier', guards: ['not-self'], effects: ['log', 'board', 'event'] },
  { name: 'close', from: ['verifying'], to: 'closed', who: 'verifier', guards: ['not-self', 'verify-pass', 'proof-rerun'], effects: ['log', 'board', 'event', 'callback'], verb: 'CLOSE' },
  { name: 'reject', from: ['verifying'], to: 'rejected', who: 'verifier', guards: ['not-self'], effects: ['log', 'board', 'event', 'callback'], verb: 'REWORK' },
  { name: 'archive', from: ['closed'], to: 'archived', who: 'cron', guards: ['older'], effects: ['log', 'board', 'event'] },
];

export function findTransition(name: TransitionName, state: TaskState): TaskTransition | undefined {
  return TASK_TRANSITIONS.find((t) => t.name === name && t.from.includes(state));
}

function renderScalar(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') {
    return value.length > 0 && /^[A-Za-z0-9_./:@#\\-]+$/.test(value) ? value : JSON.stringify(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/** Minimal front-matter renderer for the flat + 1-level schemas used by town. */
export function renderFrontmatter(fm: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(fm)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) lines.push(`${key}: []`);
      else {
        lines.push(`${key}:`);
        for (const item of value) lines.push(`  - ${renderScalar(item)}`);
      }
      continue;
    }
    if (value !== null && typeof value === 'object') {
      const parts = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}: ${renderScalar(v)}`);
      lines.push(parts.length ? `${key}: { ${parts.join(', ')} }` : `${key}: {}`);
      continue;
    }
    lines.push(`${key}: ${renderScalar(value)}`);
  }
  return `---\n${lines.join('\n')}\n---\n`;
}

/** Merge CLI-owned fields into front-matter, keeping the Markdown body intact. */
export function writeTaskFrontmatter(
  filePath: string,
  patch: Record<string, unknown>,
): ParsedMarkdownDoc {
  const doc = readMarkdownDoc(filePath);
  const merged: Record<string, unknown> = { ...doc.frontmatter, ...patch };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete merged[key];
  }
  fs.writeFileSync(filePath, `${renderFrontmatter(merged)}\n${doc.body}\n`, 'utf8');
  return { ...doc, frontmatter: merged };
}

const REPORT_OUTCOMES = new Set(['done', 'partial', 'blocked']);

/** Basic report.md schema lint (town/schemas/report.schema.json). */
export function lintReportDoc(doc: ParsedMarkdownDoc, source = 'report'): LintIssue[] {
  const issues: LintIssue[] = [];
  const fm = doc.frontmatter;
  const req = (key: string) => {
    if (!(key in fm) || fm[key] === undefined || fm[key] === null || fm[key] === '') {
      push(issues, `${source}.${key}`, 'is required');
    }
  };
  for (const key of ['id', 'author', 'outcome', 'changed', 'proof_run']) req(key);
  if (isString(fm.id) && !TASK_ID_RE.test(fm.id)) push(issues, `${source}.id`, 'must match T-YYMMDD-NN(.N)');
  if (isString(fm.outcome) && !REPORT_OUTCOMES.has(fm.outcome)) {
    push(issues, `${source}.outcome`, 'must be done|partial|blocked');
  }
  if ('codes' in fm && !isStringArray(fm.codes)) push(issues, `${source}.codes`, 'must be string[]');
  if ('changed' in fm && !isStringArray(fm.changed)) push(issues, `${source}.changed`, 'must be string[]');
  if ('proof_run' in fm && !Array.isArray(fm.proof_run)) push(issues, `${source}.proof_run`, 'must be array');
  return issues;
}

export function lintReportFile(filePath: string): LintIssue[] {
  return lintReportDoc(parseMarkdownDoc<TaskFrontmatter>(fs.readFileSync(filePath, 'utf8')), path.basename(filePath));
}

export const REQUIRED_HANDOFF_HEADINGS = [
  '## State',
  '## Next step',
  '## Open questions',
  '## Files touched',
  '## Facts added',
];

/** Validate required sections of work/<id>/handoff.md. */
export function lintHandoffDoc(doc: ParsedMarkdownDoc, source = 'handoff'): LintIssue[] {
  const issues: LintIssue[] = [];
  const headingLines = new Set(doc.body.split(/\r?\n/).map((l) => l.trim()));
  for (const heading of REQUIRED_HANDOFF_HEADINGS) {
    if (!headingLines.has(heading)) {
      push(issues, `${source}.body`, `missing heading ${heading}`);
    }
  }
  return issues;
}

export function lintHandoffFile(filePath: string): LintIssue[] {
  return lintHandoffDoc(parseMarkdownDoc(fs.readFileSync(filePath, 'utf8')), path.basename(filePath));
}

export interface BudgetEvaluation {
  maxRatio: number;
  handoffRequired: boolean;
  exceeded: boolean;
  breaches: string[];
}

/** Evaluate heartbeat usage metrics against configured task budget limits. */
export function evaluateBudget(
  budget: Record<string, unknown> | undefined,
  metrics: { turns?: number | undefined; tokens?: number | undefined; cost?: number | undefined },
): BudgetEvaluation {
  if (!budget || typeof budget !== 'object') {
    return { maxRatio: 0, handoffRequired: false, exceeded: false, breaches: [] };
  }
  const checks: Array<{ key: string; value: number | undefined; limit: unknown }> = [
    { key: 'turns', value: metrics.turns, limit: budget.max_turns },
    { key: 'tokens', value: metrics.tokens, limit: budget.max_tokens },
    { key: 'cost_usd', value: metrics.cost, limit: budget.max_cost_usd },
  ];
  let maxRatio = 0;
  const breaches: string[] = [];
  for (const { key, value, limit } of checks) {
    if (value === undefined || typeof limit !== 'number' || !Number.isFinite(limit) || limit < 0) continue;
    const ratio = limit > 0 ? value / limit : (value > 0 ? Infinity : 0);
    if (ratio > maxRatio) maxRatio = ratio;
    if (ratio + 1e-9 >= 0.8) breaches.push(`${key} ${value}/${limit}`);
  }
  return {
    maxRatio,
    handoffRequired: maxRatio + 1e-9 >= 0.8,
    exceeded: maxRatio + 1e-9 >= 1.0,
    breaches,
  };
}

export interface TaskIdentity {
  harness: string;
  pane: string;
  session: string;
  raw: string;
}

/** Pane ids get reused; identity is harness + session. */
export function parseIdentity(value: string): { harness: string; session: string } | null {
  const m = /^([^@]+)@([^#]+)#(.+)$/.exec(value);
  return m ? { harness: m[1]!, session: m[3]! } : null;
}

export function sameActor(a: string, b: string): boolean {
  const pa = parseIdentity(a);
  const pb = parseIdentity(b);
  return Boolean(pa && pb && pa.harness === pb.harness && pa.session === pb.session);
}

/** `<VERB> <task-id> [<target>] [<pointer>] [: <=120 chars]` from roles-and-communication.md §2. */
export function buildCallbackMessage(verb: string, id: string, parts: string[] = []): string {
  const [target, pointer, detail] = parts;
  let out = `${verb} ${id}`;
  if (target) out += ` ${target}`;
  if (pointer) out += ` ${pointer}`;
  if (detail) out += `: ${detail.slice(0, 120)}`;
  return out;
}

export type HcSend = (bin: string, args: string[]) => { status: number | null; error?: unknown };

export interface CallbackResult {
  ok: boolean;
  warning?: string;
  outbox?: string;
}

/** Send callback via hc. On failure: retry once, then queue to outbox.txt and warn. */
export function deliverCallback(opts: {
  root: string;
  id: string;
  message: string;
  bin: string;
  master: string;
  send?: HcSend;
}): CallbackResult {
  const send: HcSend = opts.send ?? ((bin, args) => {
    try {
      const res = spawnSync(bin, args, { encoding: 'utf8', stdio: 'pipe' });
      return { status: res.status, error: res.error };
    } catch (err) {
      return { status: null, error: err };
    }
  });
  const args = ['send', opts.master, opts.message];
  let result = send(opts.bin, args);
  if (result.status !== 0) result = send(opts.bin, args);
  if (result.status === 0) return { ok: true };

  const outbox = path.join(getTaskDir(opts.root, opts.id), 'outbox.txt');
  fs.mkdirSync(path.dirname(outbox), { recursive: true });
  fs.appendFileSync(outbox, `${opts.message}\n`, 'utf8');
  return {
    ok: false,
    warning: `hc send failed; queued in ${path.relative(opts.root, outbox).replace(/\\/g, '/')}`,
    outbox,
  };
}

// ── Fact ledger (WP-1.6) — implements town/schemas/fact.schema.json ──────

export type FactKind =
  | 'location' | 'command' | 'invariant' | 'decision' | 'dependency' | 'risk' | 'unknown' | 'refutes';
export type FactConf = 'high' | 'med' | 'low';

export interface Fact {
  id: string;
  by: string;
  kind: FactKind;
  claim: string;
  evidence: string;
  conf: FactConf;
  ref?: string;
  at: string;
}

const FACT_KINDS = new Set<FactKind>([
  'location', 'command', 'invariant', 'decision', 'dependency', 'risk', 'unknown', 'refutes',
]);
const FACT_CONFS = new Set<FactConf>(['high', 'med', 'low']);
const FACT_PROPS = new Set(['id', 'by', 'kind', 'claim', 'evidence', 'conf', 'ref', 'at']);

function factPath(root: string, id: string): string {
  return path.join(getTaskDir(root, id), 'facts.jsonl');
}

/** Read all facts appended under work/<id>/facts.jsonl. */
export function readFacts(root: string, id: string): Fact[] {
  const p = factPath(root, id);
  if (!fs.existsSync(p)) return [];
  const out: Fact[] = [];
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as Fact); } catch { /* ignore corrupt line */ }
  }
  return out;
}

/** Auto id `f1`, `f2`, ... based on existing fact count. */
export function nextFactId(root: string, id: string): string {
  return `f${readFacts(root, id).length + 1}`;
}

/** Build a TaskIdentity for fact commands (worker semantics: reuse .session). */
export function buildFactIdentity(root: string, id: string, pane: string | undefined): TaskIdentity {
  const paneId = pane || process.env.HC_TERMINAL_ID || 'local';
  const harness = process.env.HC_HARNESS || process.env.TOWN_HARNESS || 'opencode';
  let session = process.env.CLAUDE_SESSION_ID || process.env.OPENCODE_SESSION_ID || process.env.HC_SESSION_ID;
  if (!session) {
    const file = path.join(getTaskDir(root, id), '.session');
    if (fs.existsSync(file)) session = fs.readFileSync(file, 'utf8').trim();
  }
  if (!session) session = `${process.pid}-${Date.now().toString(36)}`;
  return { harness, pane: paneId, session, raw: `${harness}@${paneId}#${session}` };
}

/** Validate a fact entry against fact.schema.json constraints. */
export function validateFact(fact: Record<string, unknown>): LintIssue[] {
  const issues: LintIssue[] = [];
  for (const k of ['id', 'by', 'kind', 'claim', 'evidence', 'conf', 'at']) {
    const v = fact[k];
    if (v === undefined || v === null || v === '') push(issues, `fact.${k}`, 'is required');
  }
  if (typeof fact.kind === 'string' && !FACT_KINDS.has(fact.kind as FactKind)) {
    push(issues, 'fact.kind', `must be one of ${[...FACT_KINDS].join('|')}`);
  }
  if (typeof fact.conf === 'string' && !FACT_CONFS.has(fact.conf as FactConf)) {
    push(issues, 'fact.conf', `must be one of ${[...FACT_CONFS].join('|')}`);
  }
  if (fact.ref !== undefined && fact.ref !== null && (typeof fact.ref !== 'string' || !fact.ref.trim())) {
    push(issues, 'fact.ref', 'must be non-empty string');
  }
  for (const k of Object.keys(fact)) {
    if (!FACT_PROPS.has(k)) push(issues, `fact.${k}`, 'additional property not allowed');
  }
  return issues;
}

/** Validate, assign auto id, redact claim/evidence, append under lock. Returns the stored Fact. */
export function appendFact(root: string, id: string, input: {
  by: string; kind: FactKind; claim: string; evidence: string; conf?: FactConf; ref?: string; at?: string;
}): Fact {
  const issues = validateFact({
    ...input,
    id: 'f1',
    at: input.at ?? new Date().toISOString(),
  });
  if (issues.length) {
    throw new Error(`fact validation failed: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  }
  return withLock(root, `facts-${id}`, () => {
    const entry: Fact = {
      id: nextFactId(root, id),
      by: input.by,
      kind: input.kind,
      claim: redactText(input.claim).text,
      evidence: redactText(input.evidence).text,
      conf: input.conf ?? 'low',
      at: input.at ?? new Date().toISOString(),
      ...(input.ref ? { ref: input.ref } : {}),
    };
    fs.appendFileSync(factPath(root, id), JSON.stringify(entry) + '\n', 'utf8');
    return entry;
  });
}

// ── WP-2.3: plan vs reality drift + bugfix test-first helpers ───────────────

export function normalizeRepoPath(file: string): string {
  return file.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

export function globToRegex(glob: string, flags = ''): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; }
      else { re += '[^/]*'; }
    } else if (ch === '?') {
      re += '[^/]';
    } else if ('.+^()|{}[]\\'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp(`^${re}$`, flags);
}

/** Extract planned file paths/globs from plan.md `## Files` (or `## Files / Scope`). */
export function extractPlanFiles(planRaw: string): string[] {
  const { body } = parseMarkdownDoc(planRaw);
  const filesLines = sectionLines(body, '## Files');
  const lines = filesLines.length > 0 ? filesLines : sectionLines(body, '## Files / Scope');
  const seen = new Set<string>();
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('<!--')) continue;
    const itemMatch = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(trimmed);
    if (!itemMatch) continue;
    const item = itemMatch[1]!.trim();
    const backtick = /^`([^`]+)`/.exec(item);
    const candidate = backtick
      ? backtick[1]!.trim()
      : (item.replace(/\s*(?:->|→|—|–|\(|:\s).*$/, '').trim().split(/\s+/)[0] ?? '');
    if (!candidate || candidate.startsWith('<') || /^(?:none|n\/a)$/i.test(candidate)) continue;
    const norm = normalizeRepoPath(candidate);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export interface FileDriftResult {
  planned: string[];
  changed: string[];
  unplanned: string[];
  untouched: string[];
}

function matchesPlannedEntry(file: string, entry: string): boolean {
  return entry.includes('*') ? globToRegex(entry).test(file) : file === entry;
}

/** Compare planned paths/globs against actual changed files. */
export function computeFileDrift(planned: string[], changed: string[]): FileDriftResult {
  const dedupe = (arr: string[]) => [...new Set(arr.map(normalizeRepoPath).filter(Boolean))];
  const plannedNorm = dedupe(planned);
  const changedNorm = dedupe(changed);
  const unplanned = changedNorm.filter((f) => !plannedNorm.some((p) => matchesPlannedEntry(f, p)));
  const untouched = plannedNorm.filter((p) => !changedNorm.some((f) => matchesPlannedEntry(f, p)));
  return { planned: plannedNorm, changed: changedNorm, unplanned, untouched };
}

/** True when a repo-relative path looks like a test/spec/eval file. */
export function isTestFilePath(file: string): boolean {
  const p = normalizeRepoPath(file);
  return /(^|\/)(?:tests?|__tests__|specs?|evals)\//i.test(p)
    || /\.(?:test|spec)\.[^/]+$/i.test(p)
    || /(?:^|\/)(?:test_[^/]+|[^/]+_test\.[^/]+|test\.[^/]+)$/i.test(p);
}

