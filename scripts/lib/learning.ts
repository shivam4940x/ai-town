import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  atomicWriteJson,
  atomicWriteText,
  getHomeDir,
  getRootDir,
  hasStateHome,
  resolveStateReadPath,
  resolveStateWritePath,
  resolveStateWriteTarget,
} from './common.js';
import { checkFreshness } from './memory.js';
import { validateProjectName } from './project-context.js';
import { collectProjectDenylist } from './project-denylist.js';
import { redactText } from './redact.js';
import { withLock } from './state-store.js';
import type { AgentMemoryStoreRequest } from './agent-memory-client.js';
import { AgentMemoryClient } from './agent-memory-client.js';

/**
 * Curator for ai-town learning.
 *
 * Reports are the raw experience; the curator turns explicit, evidence-backed
 * `## Learning Proposal` blocks into durable town memory, optionally mirrored
 * as a Tier 3 structured entry. It never invents lessons and never deletes
 * memory without an explicit rollback.
 */

export type LearningConfidence = 'high' | 'medium' | 'low';
export type LearningTier = 2 | 3;

export interface LearningProposalEntry {
  id: string;
  project: string;
  tier: LearningTier;
  trigger: string;
  symptom: string;
  rootCause: string;
  prevention: string;
  verification: string;
  confidence: LearningConfidence;
  source: string;
  tags: string[];
  content: string;
  /** lesson class: generic|town|project (default project = safe default). */
  class?: 'generic' | 'town' | 'project';
  valid_at?: string;
  invalid_at?: string;
  superseded_by?: string;
  episode_id?: string;
}

export interface LearningReviewSkip {
  source: string;
  reason: string;
}

export interface LearningProposal {
  version: 1;
  createdAt: string;
  source: string;
  entries: LearningProposalEntry[];
  skipped: LearningReviewSkip[];
}

export interface LearningLedgerEntry {
  id: string;
  at: string;
  action: 'apply' | 'rollback';
  entryId: string | null;
  tier: LearningTier | null;
  project: string | null;
  target: string | null;
  beforeHash: string | null;
  afterHash: string | null;
  memoryId: string | null;
  source: string | null;
  confidence: string | null;
  note?: string;
}

export interface AppliedLearning {
  entryId: string;
  tier: LearningTier;
  project: string;
  target: string;
  memoryId: string | null;
  duplicate: boolean;
  /** lesson class applied. */
  class: 'generic' | 'town' | 'project';
}

export interface SkippedLearning {
  entryId: string;
  reason: string;
}

export interface ApplyLearningResult {
  dryRun: boolean;
  applied: AppliedLearning[];
  skipped: SkippedLearning[];
}

export interface ApplyLearningOptions {
  root: string;
  proposal: LearningProposal;
  role: string | undefined;
  dryRun?: boolean;
  now?: Date;
  /** Injected Tier 3 writer. Required when the proposal contains Tier 3 entries. */
  agentMemoryStore?: (request: AgentMemoryStoreRequest) => Promise<{ id: string }>;
  /** Injected clock for deterministic tests. */
  userPrefsDir?: string;
}

export interface LearningStatus {
  pendingProposals: Array<{ file: string; createdAt: string; entries: number }>;
  applied: number;
  rolledBack: number;
  lastAppliedAt: string | null;
  staleMemory: Array<{ path: string; updated: string | null; daysSinceUpdate: number | null }>;
  graph: { exists: boolean; nodes: number; edges: number; generatedAt: string | null };
}

export interface PruneSuggestion {
  kind: 'stale-memory' | 'isolated-node';
  target: string;
  reason: string;
}

export const LEARNING_WRITE_ROLES = new Set(['master', 'ops', 'coordinator', 'lead']);

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Async `withLock`: hold the shared learning lock across awaits. */
async function withLockAsync<T>(root: string, key: string, fn: () => Promise<T>): Promise<T> {
  const locksDir = path.join(root, 'temp', '.locks');
  const lockDir = path.join(locksDir, `${key}.lock`);
  await fs.promises.mkdir(locksDir, { recursive: true });

  const staleMs = 30_000;
  const timeoutMs = 5_000;
  const deadline = Date.now() + timeoutMs;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const ownerFile = path.join(lockDir, 'owner.json');
  let acquired = false;

  while (!acquired) {
    try {
      await fs.promises.mkdir(lockDir);
      acquired = true;
      try {
        await fs.promises.writeFile(ownerFile, JSON.stringify({ pid: process.pid, acquiredAt: Date.now(), token }), 'utf8');
      } catch {
        // Metadata is best-effort; directory creation owns the lock.
      }
    } catch (err: any) {
      const code = err?.code;
      if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
        if (Date.now() >= deadline) throw new Error(`Timed out waiting for lock "${key}" (${lockDir}): ${code}`);
        await sleep(10 + Math.floor(Math.random() * 25));
        continue;
      }
      if (code !== 'EEXIST') throw err;
      try {
        const stat = await fs.promises.stat(lockDir);
        if (Date.now() - stat.mtimeMs > staleMs) {
          const tombstone = `${lockDir}.stale.${process.pid}.${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
          try {
            await fs.promises.rename(lockDir, tombstone);
            await fs.promises.rm(tombstone, { recursive: true, force: true });
          } catch {
            // Another waiter already claimed/removed the stale lock; retry.
          }
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for lock "${key}" (${lockDir})`);
      await sleep(10 + Math.floor(Math.random() * 25));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      let owned = true;
      if (fs.existsSync(ownerFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
          if (parsed?.token && parsed.token !== token) owned = false;
        } catch {
          // If owner.json is unreadable, still clean up our lock dir.
        }
      }
      if (owned) fs.rmSync(lockDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

const LEARNING_DIR = path.join('memory', 'learning');
const LEARNING_LOCK_KEY = 'learning';
const PENDING_DIR = path.join(LEARNING_DIR, 'pending');
const APPLIED_DIR = path.join(LEARNING_DIR, 'applied');
const REJECTED_DIR = path.join(LEARNING_DIR, 'rejected');
const BACKUP_DIR = path.join(LEARNING_DIR, 'backups');
const BACKUP_RETENTION_DAYS = 30;
const LEDGER_FILE = path.join(LEARNING_DIR, 'ledger.jsonl');
const OUTBOX_FILE = path.join(LEARNING_DIR, 'outbox.jsonl');
const TOWN_DIR = path.join('memory', 'town');
/** The single shared home for durable lessons and improvements. */
const TOWN_LEARNINGS_FILE = path.join(TOWN_DIR, 'LEARNINGS.md');

const KNOWN_FIELDS = new Set([
  'trigger',
  'project_scope',
  'project',
  'class',
  'symptom',
  'evidenced_root_cause',
  'root_cause',
  'prevention',
  'verification',
  'confidence',
  'suggested_tier',
  'tier',
  'tags',
]);

const PROPOSAL_HEADING_RE = /^#{2,4}[ \t]+Learning Proposal[ \t]*$/gim;

export class LearningError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'LearningError';
    this.code = code;
  }
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function today(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeForCompare(value: string): string {
  return value
    .toLowerCase()
    .replace(/[`*_#>~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reject roles that are not allowed to write memory. */
export function assertLearningRole(role: string | string[] | undefined): string {
  const raw = Array.isArray(role) ? role.join(',') : (role ?? '');
  const roles = raw
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  if (roles.length === 0) {
    throw new LearningError(
      'role-required',
      'A memory-writing role is required. Pass --role master (or ops), or set AI_TOWN_ROLE.',
    );
  }
  if (!roles.some((r) => LEARNING_WRITE_ROLES.has(r))) {
    throw new LearningError(
      'role-denied',
      `Role "${roles.join(',')}" cannot write memory. Only master/ops may apply learning proposals.`,
    );
  }
  return roles.join(',');
}

function parseFieldLines(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let current: string | null = null;
  for (const line of block.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) {
      current = null;
      continue;
    }
    const match =
      line.match(/^\s*[-*]?\s*\*\*([^*]{1,60}?):?\*\*\s*:?\s*(.*)$/) ??
      line.match(/^\s*[-*]?\s*([A-Za-z][A-Za-z /-]{1,40}):\s*(.*)$/);
    if (match && match[1]) {
      const key = match[1]
        .trim()
        .toLowerCase()
        .replace(/[\s/-]+/g, '_')
        .replace(/:$/, '');
      if (KNOWN_FIELDS.has(key)) {
        current = key;
        fields[key] = (match[2] ?? '').trim();
        continue;
      }
    }
    if (current && line.trim()) {
      fields[current] = collapse(`${fields[current] ?? ''} ${line.trim()}`);
    }
  }
  return fields;
}

function parseScope(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[`*]/g, '').trim();
  const tagged = cleaned.match(/project\s*:\s*([A-Za-z0-9_][A-Za-z0-9._-]*)/i);
  if (tagged?.[1]) {
    try {
      return validateProjectName(tagged[1]);
    } catch {
      return null;
    }
  }
  if (/^(global|shared|town|cross[- ]project)$/i.test(cleaned)) return 'town';
  try {
    return validateProjectName(cleaned);
  } catch {
    return null;
  }
}

const LESSON_CLASSES = new Set(['generic', 'town', 'project']);

function parseLessonClass(raw: string | undefined): 'generic' | 'town' | 'project' {
  if (!raw) return 'project';
  const cleaned = String(raw).replace(/[`*]/g, '').trim().toLowerCase();
  if (LESSON_CLASSES.has(cleaned)) return cleaned as 'generic' | 'town' | 'project';
  return 'project';
}

function parseTier(raw: string | undefined): LearningTier {
  if (raw) {
    if (/\b3\b/.test(raw)) return 3;
    if (/\b2\b/.test(raw)) return 2;
  }
  // Every learning proposal lands in town memory; tier 3 is an opt-in
  // structured copy in the shared DB, never a replacement for town memory.
  return 2;
}

function parseConfidence(raw: string | undefined): LearningConfidence {
  const value = (raw ?? '').trim().toLowerCase();
  if (value.startsWith('high')) return 'high';
  if (value.startsWith('low')) return 'low';
  return 'medium';
}

function parseTags(raw: string | undefined, project: string, tier: LearningTier): string[] {
  const tags = new Set<string>([`project:${project}`, 'scope:town', 'type:learning', `tier:${tier}`]);
  for (const tag of (raw ?? '').split(',')) {
    const trimmed = tag.trim().replace(/^['"]|['"]$/g, '');
    if (trimmed) tags.add(trimmed);
  }
  return [...tags];
}

function extractProposalBlocks(text: string): string[] {
  const blocks: string[] = [];
  PROPOSAL_HEADING_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PROPOSAL_HEADING_RE.exec(text)) !== null) {
    const level = (match[0].match(/^#+/)?.[0] ?? '##').length;
    const start = match.index + match[0].length;
    const rest = text.slice(start);
    const nextHeading = new RegExp(`^#{1,${level}}[ \\t]+\\S`, 'm');
    const next = rest.search(nextHeading);
    blocks.push(next >= 0 ? rest.slice(0, next) : rest);
  }
  return blocks;
}

/** Extract explicit learning proposals from one report. */
export function extractLearningProposals(
  source: string,
  text: string,
  now: Date,
): { entries: LearningProposalEntry[]; skipped: LearningReviewSkip[] } {
  const entries: LearningProposalEntry[] = [];
  const skipped: LearningReviewSkip[] = [];
  const blocks = extractProposalBlocks(text);
  if (blocks.length === 0) return { entries, skipped };

  for (const block of blocks) {
    const fields = parseFieldLines(block);
    const symptom = collapse(fields.symptom ?? '');
    const prevention = collapse(fields.prevention ?? '');
    if (!symptom || !prevention) {
      skipped.push({ source, reason: 'proposal is missing Symptom or Prevention' });
      continue;
    }
    const project = parseScope(fields.project_scope ?? fields.project);
    if (!project) {
      skipped.push({ source, reason: 'proposal has no valid project scope' });
      continue;
    }
    const rootCause = collapse(fields.evidenced_root_cause ?? fields.root_cause ?? 'not recorded');
    const verification = collapse(fields.verification ?? '');
    const tier = parseTier(fields.suggested_tier ?? fields.tier);
    const content = [
      `[project:${project}] ${symptom}`,
      `Root cause: ${rootCause}.`,
      `Prevention: ${prevention}.`,
      verification ? `Verified by: ${verification}.` : '',
      `Source: ${source}.`,
    ]
      .filter(Boolean)
      .join(' ');

    entries.push({
      id: `learn-${sha256(`${project}\n${symptom}\n${prevention}`).slice(0, 12)}`,
      project,
      tier,
      class: parseLessonClass(fields.class),
      trigger: collapse(fields.trigger ?? ''),
      symptom,
      rootCause,
      prevention,
      verification,
      confidence: parseConfidence(fields.confidence),
      source,
      tags: parseTags(fields.tags, project, tier),
      content,
    });
  }
  return { entries, skipped };
}

export interface ReviewLearningOptions {
  root?: string;
  since?: Date;
  now?: Date;
  /** Read every report, ignoring mtime. */
  all?: boolean;
}

let backupSeq = 0;

function getActiveAppliedIds(root: string): Set<string> {
  const applied = new Set<string>();
  for (const entry of readLearningLedger(root)) {
    if (!entry.entryId) continue;
    if (entry.action === 'apply') applied.add(entry.entryId);
    else if (entry.action === 'rollback') applied.delete(entry.entryId);
  }
  return applied;
}

/** Scan `temp/reports/` + `temp/<project>/reports/` (and 1-level `<dd-mm-yyyy>` subdirs), `work/T-<id>/report.md` and `work/_archive/legacy/reports/` for explicit learning proposals. Never writes memory. */
export function reviewLearningReports(opts: ReviewLearningOptions = {}): LearningProposal {
  const root = path.resolve(opts.root ?? getRootDir());
  return withLock(root, LEARNING_LOCK_KEY, () => reviewLearningReportsUnlocked(root, opts));
}

function reviewLearningReportsUnlocked(root: string, opts: ReviewLearningOptions): LearningProposal {
  const now = opts.now ?? new Date();
  const reportsDir = path.join(root, 'temp', 'reports');
  const entries: LearningProposalEntry[] = [];
  const skipped: LearningReviewSkip[] = [];
  const seen = new Set<string>();
  const applied = getActiveAppliedIds(root);

  const reportFiles: string[] = [];
  const collectReportDir = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        reportFiles.push(fullPath);
      } else if (entry.isDirectory() && /^\d{2}-\d{2}-\d{4}$/.test(entry.name)) {
        for (const subEntry of fs.readdirSync(fullPath, { withFileTypes: true })) {
          if (subEntry.isFile() && subEntry.name.toLowerCase().endsWith('.md')) {
            reportFiles.push(path.join(fullPath, subEntry.name));
          }
        }
      }
    }
  };
  collectReportDir(reportsDir);
  const tempRoot = path.join(root, 'temp');
  if (fs.existsSync(tempRoot)) {
    for (const entry of fs.readdirSync(tempRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== 'reports') collectReportDir(path.join(tempRoot, entry.name, 'reports'));
    }
  }

  const workDir = path.join(root, 'work');
  if (fs.existsSync(workDir)) {
    for (const entry of fs.readdirSync(workDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('T-')) {
        const report = path.join(workDir, entry.name, 'report.md');
        if (fs.existsSync(report)) reportFiles.push(report);
      }
    }
  }

  const legacyReportsDir = path.join(root, 'work', '_archive', 'legacy', 'reports');
  if (fs.existsSync(legacyReportsDir)) {
    for (const entry of fs.readdirSync(legacyReportsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        reportFiles.push(path.join(legacyReportsDir, entry.name));
      }
    }
  }

  for (const file of reportFiles.sort()) {
    if (!opts.all && opts.since) {
      const mtime = fs.statSync(file).mtime;
      if (mtime < opts.since) continue;
    }
    const source = toPosix(path.relative(root, file));
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      skipped.push({ source, reason: `unreadable: ${err instanceof Error ? err.message : String(err)}` });
      continue;
    }
    const parsed = extractLearningProposals(source, text, now);
    skipped.push(...parsed.skipped);
    for (const entry of parsed.entries) {
      if (seen.has(entry.id)) {
        skipped.push({ source, reason: `duplicate proposal ${entry.id}` });
        continue;
      }
      if (applied.has(entry.id)) {
        skipped.push({ source, reason: `already applied ${entry.id}` });
        continue;
      }
      seen.add(entry.id);
      entries.push(entry);
    }
  }

  return {
    version: 1,
    createdAt: now.toISOString(),
    source: 'temp/reports',
    entries: entries.sort((a, b) => a.project.localeCompare(b.project) || a.id.localeCompare(b.id)),
    skipped,
  };
}

function townSection(project: string): string {
  return project === 'town' ? 'town' : `project:${project}`;
}

function extractTownSectionBody(text: string, project: string): string {
  const section = townSection(project);
  const heading = new RegExp(`^##[ \\t]+${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*\\r?$`, 'm');
  const match = heading.exec(text);
  if (!match) return '';
  const afterHeading = match.index + match[0].length;
  const rest = text.slice(afterHeading);
  const nextHeading = /\r?\n##[ \t]+\S/.exec(rest);
  return nextHeading ? rest.slice(0, nextHeading.index) : rest;
}

function addTownLearningBullet(text: string, bullet: string, project: string): string {
  const section = townSection(project);
  const heading = new RegExp(`^##[ \\t]+${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*\\r?$`, 'm');
  const match = heading.exec(text);
  if (!match) {
    return `${text.trimEnd()}\n\n## ${section}\n${bullet}\n`;
  }
  const afterHeading = match.index + match[0].length;
  const nextHeading = /\r?\n##[ \t]+\S/.exec(text.slice(afterHeading));
  if (nextHeading) {
    const insertAt = afterHeading + nextHeading.index;
    const before = text.slice(0, insertAt).trimEnd();
    const after = text.slice(insertAt);
    return `${before}\n${bullet}\n${after}`;
  }
  return `${text.trimEnd()}\n${bullet}\n`;
}

function bumpUpdated(text: string, date: string): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return text;
  const body = fm[1] ?? '';
  const nextBody = /^updated:.*$/m.test(body)
    ? body.replace(/^updated:.*$/m, `updated: ${date}`)
    : `updated: ${date}\n${body}`;
  return text.replace(fm[0], `---\n${nextBody}\n---`);
}

function newTownLearningsFile(date: string): string {
  return `---\nupdated: ${date}\nstale_after_days: 30\n---\n# Town Memory - Learnings\n\n> Durable lessons and improvements shared across all agents. Project memory holds project facts only.\n`;
}

function backupDir(root: string): string {
  return resolveStateWriteTarget(root, 'cache/learning-backups', BACKUP_DIR);
}

function backupFile(root: string, filePath: string, stamp: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const relative = toPosix(path.relative(root, filePath)).replace(/\//g, '__');
  const target = path.join(backupDir(root), stamp, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(filePath, target);
  return toPosix(path.relative(root, target));
}

function ledgerPath(root: string): string {
  return resolveStateReadPath(root, 'memory/learning/ledger.jsonl', LEDGER_FILE);
}

function ledgerWritePath(root: string): string {
  return resolveStateWriteTarget(root, 'memory/learning/ledger.jsonl', LEDGER_FILE);
}

/** Read the append-only learning ledger (oldest first). */
export function readLearningLedger(root: string): LearningLedgerEntry[] {
  const file = ledgerPath(root);
  if (!fs.existsSync(file)) return [];
  const entries: LearningLedgerEntry[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line) as LearningLedgerEntry);
    } catch {
      // A truncated line must not make the whole ledger unreadable.
    }
  }
  return entries;
}

function appendOutbox(root: string, entry: Record<string, unknown>): void {
  const file = resolveStateWriteTarget(root, 'memory/learning/outbox.jsonl', OUTBOX_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
}

function redactTags(rawTags: string[] | undefined, project: string, tier: LearningTier, root: string): string[] {
  const canonical = new Set<string>([
    `project:${project}`,
    'scope:town',
    'type:learning',
    `tier:${tier}`,
  ]);
  for (const tag of rawTags ?? []) {
    const cleaned = redact(tag, root).trim();
    if (cleaned) canonical.add(cleaned);
  }
  return [...canonical];
}

function appendLedger(root: string, entry: LearningLedgerEntry): void {
  const file = ledgerWritePath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean: LearningLedgerEntry = {
    ...entry,
    source: entry.source ? redact(entry.source, root) : entry.source,
    ...(entry.note !== undefined ? { note: entry.note ? redact(entry.note, root) : '' } : {}),
  };
  fs.appendFileSync(file, `${JSON.stringify(clean)}\n`, 'utf8');
}

function redact(value: string, root: string): string {
  return redactText(value, { root, home: os.homedir() }).text;
}

function learningBullet(entry: LearningProposalEntry, date: string): string {
  const verification = entry.verification ? ` Verification: ${entry.verification}.` : '';
  return `- **${date} — ${entry.symptom}** Root cause: ${entry.rootCause}. Prevention: ${entry.prevention}.${verification} _(source: ${entry.source}, confidence: ${entry.confidence})_`;
}

/** Validate a proposal before any write. */
export function validateLearningProposal(proposal: LearningProposal): string[] {
  const problems: string[] = [];
  if (!proposal || proposal.version !== 1 || !Array.isArray(proposal.entries)) {
    return ['proposal must be version 1 with an entries array'];
  }
  for (const entry of proposal.entries) {
    if (!entry.id || !entry.symptom || !entry.prevention) {
      problems.push(`entry ${entry.id || '(missing id)'} needs symptom and prevention`);
      continue;
    }
    if (entry.tier !== 2 && entry.tier !== 3) problems.push(`entry ${entry.id} has invalid tier`);
    try {
      validateProjectName(entry.project);
    } catch {
      problems.push(`entry ${entry.id} has invalid project "${entry.project}"`);
    }
  }
  return problems;
}

/** Resolve the target file, section heading, and tag for a lesson class. */
function classTarget(entry: LearningProposalEntry, root: string, date: string): {
  file: string;
  section: string;
  tag: string;
  isTown: boolean;
  project: string;
} {
  const cls = entry.class ?? 'project';
  if (cls === 'project') {
    const project = validateProjectName(entry.project);
    return {
      file: resolveStateWriteTarget(root, path.join('memory', 'projects', project, 'LEARNINGS.md'), path.join('memory', 'projects', project, 'LEARNINGS.md')),
      section: `project:${project}`,
      tag: `project:${project}`,
      isTown: false,
      project,
    };
  }
  if (cls === 'town') {
    const project = validateProjectName(entry.project);
    return {
      file: resolveStateWriteTarget(root, 'memory/LEARNINGS.md', TOWN_LEARNINGS_FILE),
      section: 'project:ai-town',
      tag: 'scope:town',
      isTown: true,
      project,
    };
  }
  // generic
  const project = validateProjectName(entry.project);
  return {
    file: resolveStateWriteTarget(root, 'memory/LEARNINGS.md', TOWN_LEARNINGS_FILE),
    section: 'town',
    tag: 'scope:town',
    isTown: true,
    project,
  };
}

const SEEN_SUFFIX_RE = /\(\s*seen\s+(\d+)\s*x\s*,\s*last\s+(\d{4}-\d{2}-\d{2})\s*\)\s*$/i;

function stripSeenSuffix(bullet: string): string {
  return bullet.replace(SEEN_SUFFIX_RE, '').replace(/\s+$/, '');
}

function parseSeenSuffix(bullet: string): { n: number; last: string } | null {
  const m = bullet.match(SEEN_SUFFIX_RE);
  if (!m) return null;
  return { n: Number(m[1]), last: m[2]! };
}

function makeSeenSuffix(n: number, last: string): string {
  return ` (seen ${n}x, last ${last})`;
}

function tokenSet(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

function tokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function escapeReForRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSectionBody(text: string, section: string): string {
  const heading = new RegExp(`^##[ \\t]+${escapeReForRegExp(section)}[ \\t]*\\r?$`, 'm');
  const match = heading.exec(text);
  if (!match) return '';
  const after = match.index + match[0].length;
  const rest = text.slice(after);
  const next = /\r?\n##[ \t]+\S/.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

function bulletsInSection(body: string): string[] {
  return body.split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '));
}

function coreFromBullet(bullet: string): string {
  const symptomM = bullet.match(/—\s+([^*]+?)\*\*/);
  const symptom = symptomM ? symptomM[1]!.trim() : '';
  const prevM = bullet.match(/Prevention:\s*([^.]+)/);
  const prevention = prevM ? prevM[1]!.trim() : '';
  return `${symptom} ${prevention}`;
}

function newProjectLearningsFile(project: string, date: string): string {
  return `---\nupdated: ${date}\nstale_after_days: 30\n---\n# Project Memory - ${project}\n\n> Durable lessons for project ${project}. Project memory is git-ignored and not committed to town.\n`;
}

function rebuildSection(before: string, section: string, bullets: string[], date: string): string {
  const heading = new RegExp(`^##[ \t]+${escapeReForRegExp(section)}[ \t]*\r?$`, 'm');
  const match = heading.exec(before);
  const bulletBlock = bullets.join('\n');
  let tail = '';
  let sectionStart = 0;
  if (match) {
    const after = match.index + match[0].length;
    const rest = before.slice(after);
    const next = /\r?\n##[ \t]+\S/.exec(rest);
    tail = next ? rest.slice(next.index) : '';
    sectionStart = match.index;
  }
  const front = match ? before.slice(0, sectionStart).trimEnd() : before.trimEnd();
  if (match) {
    return `${front}\n## ${section}\n${bulletBlock}\n${tail}`;
  }
  return `${front}\n\n## ${section}\n${bulletBlock}\n`;
}
/** Denylist term hits in `text` (case-insensitive, token boundary). */
function denylistHits(text: string, terms: string[]): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const term of terms) {
    const re = new RegExp(`(?<![A-Za-z0-9_])${escapeReForRegExp(term)}(?![A-Za-z0-9_])`, 'i');
    if (re.test(lower)) hits.push(term);
  }
  return hits;
}

/** Apply a reviewed proposal to town memory (and Tier 3 when requested). Refuses without a writing role. */
export async function applyLearningProposal(opts: ApplyLearningOptions): Promise<ApplyLearningResult> {
  const root = path.resolve(opts.root);
  return withLockAsync(root, LEARNING_LOCK_KEY, () => applyLearningProposalUnlocked(opts, root));
}

async function applyLearningProposalUnlocked(opts: ApplyLearningOptions, root: string): Promise<ApplyLearningResult> {
  assertLearningRole(opts.role);
  const now = opts.now ?? new Date();
  const date = today(now);
  const dryRun = opts.dryRun === true;
  const problems = validateLearningProposal(opts.proposal);
  if (problems.length) throw new LearningError('invalid-proposal', problems.join('; '));

  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const applied: AppliedLearning[] = [];
  const skipped: SkippedLearning[] = [];

  for (const entry of opts.proposal.entries) {
    const prep = (() => {
      const appliedIds = getActiveAppliedIds(root);
      if (appliedIds.has(entry.id)) {
        return { skipReason: 'already applied (ledger)' as const };
      }
      const trigger = redact(entry.trigger ?? '', root);
      const symptom = redact(entry.symptom, root);
      const rootCause = redact(entry.rootCause, root);
      const prevention = redact(entry.prevention, root);
      const verification = redact(entry.verification, root);
      const source = redact(entry.source, root);
      const content = redact(entry.content, root);
      const clean: LearningProposalEntry = {
        ...entry,
        trigger,
        symptom,
        rootCause,
        prevention,
        verification,
        source,
        content,
      };

      const target = classTarget(entry, root, date);
      const targetRelative = toPosix(path.relative(root, target.file));

      // Denylist guard for committed town memory (generic/town classes).
      if (target.isTown) {
        const denyTerms = new Set(collectProjectDenylist(root).terms);
        if (hasStateHome(root)) for (const term of collectProjectDenylist(getHomeDir(root)).terms) denyTerms.add(term);
        const deny = { terms: [...denyTerms] };
        const scanText = `${clean.symptom} ${clean.rootCause} ${clean.prevention} ${clean.verification} ${clean.source}`;
        const hits = denylistHits(scanText, deny.terms);
        if (hits.length > 0) {
          return { skipReason: `denylist hit: ${hits.join(', ')}` as const };
        }
      }

      clean.tags = redactTags(entry.tags, target.project, entry.tier, root);
      const bullet = learningBullet(clean, date);

      let before = '';
      let existingBullets: string[] = [];
      const homeRelative = target.isTown ? 'memory/LEARNINGS.md' : path.join('memory', 'projects', target.project, 'LEARNINGS.md');
      const legacyRelative = target.isTown ? TOWN_LEARNINGS_FILE : path.join('memory', 'projects', target.project, 'LEARNINGS.md');
      const readTarget = resolveStateReadPath(root, homeRelative, legacyRelative);
      if (fs.existsSync(readTarget)) {
        before = fs.readFileSync(readTarget, 'utf8');
      } else if (target.isTown) {
        before = newTownLearningsFile(date);
      } else {
        before = newProjectLearningsFile(target.project, date);
      }

      existingBullets = bulletsInSection(extractSectionBody(before, target.section));

      // Dedupe: token-Jaccard >= 0.85 -> bump seen suffix on match, else append.
      const newTokens = tokenSet(coreFromBullet(bullet));
      let bestIdx = -1;
      let bestJ = 0;
      for (let i = 0; i < existingBullets.length; i++) {
        const j = tokenJaccard(newTokens, tokenSet(coreFromBullet(stripSeenSuffix(existingBullets[i]!))));
        if (j >= 0.85 && j > bestJ) { bestJ = j; bestIdx = i; }
      }
      let duplicate = false;
      if (bestIdx >= 0) {
        duplicate = true;
        const existing = existingBullets[bestIdx]!;
        const core = stripSeenSuffix(existing);
        const s = parseSeenSuffix(existing);
        const n = s ? s.n + 1 : 2;
        existingBullets[bestIdx] = `${core}${makeSeenSuffix(n, date)}`;
      } else {
        existingBullets.push(bullet);
      }

      const next = bumpUpdated(rebuildSection(before, target.section, existingBullets, date), date);

      if (dryRun) {
        return { dryRunResult: { entryId: entry.id, tier: entry.tier, project: target.project, target: targetRelative, memoryId: null, duplicate, class: entry.class ?? 'project' } };
      }

      const backupKey = `${stamp}-${process.pid}-${++backupSeq}`;
      const backup = backupFile(root, target.file, backupKey);
      fs.mkdirSync(path.dirname(target.file), { recursive: true });
      atomicWriteText(target.file, next);

      return {
        clean,
        project: target.project,
        targetRelative,
        backup,
        class: entry.class,
        duplicate,
        before,
        next,
      };
    })();

    if ('skipReason' in prep && prep.skipReason) {
      skipped.push({ entryId: entry.id, reason: prep.skipReason });
      continue;
    }
    if ('dryRunResult' in prep && prep.dryRunResult) {
      applied.push(prep.dryRunResult);
      continue;
    }

    const { clean, project, targetRelative, backup, class: entryClass, duplicate, before, next } = prep;
    let memoryId: string | null = null;
    let note = backup ? `backup:${backup}` : '';
    if (entry.tier === 3) {
      if (opts.agentMemoryStore) {
        try {
          const stored = await opts.agentMemoryStore({
            content: clean.content,
            category: 'learning',
            tags: clean.tags,
          });
          memoryId = stored.id;
          note = [note, `db-memory:${stored.id}`].filter(Boolean).join(' ');
        } catch (err) {
          note = [note, `tier3-store-failed:${err instanceof Error ? err.message : String(err)}`]
            .filter(Boolean)
            .join(' ');
        }
      } else {
        note = [note, 'tier3-store:skipped'].filter(Boolean).join(' ');
      }
    }

    const redactedNote = note ? redact(note, root) : '';
    appendLedger(root, {
      id: `led-${sha256(`${entry.id}:${now.toISOString()}`).slice(0, 12)}`,
      at: now.toISOString(),
      action: 'apply',
      entryId: entry.id,
      tier: entry.tier,
      project,
      target: targetRelative,
      beforeHash: backup ? sha256(before) : null,
      afterHash: sha256(next),
      memoryId,
      source: clean.source,
      confidence: entry.confidence,
      ...(redactedNote ? { note: redactedNote } : {}),
    });

    applied.push({
      entryId: entry.id,
      tier: entry.tier,
      project,
      target: targetRelative,
      memoryId,
      duplicate,
      class: entryClass ?? 'project',
    });
  }

  return { dryRun, applied, skipped };
}

/** Export scope:town agent-memory entries to memory/town/learnings.jsonl (redacted, stable sort by id). */
export async function exportTown(root: string, client?: AgentMemoryClient): Promise<{ exported: number; path: string }> {
  const resolvedRoot = path.resolve(root);
  const outFile = resolveStateWriteTarget(resolvedRoot, 'memory/town/learnings.jsonl', path.join(TOWN_DIR, 'learnings.jsonl'));
  const owned = !client;
  if (!client) client = new AgentMemoryClient({ root: resolvedRoot });
  try {
    const entries = await client.listRecent(10000);
    const townEntries = entries.filter((e) => e.tags.includes('scope:town'));
    townEntries.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
    const lines = townEntries.map((e) => JSON.stringify({ ...e, content: redact(e.content, resolvedRoot) }));
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
    return { exported: townEntries.length, path: toPosix(path.relative(resolvedRoot, outFile)) };
  } finally {
    if (owned) client.close();
  }
}

/** Import memory/town/learnings.jsonl into agent-memory, idempotent by id. */
export async function importTown(root: string, client?: AgentMemoryClient): Promise<{ imported: number; skipped: number }> {
  const resolvedRoot = path.resolve(root);
  const inFile = resolveStateReadPath(resolvedRoot, 'memory/town/learnings.jsonl', path.join(TOWN_DIR, 'learnings.jsonl'));
  if (!fs.existsSync(inFile)) return { imported: 0, skipped: 0 };
  const owned = !client;
  if (!client) client = new AgentMemoryClient({ root: resolvedRoot });
  try {
    const existing = await client.listRecent(10000);
    const existingIds = new Set(existing.map((e) => e.id).filter(Boolean));
    const lines = fs.readFileSync(inFile, 'utf8').split(/\r?\n/).filter(Boolean);
    let imported = 0;
    let skipped = 0;
    for (const line of lines) {
      const entry = JSON.parse(line) as { id: string; content: string; category?: string; tags?: string[] };
      if (existingIds.has(entry.id)) { skipped++; continue; }
      await client.store({ content: entry.content, category: entry.category ?? 'learning', tags: entry.tags ?? [] });
      existingIds.add(entry.id);
      imported++;
    }
    return { imported, skipped };
  } finally {
    if (owned) client.close();
  }
}

/** Persist a reviewed proposal under `memory/learning/pending/`; returns null when nothing new. */
export function writeLearningProposal(root: string, proposal: LearningProposal): string | null {
  const resolvedRoot = path.resolve(root);
  return withLock(resolvedRoot, LEARNING_LOCK_KEY, () => writeLearningProposalUnlocked(resolvedRoot, proposal));
}

function writeLearningProposalUnlocked(root: string, proposal: LearningProposal): string | null {
  const pendingDir = resolveStateWriteTarget(root, 'memory/learning/pending', PENDING_DIR);
  const known = new Set<string>();
  if (fs.existsSync(pendingDir)) {
    for (const entry of fs.readdirSync(pendingDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const existing = JSON.parse(fs.readFileSync(path.join(pendingDir, entry.name), 'utf8')) as LearningProposal;
        for (const item of existing.entries ?? []) known.add(item.id);
      } catch {
        // Ignore unreadable pending files; they are surfaced by `learning status`.
      }
    }
  }
  const fresh = proposal.entries.filter((entry) => !known.has(entry.id));
  if (fresh.length === 0) return null;
  const stamped: LearningProposal = { ...proposal, entries: fresh };
  const stamp = proposal.createdAt.replace(/[:.]/g, '-');
  const file = path.join(pendingDir, `${stamp}.json`);
  atomicWriteJson(file, stamped);
  return toPosix(path.relative(root, file));
}

/** Move a fully applied proposal out of `pending/` so status stops listing it. */
export function archiveLearningProposal(root: string, file: string): string | null {
  const resolvedRoot = path.resolve(root);
  return withLock(resolvedRoot, LEARNING_LOCK_KEY, () => archiveLearningProposalUnlocked(resolvedRoot, file));
}

function archiveLearningProposalUnlocked(root: string, file: string): string | null {
  const absolute = path.resolve(root, file);
  if (!fs.existsSync(absolute)) return null;
  const dir = resolveStateWriteTarget(root, 'memory/learning/applied', APPLIED_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(absolute));
  fs.renameSync(absolute, target);
  return toPosix(path.relative(root, target));
}

/** Move a proposal out of `pending/` without applying it. Kept for audit under `rejected/`. */
export function rejectLearningProposal(root: string, file: string, reason?: string): string {
  const resolvedRoot = path.resolve(root);
  return withLock(resolvedRoot, LEARNING_LOCK_KEY, () => rejectLearningProposalUnlocked(resolvedRoot, file, reason));
}

function rejectLearningProposalUnlocked(root: string, file: string, reason?: string): string {
  const absolute = path.resolve(root, file);
  const pendingDir = path.resolve(resolveStateWriteTarget(root, 'memory/learning/pending', PENDING_DIR));
  if (absolute !== pendingDir && !absolute.startsWith(`${pendingDir}${path.sep}`)) {
    throw new LearningError('invalid-proposal', `Not a pending proposal: ${file}`);
  }
  if (!fs.existsSync(absolute)) throw new LearningError('not-found', `Proposal not found: ${file}`);
  const dir = resolveStateWriteTarget(root, 'memory/learning/rejected', REJECTED_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(absolute));
  fs.renameSync(absolute, target);
  const trimmed = reason?.trim();
  if (trimmed) {
    const redactedReason = redact(trimmed, root);
    fs.writeFileSync(target.replace(/\.json$/i, '.reason.txt'), `${redactedReason}\n`, 'utf8');
  }
  return toPosix(path.relative(root, target));
}

function compensateTier3Rollback(
  root: string,
  target: LearningLedgerEntry,
  rollbackId: string,
  now: Date,
  agentMemoryDelete?: (memoryId: string) => Promise<boolean>,
): void {
  if (!target.memoryId) return;
  const outboxEntry = {
    id: `out-${sha256(`${rollbackId}:${target.memoryId}:${now.toISOString()}`).slice(0, 12)}`,
    at: now.toISOString(),
    action: 'delete' as const,
    memoryId: target.memoryId,
    ledgerId: target.id,
    rollbackId,
    entryId: target.entryId,
    project: target.project,
  };
  if (!agentMemoryDelete) {
    appendOutbox(root, outboxEntry);
    return;
  }
  try {
    void Promise.resolve(agentMemoryDelete(target.memoryId))
      .then((deleted) => {
        if (!deleted) return withLockAsync(root, LEARNING_LOCK_KEY, async () => appendOutbox(root, outboxEntry));
      })
      .catch(() =>
        withLockAsync(root, LEARNING_LOCK_KEY, async () => appendOutbox(root, outboxEntry)),
      );
  } catch {
    appendOutbox(root, outboxEntry);
  }
}

/** Restore a town-memory file from its pre-apply backup. */
export function rollbackLearningEntry(opts: {
  root: string;
  ledgerId: string;
  now?: Date;
  agentMemoryDelete?: (memoryId: string) => Promise<boolean>;
}): { restored: string; ledgerId: string; rollbackId: string } {
  const root = path.resolve(opts.root);
  return withLock(root, LEARNING_LOCK_KEY, () => rollbackLearningEntryUnlocked(root, opts));
}

function rollbackLearningEntryUnlocked(
  root: string,
  opts: {
    root: string;
    ledgerId: string;
    now?: Date;
    agentMemoryDelete?: (memoryId: string) => Promise<boolean>;
  },
): { restored: string; ledgerId: string; rollbackId: string } {
  const now = opts.now ?? new Date();
  const ledger = readLearningLedger(root);
  const target = ledger.find((entry) => entry.id === opts.ledgerId && entry.action === 'apply');
  if (!target) throw new LearningError('not-found', `No applied ledger entry ${opts.ledgerId}`);
  if (!target.target || !target.afterHash) {
    throw new LearningError(
      'unsupported-rollback',
      'This ledger entry has no restorable file. For DB-only writes use agent-memory delete with the stored id.',
    );
  }
  const backupMatch = target.note?.match(/(?:^|\s)backup:(\S+)/);
  const backupNote = backupMatch?.[1] ?? '';
  const targetPath = path.join(root, target.target);
  const rollbackId = `led-${sha256(`rollback:${opts.ledgerId}:${now.toISOString()}`).slice(0, 12)}`;

  // First apply on a project may create the town-memory file with no pre-apply
  // backup. Rollback can safely remove that file when it is still exactly what
  // the apply wrote.
  if (!backupNote && target.beforeHash === null) {
    if (!fs.existsSync(targetPath)) throw new LearningError('target-missing', `Target is missing: ${target.target}`);
    const currentHash = sha256(fs.readFileSync(targetPath, 'utf8'));
    if (currentHash !== target.afterHash) {
      throw new LearningError(
        'drift',
        'Target changed after this learning was applied; refusing to remove it.',
      );
    }
    fs.unlinkSync(targetPath);
    appendLedger(root, {
      id: rollbackId,
      at: now.toISOString(),
      action: 'rollback',
      entryId: target.entryId,
      tier: target.tier,
      project: target.project,
      target: target.target,
      beforeHash: target.afterHash,
      afterHash: sha256(''),
      memoryId: null,
      source: target.source ? redact(target.source, root) : null,
      confidence: null,
      note: redact(`rollback-of:${target.id} created-file-removed`, root),
    });
    compensateTier3Rollback(root, target, rollbackId, now, opts.agentMemoryDelete);
    return { restored: target.target, ledgerId: opts.ledgerId, rollbackId };
  }

  if (!backupNote) throw new LearningError('no-backup', `Ledger entry ${opts.ledgerId} has no backup`);
  const backupPath = path.join(root, backupNote);
  if (!fs.existsSync(backupPath)) throw new LearningError('no-backup', `Backup is missing: ${backupNote}`);
  if (!fs.existsSync(targetPath)) throw new LearningError('target-missing', `Target is missing: ${target.target}`);
  const currentHash = sha256(fs.readFileSync(targetPath, 'utf8'));
  if (currentHash !== target.afterHash) {
    throw new LearningError(
      'drift',
      'Target changed after this learning was applied; refusing to overwrite newer work.',
    );
  }
  fs.copyFileSync(backupPath, targetPath);
  appendLedger(root, {
    id: rollbackId,
    at: now.toISOString(),
    action: 'rollback',
    entryId: target.entryId,
    tier: target.tier,
    project: target.project,
    target: target.target,
    beforeHash: target.afterHash,
    afterHash: sha256(fs.readFileSync(targetPath, 'utf8')),
    memoryId: null,
    source: target.source ? redact(target.source, root) : null,
    confidence: null,
    note: redact(`rollback-of:${target.id}`, root),
  });
  compensateTier3Rollback(root, target, rollbackId, now, opts.agentMemoryDelete);
  return { restored: target.target, ledgerId: opts.ledgerId, rollbackId };
}

/** Summarise pending proposals, ledger state, stale memory, and graph freshness. */
export function learningStatus(root: string, now: Date = new Date()): LearningStatus {
  const pendingDir = resolveStateWriteTarget(root, 'memory/learning/pending', PENDING_DIR);
  const pendingProposals: LearningStatus['pendingProposals'] = [];
  if (fs.existsSync(pendingDir)) {
    for (const entry of fs.readdirSync(pendingDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const file = path.join(pendingDir, entry.name);
      try {
        const proposal = JSON.parse(fs.readFileSync(file, 'utf8')) as LearningProposal;
        pendingProposals.push({
          file: toPosix(path.relative(root, file)),
          createdAt: typeof proposal.createdAt === 'string' ? proposal.createdAt : '',
          entries: Array.isArray(proposal.entries) ? proposal.entries.length : 0,
        });
      } catch {
        pendingProposals.push({ file: toPosix(path.relative(root, file)), createdAt: '', entries: 0 });
      }
    }
  }
  pendingProposals.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const ledger = readLearningLedger(root);
  const applies = ledger.filter((entry) => entry.action === 'apply');

  const staleMemory: LearningStatus['staleMemory'] = [];
  const projectFiles: string[] = [];
  const projectsDir = resolveStateReadPath(root, 'memory/projects', 'memory/projects');
  if (fs.existsSync(projectsDir)) {
    for (const project of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!project.isDirectory() || project.name === '_example') continue;
      for (const name of ['README.md', 'notes.md']) {
        projectFiles.push(path.join(projectsDir, project.name, name));
      }
    }
  }
  const townDir = resolveStateReadPath(root, 'memory/town', TOWN_DIR);
  const homeLearnings = hasStateHome(root) ? resolveStateReadPath(root, 'memory/LEARNINGS.md', TOWN_LEARNINGS_FILE) : null;
  if (fs.existsSync(townDir)) {
    for (const entry of fs.readdirSync(townDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        projectFiles.push(path.join(townDir, entry.name));
      }
    }
  }
  for (const file of projectFiles) {
    if (!fs.existsSync(file)) continue;
    const freshness = checkFreshness(file, 30);
    if (!freshness.stale) continue;
    staleMemory.push({
      path: toPosix(path.relative(root, file)),
      updated: freshness.updated,
      daysSinceUpdate: freshness.daysSinceUpdate,
    });
  }

  const graphFile = resolveStateReadPath(root, 'cache/memory-graph/graph.json', 'memory/graph/graph.json');
  let graph: LearningStatus['graph'] = { exists: false, nodes: 0, edges: 0, generatedAt: null };
  if (fs.existsSync(graphFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(graphFile, 'utf8')) as {
        generatedAt?: string;
        nodes?: unknown[];
        edges?: unknown[];
      };
      graph = {
        exists: true,
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes.length : 0,
        edges: Array.isArray(parsed.edges) ? parsed.edges.length : 0,
        generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : null,
      };
    } catch {
      graph = { exists: true, nodes: 0, edges: 0, generatedAt: null };
    }
  }

  return {
    pendingProposals,
    applied: applies.length,
    rolledBack: ledger.filter((entry) => entry.action === 'rollback').length,
    lastAppliedAt: applies.length ? applies[applies.length - 1]!.at : null,
    staleMemory,
    graph,
  };
}

/** Suggest cleanup targets. Report-only: this never deletes anything. */
export function suggestPrunes(root: string): PruneSuggestion[] {
  const suggestions: PruneSuggestion[] = [];
  const status = learningStatus(root);
  for (const file of status.staleMemory) {
    suggestions.push({
      kind: 'stale-memory',
      target: file.path,
      reason: `stale since ${file.updated ?? 'unknown'} (${file.daysSinceUpdate ?? '?'}d)`,
    });
  }
  const graphFile = resolveStateReadPath(root, 'cache/memory-graph/graph.json', 'memory/graph/graph.json');
  if (fs.existsSync(graphFile)) {
    try {
      const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8')) as {
        nodes?: Array<{ id?: string; kind?: string; title?: string }>;
        edges?: Array<{ from?: string; to?: string }>;
      };
      const connected = new Set<string>();
      for (const edge of graph.edges ?? []) {
        if (edge.from) connected.add(edge.from);
        if (edge.to) connected.add(edge.to);
      }
      for (const node of graph.nodes ?? []) {
        if (!node.id || connected.has(node.id)) continue;
        if (node.kind === 'preference') continue;
        suggestions.push({
          kind: 'isolated-node',
          target: node.id,
          reason: 'no graph edges; review whether this memory is still useful',
        });
      }
    } catch {
      // A corrupt graph is reported by `memory-graph build`, not here.
    }
  }
  return suggestions.sort((a, b) => a.kind.localeCompare(b.kind) || a.target.localeCompare(b.target));
}


/** Merge per-project LEARNINGS.md files (legacy memory/projects/<p>/ and, when a state
 * home is active, <home>/memory/projects/<p>/) into the single town LEARNINGS.md under
 * ## project:<p> sections, without duplicating identical bullets. */
export function consolidate(root: string, now: Date = new Date()): {
  merged: number;
  bullets: number;
  townFile: string;
} {
  const resolvedRoot = path.resolve(root);
  const date = today(now);
  const townFile = resolveStateWriteTarget(resolvedRoot, 'memory/LEARNINGS.md', TOWN_LEARNINGS_FILE);
  const homeDir = getHomeDir(resolvedRoot);

  const sources: Array<{ project: string; file: string }> = [];
  const addProjectDir = (projectsDir: string) => {
    if (!fs.existsSync(projectsDir)) return;
    for (const ent of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === '_example') continue;
      const file = path.join(projectsDir, ent.name, 'LEARNINGS.md');
      if (fs.existsSync(file)) sources.push({ project: ent.name, file });
    }
  };
  addProjectDir(path.join(resolvedRoot, 'memory', 'projects'));
  if (hasStateHome(resolvedRoot)) addProjectDir(path.join(homeDir, 'memory', 'projects'));

  let before = fs.existsSync(townFile)
    ? fs.readFileSync(townFile, 'utf8')
    : newTownLearningsFile(date);
  let merged = 0;
  let bullets = 0;

  for (const src of sources) {
    const text = fs.readFileSync(src.file, 'utf8');
    const body = stripFrontmatter(text);
    const sectionBullets = bulletsInSection(extractSectionBody(body, 'project:' + src.project));
    const bulletsToMerge = sectionBullets.length > 0 ? sectionBullets : bulletsInSection(body);
    if (bulletsToMerge.length === 0) continue;
    merged += 1;

    const existing = bulletsInSection(extractSectionBody(before, 'project:' + src.project));
    const next = [...existing];
    for (const b of bulletsToMerge) {
      const core = coreFromBullet(stripSeenSuffix(b));
      const dup = next.find(
        (nb) => tokenJaccard(tokenSet(coreFromBullet(stripSeenSuffix(nb))), tokenSet(core)) >= 0.85,
      );
      if (!dup) {
        next.push(b);
        bullets += 1;
      }
    }
    before = rebuildSection(before, 'project:' + src.project, next, date);
  }

  fs.mkdirSync(path.dirname(townFile), { recursive: true });
  atomicWriteText(townFile, bumpUpdated(before, date));
  return { merged, bullets, townFile: toPosix(path.relative(resolvedRoot, townFile)) };
}

/** Delete backup directories older than BACKUP_RETENTION_DAYS (30 days). */
export function pruneBackups(root: string, now: Date = new Date()): { pruned: number; kept: number } {
  const resolvedRoot = path.resolve(root);
  const backupRoot = backupDir(resolvedRoot);
  let pruned = 0;
  let kept = 0;
  if (!fs.existsSync(backupRoot)) return { pruned: 0, kept: 0 };
  const cutoff = now.getTime() - BACKUP_RETENTION_DAYS * 24 * 3600 * 1000;
  for (const ent of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(backupRoot, ent.name);
    try {
      const stat = fs.statSync(dir);
      if (stat.mtimeMs < cutoff) {
        fs.rmSync(dir, { recursive: true, force: true });
        pruned += 1;
      } else {
        kept += 1;
      }
    } catch {
      kept += 1;
    }
  }
  return { pruned, kept };
}
function stripFrontmatter(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();
}
