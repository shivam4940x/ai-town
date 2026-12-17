#!/usr/bin/env bun
// SQLite state store for the ai-town watchdog. Framework-free and testable.

import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'bun:sqlite';

export const ACTIVE_STATUSES = Object.freeze(['running', 'blocked'] as const);
export type TaskStatus = (typeof ACTIVE_STATUSES)[number]
  | 'done'
  | 'failed_check'
  | 'stalled'
  | 'orphaned'
  | 'acked';

export const TASK_STATUSES = Object.freeze([
  ...ACTIVE_STATUSES,
  'done',
  'failed_check',
  'stalled',
  'orphaned',
  'acked',
] as const satisfies readonly TaskStatus[]);

const STATUS_SET: ReadonlySet<string> = new Set(TASK_STATUSES);

export interface TaskRow {
  task_id: string;
  worker_addr: string;
  master_addr: string;
  artifact_path: string | null;
  status: TaskStatus;
  last_hc_state: string | null;
  last_event_at: number;
  idle_timeout_s: number;
  hard_deadline_at: number | null;
  nudge_count: number;
  last_summary: string | null;
  created_at: number;
  updated_at: number;
}

export interface AlertRow {
  alert_key: string;
  task_id: string;
  kind: string;
  sent_at: number;
}

export interface RegisterTaskInput {
  task_id: string;
  worker_addr: string;
  master_addr: string;
  artifact_path?: string | null;
  idle_timeout_s?: number;
  hard_deadline_at?: number | string | null;
  last_summary?: string | null;
  summary?: string | null;
  last_event_at?: number;
}

export interface TouchPatch {
  last_hc_state?: string | null;
  last_event_at?: number;
  last_summary?: string | null;
}

export type OrphanedTask = Pick<TaskRow, 'task_id' | 'worker_addr' | 'master_addr'> & {
  status: 'orphaned';
};

function assertStatus(status: string): TaskStatus {
  if (!STATUS_SET.has(status)) throw new Error(`Invalid watchdog task status "${status}"`);
  return status as TaskStatus;
}

/** Accept epoch milliseconds, a numeric string, or an ISO date string; null when absent/invalid. */
export function toEpochMs(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^-?\d+$/.test(text)) {
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : null;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Open (creating if needed) the watchdog database and apply the required pragmas/schema. */
export function openWatchdogDb(dbPath: string): Database {
  const resolved = String(dbPath);
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(resolved)), { recursive: true });
  }

  const db = new Database(resolved, { create: true, strict: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 3000;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      task_id TEXT PRIMARY KEY,
      worker_addr TEXT NOT NULL,
      master_addr TEXT NOT NULL,
      artifact_path TEXT,
      status TEXT NOT NULL DEFAULT 'running'
        CHECK (status IN ('running','blocked','done','failed_check','stalled','orphaned','acked')),
      last_hc_state TEXT,
      last_event_at INTEGER NOT NULL,
      idle_timeout_s INTEGER NOT NULL DEFAULT 180,
      hard_deadline_at INTEGER,
      nudge_count INTEGER NOT NULL DEFAULT 0,
      last_summary TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS alerts (
      alert_key TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      sent_at INTEGER NOT NULL
    );
  `);

  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_alerts_task ON alerts(task_id);');

  return db;
}

/**
 * Insert or update a task. Re-registration restarts it: status='running', nudge_count=0,
 * last_hc_state cleared, and the supplied worker/master/artifact/deadline refreshed.
 */
export function registerTask(
  db: Database,
  task: RegisterTaskInput,
  now = Date.now(),
): TaskRow {
  const taskId = String(task?.task_id ?? '').trim();
  if (!taskId) throw new Error('registerTask requires task_id');

  const workerAddr = String(task?.worker_addr ?? '').trim();
  const masterAddr = String(task?.master_addr ?? '').trim();
  if (!workerAddr || !masterAddr) throw new Error('registerTask requires worker_addr and master_addr');

  const idleTimeoutS = Number(task?.idle_timeout_s ?? 180);
  const lastEventAt = Number(task?.last_event_at ?? now);
  const deadline = toEpochMs(task?.hard_deadline_at ?? null);
  const summary = task?.last_summary ?? task?.summary ?? null;

  db.prepare(`
    INSERT INTO tasks (
      task_id, worker_addr, master_addr, artifact_path, status, last_hc_state,
      last_event_at, idle_timeout_s, hard_deadline_at, nudge_count, last_summary,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'running', NULL, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(task_id) DO UPDATE SET
      worker_addr = excluded.worker_addr,
      master_addr = excluded.master_addr,
      artifact_path = excluded.artifact_path,
      status = 'running',
      last_hc_state = NULL,
      last_event_at = excluded.last_event_at,
      idle_timeout_s = excluded.idle_timeout_s,
      hard_deadline_at = excluded.hard_deadline_at,
      nudge_count = 0,
      last_summary = excluded.last_summary,
      updated_at = excluded.updated_at
  `).run(
    taskId,
    workerAddr,
    masterAddr,
    task?.artifact_path ? String(task.artifact_path) : null,
    lastEventAt,
    Number.isFinite(idleTimeoutS) && idleTimeoutS > 0 ? Math.floor(idleTimeoutS) : 180,
    deadline,
    summary,
    now,
    now,
  );

  return db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(taskId) as TaskRow;
}

export function getTask(db: Database, taskId: string): TaskRow | null {
  return (db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(String(taskId)) as TaskRow) ?? null;
}

/** Checkpoint the WAL, then explicitly close (the spec's close(true)). */
export function closeWatchdogDb(db: Database): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Checkpoint is best-effort; close still runs.
  }
  try {
    db.close(true);
  } catch {
    // Bun on Windows can report a transient WAL lock here; plain close releases the handle.
    db.close();
  }
}

/** Active tasks are still running or blocked; everything else is terminal/closed. */
export function listActiveTasks(db: Database): TaskRow[] {
  return db.prepare(
    `SELECT * FROM tasks
     WHERE status IN ('running','blocked')
     ORDER BY created_at ASC, task_id ASC`,
  ).all() as TaskRow[];
}

/** Touch only the supplied fields; last_event_at is deliberately not refreshed by reconciles. */
export function touchTask(
  db: Database,
  taskId: string,
  patch: TouchPatch = {},
  now = Date.now(),
): TaskRow | null {
  const fields: string[] = [];
  const values: Array<string | number | null> = [];
  for (const key of ['last_hc_state', 'last_event_at', 'last_summary'] as const) {
    if (patch[key] === undefined) continue;
    fields.push(`${key} = ?`);
    values.push(patch[key]);
  }
  fields.push('updated_at = ?');
  values.push(now, String(taskId));
  db.prepare(`UPDATE tasks SET ${fields.join(', ')} WHERE task_id = ?`).run(...values);
  return getTask(db, taskId);
}

export function setTaskStatus(
  db: Database,
  taskId: string,
  status: TaskStatus,
  now = Date.now(),
): TaskRow | null {
  db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE task_id = ?').run(
    assertStatus(status),
    now,
    String(taskId),
  );
  return getTask(db, taskId);
}

export function incrementNudge(db: Database, taskId: string, now = Date.now()): number {
  db.prepare('UPDATE tasks SET nudge_count = nudge_count + 1, updated_at = ? WHERE task_id = ?').run(
    now,
    String(taskId),
  );
  return getTask(db, taskId)?.nudge_count ?? 0;
}

export function hasAlert(db: Database, alertKey: string): boolean {
  const row = db.prepare('SELECT 1 FROM alerts WHERE alert_key = ?').get(String(alertKey));
  return Boolean(row);
}

/** Insert an alert unless its key already exists. Returns true when newly inserted. */
export function recordAlert(
  db: Database,
  alertKey: string,
  taskId: string,
  kind: string,
  now = Date.now(),
): boolean {
  const info = db
    .prepare('INSERT OR IGNORE INTO alerts (alert_key, task_id, kind, sent_at) VALUES (?, ?, ?, ?)')
    .run(String(alertKey), String(taskId), String(kind), now);
  return Number(info.changes) > 0;
}

/**
 * Mark active tasks whose worker is absent from a successful live listing as orphaned.
 * Callers must only do this after `hc ls --json` succeeded.
 */
export function sweepOrphansOnStartup(
  db: Database,
  liveAddresses: string[],
  now = Date.now(),
): OrphanedTask[] {
  const live = new Set((liveAddresses ?? []).map((address) => String(address)));
  const rows = db.prepare(
    "SELECT task_id, worker_addr, master_addr FROM tasks WHERE status IN ('running','blocked')",
  ).all() as Array<Pick<TaskRow, 'task_id' | 'worker_addr' | 'master_addr'>>;
  const update = db.prepare("UPDATE tasks SET status = 'orphaned', updated_at = ? WHERE task_id = ?");
  const orphaned: OrphanedTask[] = [];
  for (const row of rows) {
    if (live.has(String(row.worker_addr))) continue;
    update.run(now, row.task_id);
    orphaned.push({
      task_id: row.task_id,
      worker_addr: row.worker_addr,
      master_addr: row.master_addr,
      status: 'orphaned',
    });
  }
  return orphaned;
}