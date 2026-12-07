#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteText, getRootDir, normalizePathForCompare } from './common.js';
import { withLock } from './lib/state-store.js';

export interface TownEvent {
  ts: string;
  type: string;
  actor: string;
  state: 'ok' | 'warn' | 'fail' | 'info';
  detail: string;
  source?: string;
  meta?: Record<string, unknown>;
}

export interface EventLogCheck {
  ok: boolean;
  path: string;
  exists: boolean;
  events: number;
  corruptLines: number;
  bytes: number;
  lastTs: string | null;
  stale: boolean;
  oversize: boolean;
  detail: string;
}

const DEFAULT_LOG = 'temp/events.jsonl';
const MAX_BYTES_WARN = 5 * 1024 * 1024;
const STALE_DAYS_WARN = 14;

export function getEventLogPath(root: string): string {
  return path.join(root, DEFAULT_LOG);
}

// Locked append-only JSONL write; read/check skip corrupt JSONL lines tolerantly.
export function appendEvent(root: string, event: Omit<TownEvent, 'ts'> & { ts?: string }): TownEvent {
  const logPath = getEventLogPath(root);
  const full: TownEvent = {
    ts: event.ts || new Date().toISOString(),
    type: event.type,
    actor: event.actor,
    state: event.state,
    detail: event.detail,
    ...(event.source ? { source: event.source } : {}),
    ...(event.meta ? { meta: event.meta } : {}),
  };
  withLock(root, 'event-log', () => {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${JSON.stringify(full)}\n`, 'utf8');
  });
  return full;
}

export function readEvents(root: string, limit = 50): { events: TownEvent[]; corruptLines: number } {
  const logPath = getEventLogPath(root);
  if (!fs.existsSync(logPath)) return { events: [], corruptLines: 0 };
  const raw = fs.readFileSync(logPath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const events: TownEvent[] = [];
  let corruptLines = 0;
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') events.push(parsed as TownEvent);
      else corruptLines++;
    } catch {
      corruptLines++;
    }
  }
  return { events: events.slice(-limit), corruptLines };
}

export interface EventFilter {
  type?: string;
  actor?: string;
  state?: TownEvent['state'];
  taskId?: string;
  since?: string;
  until?: string;
  limit?: number;
}

export function queryEvents(
  root: string,
  filter: EventFilter = {},
): { events: TownEvent[]; corruptLines: number } {
  const { events, corruptLines } = readEvents(root, Number.MAX_SAFE_INTEGER);
  const sinceMs = filter.since ? Date.parse(filter.since) : NaN;
  const untilMs = filter.until ? Date.parse(filter.until) : NaN;

  const filtered = events.filter((ev) => {
    if (filter.type && ev.type !== filter.type) return false;
    if (filter.actor && ev.actor !== filter.actor) return false;
    if (filter.state && ev.state !== filter.state) return false;
    if (filter.taskId && ev.meta?.taskId !== filter.taskId) return false;
    if (Number.isFinite(sinceMs)) {
      const ts = Date.parse(ev.ts);
      if (!Number.isFinite(ts) || ts < sinceMs) return false;
    }
    if (Number.isFinite(untilMs)) {
      const ts = Date.parse(ev.ts);
      if (!Number.isFinite(ts) || ts > untilMs) return false;
    }
    return true;
  });

  const limit = filter.limit ?? filtered.length;
  return { events: limit > 0 ? filtered.slice(-limit) : [], corruptLines };
}

export function rotateEventLog(root: string): string | null {
  const logPath = getEventLogPath(root);
  return withLock(root, 'event-log', () => {
    if (!fs.existsSync(logPath)) return null;
    let rotated = `${logPath}.${Date.now()}.bak`;
    if (fs.existsSync(rotated)) {
      rotated = `${logPath}.${Date.now()}-${Math.random().toString(16).slice(2, 6)}.bak`;
    }
    fs.renameSync(logPath, rotated);
    return rotated;
  });
}

export function checkEventLog(root: string): EventLogCheck {
  const logPath = getEventLogPath(root);
  if (!fs.existsSync(logPath)) {
    return { ok: true, path: logPath, exists: false, events: 0, corruptLines: 0, bytes: 0, lastTs: null, stale: false, oversize: false, detail: 'no event log yet (not-run until first event)' };
  }
  const stat = fs.statSync(logPath);
  const { events, corruptLines } = readEvents(root, Number.MAX_SAFE_INTEGER);
  const last = events.length ? events[events.length - 1]?.ts ?? null : null;
  const lastMs = last ? Date.parse(last) : NaN;
  const stale = Number.isFinite(lastMs) ? (Date.now() - lastMs) > STALE_DAYS_WARN * 24 * 3600 * 1000 : false;
  const oversize = stat.size > MAX_BYTES_WARN;
  const ok = corruptLines === 0 && !oversize;
  const parts = [`${events.length} event(s)`];
  if (corruptLines) parts.push(`${corruptLines} corrupt line(s)`);
  if (oversize) parts.push(`oversize ${(stat.size / 1024 / 1024).toFixed(1)}MB`);
  if (stale) parts.push(`stale (last ${last})`);
  return { ok, path: logPath, exists: true, events: events.length, corruptLines, bytes: stat.size, lastTs: last, stale, oversize, detail: parts.join(', ') };
}

function parseArgs(argv: string[]) {
  const args: any = { json: false, check: false, append: false, tail: 0, rotate: false, yes: false, type: '', actor: 'cli', state: 'info', detail: '', source: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--check') args.check = true;
    else if (a === '--append') args.append = true;
    else if (a === '--rotate') args.rotate = true;
    else if (a === '--yes') args.yes = true;
    else if (a === '--tail' && i + 1 < argv.length) args.tail = Number(argv[++i] || 20);
    else if (a === '--type' && i + 1 < argv.length) args.type = argv[++i];
    else if (a === '--actor' && i + 1 < argv.length) args.actor = argv[++i];
    else if (a === '--state' && i + 1 < argv.length) args.state = argv[++i];
    else if (a === '--detail' && i + 1 < argv.length) args.detail = argv[++i];
    else if (a === '--source' && i + 1 < argv.length) args.source = argv[++i];
  }
  return args;
}

const isCli = process.argv[1] && normalizePathForCompare(path.resolve(process.argv[1])) === normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));
if (isCli) {
  const root = getRootDir(import.meta.url);
  const args = parseArgs(process.argv.slice(2));
  const logPath = getEventLogPath(root);

  if (args.rotate) {
    if (!args.yes) {
      console.error('[event-log] Refusing rotate without --yes');
      process.exit(2);
    }
    const rotated = rotateEventLog(root);
    if (rotated) {
      console.log(`[event-log] Rotated to ${rotated}`);
    } else {
      console.log('[event-log] No log to rotate');
    }
    process.exit(0);
  }

  if (args.append) {
    if (!args.type || !args.detail) {
      console.error('[event-log] --append requires --type and --detail');
      process.exit(2);
    }
    const ev = appendEvent(root, { type: args.type, actor: args.actor, state: args.state, detail: args.detail, source: args.source || undefined });
    if (args.json) console.log(JSON.stringify(ev, null, 2));
    else console.log(`[event-log] appended ${ev.type} ${ev.state} ${ev.ts}`);
    process.exit(0);
  }

  if (args.tail > 0) {
    const { events, corruptLines } = readEvents(root, args.tail);
    if (args.json) console.log(JSON.stringify({ events, corruptLines }, null, 2));
    else for (const e of events) console.log(`${e.ts} [${e.state}] ${e.type} - ${e.detail}`);
    process.exit(0);
  }

  const report = checkEventLog(root);
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.log(`[event-log] ${report.ok ? 'OK' : 'WARN'} ${report.detail}`);
  process.exit(report.ok ? 0 : 1);
}
