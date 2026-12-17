#!/usr/bin/env bun
// Quiet watchdog for delegated herdr-core workers: SQLite state, hc event stream,
// periodic reconcile backstop, and one compact master alert per real outcome/stall.
// Zero LLM calls: this only reads hc state and sends short notifications.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from 'bun:sqlite';
import {
  hasAlert,
  incrementNudge,
  listActiveTasks,
  openWatchdogDb,
  recordAlert,
  registerTask,
  setTaskStatus,
  sweepOrphansOnStartup,
  toEpochMs,
  touchTask,
  closeWatchdogDb,
  type AlertRow,
  type TaskRow,
  type TaskStatus,
} from '../lib/watchdog-store.js';

const DEFAULT_IDLE_TIMEOUT_S = 180;
const STARTUP_GRACE_MS = 20_000;
const DEFAULT_HC_TIMEOUT_MS = 5000;
const MAX_BACKOFF_MS = 15000;
const MIN_BACKOFF_MS = 2000;

export type AlertKind = 'BLOCKED' | 'FAILED_CHECK' | 'DONE' | 'STALLED' | 'ORPHANED';

export interface HcStatus {
  state: string;
  [key: string]: unknown;
}

export interface HcTerminal {
  address: string;
  state: string;
  status: HcStatus | null;
  exit_code: number | null;
  reason: string | null;
  [key: string]: unknown;
}

export interface WatchdogTask {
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
  created_at?: number;
}

export type EvaluateResult =
  | { action: 'none'; kind: null; status: TaskStatus; summary: string; stateKey: string }
  | {
      action: 'nudge';
      kind: 'NUDGE';
      status: TaskStatus;
      summary: string;
      stateKey: string;
      nudgeMessage: string;
    }
  | {
      action: 'alert';
      kind: AlertKind;
      status: TaskStatus;
      summary: string;
      stateKey: string;
    };

export interface SendResult {
  ok: boolean;
  output?: string;
  error?: string;
}

export type ListLiveResult =
  | { ok: true; terminals: HcTerminal[] }
  | { ok: false; error: string };

export type GetTerminalResult =
  | { ok: true; terminal: HcTerminal }
  | { ok: false; kind: 'not_found' | 'unavailable'; error: string };

export interface HcDeps {
  hcPath: string;
  listLive(): Promise<ListLiveResult>;
  getTerminal(address: string): Promise<GetTerminalResult>;
  sendMaster(target: string, text: string): Promise<SendResult>;
  sendWorker(target: string, text: string): Promise<SendResult>;
  artifactOk(artifactPath: string): boolean | Promise<boolean>;
}

export interface NotifyResult {
  sent: boolean;
  duplicate?: boolean;
  reason?: string;
  alert_key: string;
  status?: TaskStatus;
  error?: string | undefined;
}

export interface ReconcileAction {
  task_id: string;
  action: string;
  kind?: AlertKind | 'NUDGE' | null;
  status?: TaskStatus;
  summary?: string;
  state_key?: string;
  sent?: boolean;
  duplicate?: boolean;
  reason?: string;
  alert_key?: string;
  notified?: NotifyResult;
}

export type ReconcileResult =
  | { ok: true; actions: ReconcileAction[] }
  | { ok: false; reason: string; actions: [] };

function firstLine(text: string | null | undefined): string {
  const value = String(text ?? '').trim();
  if (!value) return '';
  return value.split(/\r?\n/)[0]!;
}

function parseJson(text: string | null | undefined): unknown {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function compact(text: unknown, max = 500): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

async function runHc(
  hcPath: string,
  args: string[],
  options: { timeoutMs?: number | undefined; cwd?: string | undefined } = {},
): Promise<{ status: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_HC_TIMEOUT_MS;
  const proc = Bun.spawn([hcPath, ...args], {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // Already exited.
    }
  }, timeoutMs);

  try {
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { status: code, stdout, stderr, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

/** Resolve hc once, honoring HC and common install locations. */
export function resolveHc(): string {
  if (process.env.HC) return process.env.HC;
  return Bun.which('hc') ?? Bun.which('hc.exe') ?? 'hc';
}

/**
 * Injectable hc boundary. Tests replace these; the CLI uses the real implementation.
 * listLive/getTerminal/sendMaster/sendWorker return result objects instead of throwing.
 */
export function createHcDeps(options: { hcPath?: string | undefined; timeoutMs?: number | undefined; cwd?: string | undefined } = {}): HcDeps {
  const bin = options.hcPath ?? process.env.HC ?? resolveHc();
  const timeoutMs = options.timeoutMs ?? DEFAULT_HC_TIMEOUT_MS;

  async function listLive(): Promise<ListLiveResult> {
    const result = await runHc(bin, ['ls', '--json'], { timeoutMs, cwd: options.cwd });
    if (result.timedOut || result.status !== 0) {
      return {
        ok: false,
        error: firstLine(result.stderr) || firstLine(result.stdout) || `hc ls exited ${result.status}`,
      };
    }
    const parsed = parseJson(result.stdout) as { terminals?: HcTerminal[] } | HcTerminal[] | null;
    const terminals = Array.isArray(parsed) ? parsed : parsed?.terminals;
    if (!Array.isArray(terminals)) return { ok: false, error: 'hc ls returned no terminals array' };
    return { ok: true, terminals };
  }

  async function getTerminal(address: string): Promise<GetTerminalResult> {
    const result = await runHc(bin, ['get', String(address), '--json'], { timeoutMs, cwd: options.cwd });
    if (result.status === 0) {
      const parsed = parseJson(result.stdout) as HcTerminal | null;
      if (parsed && parsed.address) return { ok: true, terminal: parsed };
    }
    const error = (parseJson(result.stderr) ?? parseJson(result.stdout)) as
      | { error?: { kind?: string; message?: string } }
      | null;
    const kind = error?.error?.kind;
    if (kind === 'not_found') {
      return {
        ok: false,
        kind: 'not_found',
        error: error?.error?.message ?? `no terminal ${address}`,
      };
    }
    return {
      ok: false,
      kind: 'unavailable',
      error:
        firstLine(result.stderr) ||
        firstLine(result.stdout) ||
        `hc get exited ${result.status}`,
    };
  }

  async function send(target: string, text: string): Promise<SendResult> {
    const result = await runHc(bin, ['send', '--json', String(target), String(text)], {
      timeoutMs: timeoutMs + 2000,
      cwd: options.cwd,
    });
    if (result.status === 0) return { ok: true, output: result.stdout };
    return {
      ok: false,
      error: firstLine(result.stderr) || firstLine(result.stdout) || `hc send exited ${result.status}`,
    };
  }

  return {
    hcPath: bin,
    listLive,
    getTerminal,
    sendMaster: send,
    sendWorker: send,
    artifactOk: defaultArtifactOk,
  };
}

/** Default artifact check: regular file with at least one byte. */
export function defaultArtifactOk(artifactPath: string | null | undefined): boolean {
  if (!artifactPath) return false;
  try {
    const stat = fs.statSync(String(artifactPath));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Pure evaluator. `snap` is a terminal object from hc ls/get (address, state, status, exit_code,
 * reason). `artifactOk` is true/false/null; null means "no artifact_path configured".
 * Returns an action: none, nudge (worker), or alert (master).
 */
export function evaluateTask(
  task: WatchdogTask,
  snap: HcTerminal,
  now: number,
  artifactOk: boolean | null,
): EvaluateResult {
  const statusState = snap.status?.state ?? null;
  const exited =
    snap.state === 'finished' || snap.exit_code !== null || snap.reason !== null;
  const hasArtifact = Boolean(task.artifact_path);
  const nudgeCount = Number(task.nudge_count ?? 0);
  const stateKey = `${snap.state ?? 'unknown'}:${statusState ?? 'null'}${exited ? ':exited' : ''}`;

  const alert = (kind: AlertKind, status: TaskStatus, summary: string): EvaluateResult => ({
    action: 'alert',
    kind,
    status,
    summary: compact(summary),
    stateKey,
  });

  const nudge = (summary: string): EvaluateResult => ({
    action: 'nudge',
    kind: 'NUDGE',
    status: task.status,
    summary: compact(summary),
    stateKey,
    nudgeMessage: compact(
      `[WATCHDOG NUDGE] ${task.task_id} (${task.worker_addr}): ${summary} Please produce the artifact and finish.`,
      900,
    ),
  });

  if (statusState === 'blocked') return alert('BLOCKED', 'blocked', 'worker status blocked');
  if (statusState === 'error') return alert('FAILED_CHECK', 'failed_check', 'worker status error');

  // A freshly registered worker can show a transient exit/reason snapshot before it
  // starts. Give it a short grace so we do not alert on a startup race.
  const startupAge = now - Number(task.created_at ?? 0);
  const inStartupGrace = startupAge >= 0 && startupAge < STARTUP_GRACE_MS;

  if (statusState === 'done' || exited) {
    if (!hasArtifact) {
      if (statusState === 'done') return alert('DONE', 'done', 'worker done');
      if (inStartupGrace) return { action: 'none', kind: null, status: task.status, summary: '', stateKey };
      return alert('FAILED_CHECK', 'failed_check', 'worker exited without done');
    }
    if (artifactOk === true) return alert('DONE', 'done', 'artifact present');
    if (!exited && nudgeCount < 1 && !inStartupGrace) {
      return nudge(`artifact missing or empty: ${task.artifact_path}`);
    }
    if (inStartupGrace) return { action: 'none', kind: null, status: task.status, summary: '', stateKey };
    return alert('FAILED_CHECK', 'failed_check', `artifact missing or empty: ${task.artifact_path}`);
  }

  // Silent agent / Windows status null: a non-empty artifact is the strongest done signal.
  if (hasArtifact && artifactOk === true) return alert('DONE', 'done', 'artifact present');

  if (
    task.hard_deadline_at !== null &&
    task.hard_deadline_at !== undefined &&
    now >= Number(task.hard_deadline_at)
  ) {
    return alert('STALLED', 'stalled', 'hard deadline passed');
  }

  const idleMs =
    (Number(task.idle_timeout_s ?? DEFAULT_IDLE_TIMEOUT_S) || DEFAULT_IDLE_TIMEOUT_S) * 1000;
  const lastEvent = Number(task.last_event_at ?? now);
  if (now - lastEvent >= idleMs) {
    const idleS = Math.max(1, Math.round(idleMs / 1000));
    return alert('STALLED', 'stalled', `no hc activity for ${idleS}s`);
  }

  return { action: 'none', kind: null, status: task.status, summary: '', stateKey };
}

/**
 * Send one compact alert to the master, but only after verifying the master is live and not
 * blocked. On any failure nothing is recorded and the task status is left unchanged so the
 * next sweep retries. On success, record the alert key and finalize the task status.
 */
export async function notifyMaster(
  db: Database,
  task: Pick<TaskRow, 'task_id' | 'worker_addr' | 'master_addr'>,
  result: Extract<EvaluateResult, { action: 'alert' }>,
  now: number,
  deps: Partial<HcDeps> = {},
): Promise<NotifyResult> {
  const hc = createHcDeps();
  const d = { ...hc, ...deps } as HcDeps;
  const alertKey = `${task.task_id}:${result.kind}`;

  if (hasAlert(db, alertKey)) {
    return { sent: false, duplicate: true, alert_key: alertKey };
  }

  const master = await d.getTerminal(String(task.master_addr));
  if (!master.ok) {
    return { sent: false, reason: 'master_unreachable', alert_key: alertKey };
  }
  const masterTerminal = master.terminal;
  if (!masterTerminal || masterTerminal.state === 'finished') {
    return { sent: false, reason: 'master_unreachable', alert_key: alertKey };
  }
  if (masterTerminal.status?.state === 'blocked') {
    return { sent: false, reason: 'master_blocked', alert_key: alertKey };
  }
  if (hasAlert(db, alertKey)) {
    return { sent: false, duplicate: true, alert_key: alertKey };
  }
  const message = compact(
    `[WATCHDOG ${result.kind}] ${task.task_id} (${task.worker_addr}): ${result.summary}`,
    1000,
  );
  const sent = await d.sendMaster(String(task.master_addr), message);
  if (!sent.ok) {
    return {
      sent: false,
      reason: 'send_failed',
      alert_key: alertKey,
      error: sent.error,
    };
  }

  recordAlert(db, alertKey, task.task_id, result.kind, now);
  setTaskStatus(db, task.task_id, result.status, now);
  return { sent: true, alert_key: alertKey, status: result.status };
}

/**
 * One reconciliation pass. Requires a successful hc listing; never marks orphans on a
 * transient daemon error. Missing workers are confirmed with hc get before orphaning.
 */
export async function reconcileOnce(
  db: Database,
  now: number,
  deps: Partial<HcDeps> = {},
): Promise<ReconcileResult> {
  const hc = createHcDeps();
  const d = { ...hc, ...deps } as HcDeps;

  const liveResult = await d.listLive();
  if (!liveResult.ok) {
    return { ok: false, reason: 'hc_unreachable', actions: [] };
  }

  const live = new Map((liveResult.terminals ?? []).map((terminal) => [String(terminal.address), terminal]));
  const actions: ReconcileAction[] = [];

  for (const task of listActiveTasks(db)) {
    let snap = live.get(String(task.worker_addr));

    if (!snap) {
      const got = await d.getTerminal(String(task.worker_addr));
      if (got.ok) {
        snap = got.terminal;
      } else if (got.kind === 'not_found') {
        const result: Extract<EvaluateResult, { action: 'alert' }> = {
          action: 'alert',
          kind: 'ORPHANED',
          status: 'orphaned',
          summary: 'worker terminal not found',
          stateKey: 'missing',
        };
        const notified = await notifyMaster(db, task, result, now, d);
        actions.push({ task_id: task.task_id, ...result, notified });
        continue;
      } else {
        actions.push({ task_id: task.task_id, action: 'skip', reason: 'hc_unavailable' });
        continue;
      }
    }

    const artifactOk = task.artifact_path ? await d.artifactOk(task.artifact_path) : null;
    const result = evaluateTask(task, snap, now, artifactOk);

    if (result.action === 'none') {
      if (task.last_hc_state !== result.stateKey) {
        touchTask(db, task.task_id, { last_hc_state: result.stateKey }, now);
      }
      actions.push({ task_id: task.task_id, action: 'none', state_key: result.stateKey });
      continue;
    }

    if (result.action === 'nudge') {
      const sent = await d.sendWorker(String(task.worker_addr), result.nudgeMessage);
      if (sent.ok) {
        incrementNudge(db, task.task_id, now);
        touchTask(db, task.task_id, {
          last_hc_state: result.stateKey,
          last_summary: result.summary,
        });
        actions.push({ task_id: task.task_id, action: 'nudge', sent: true, state_key: result.stateKey });
      } else {
        actions.push({
          task_id: task.task_id,
          action: 'nudge',
          sent: false,
          reason: 'send_failed',
          state_key: result.stateKey,
        });
      }
      continue;
    }

    const notified = await notifyMaster(db, task, result, now, d);
    actions.push({ task_id: task.task_id, ...result, notified });
  }

  return { ok: true, actions };
}

/**
 * Parse one hc events --json line. Supports the initial snapshot
 * ({channel, seq, terminals}) and JSON-RPC event notifications
 * ({jsonrpc, method:'event', params:{data, seq, terminal, type}}).
 * Returns a descriptor and advances tracker.lastSeq for non-stale events.
 */
export type ParsedEvent =
  | { ok: true; kind: 'snapshot'; seq: number; terminals: HcTerminal[] }
  | { ok: true; kind: 'missed'; seq: number; terminals: HcTerminal[] }
  | {
      ok: true;
      kind: 'event';
      seq: number;
      terminal: string | null;
      type: string | null;
      data: HcTerminal | null;
    }
  | { ok: true; kind: 'stale'; seq: number }
  | { ok: true; kind: 'unknown' }
  | { ok: false; reason: string };

export function parseEventLine(
  line: string,
  tracker: { lastSeq: number } = { lastSeq: 0 },
): ParsedEvent {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  if (!msg || typeof msg !== 'object') return { ok: false, reason: 'invalid_json' };
  const record = msg as Record<string, unknown>;

  if (Array.isArray(record.terminals) && Number.isFinite(record.seq)) {
    tracker.lastSeq = Math.max(tracker.lastSeq, Number(record.seq));
    return {
      ok: true,
      kind: 'snapshot',
      seq: Number(record.seq),
      terminals: record.terminals as HcTerminal[],
    };
  }

  if (record.missed) {
    const seq = Number(record.seq ?? record.toSeq ?? (record.data as { seq?: number } | undefined)?.seq ?? 0);
    if (seq > tracker.lastSeq) tracker.lastSeq = seq;
    return {
      ok: true,
      kind: 'missed',
      seq,
      terminals: Array.isArray(record.terminals) ? (record.terminals as HcTerminal[]) : [],
    };
  }

  if (record.method === 'event') {
    const params = (record.params ?? {}) as {
      seq?: number;
      terminal?: string;
      type?: string;
      data?: HcTerminal | null;
    };
    const seq = Number(params.seq ?? 0);
    if (seq > 0 && seq <= tracker.lastSeq) return { ok: true, kind: 'stale', seq };
    if (seq > 0) tracker.lastSeq = seq;
    const data = params.data ?? null;
    return {
      ok: true,
      kind: 'event',
      seq,
      terminal: params.terminal ?? data?.address ?? null,
      type: params.type ?? null,
      data,
    };
  }

  return { ok: true, kind: 'unknown' };
}

export function touchActiveWorkers(
  db: Database,
  addresses: string[],
  now = Date.now(),
): number {
  const wanted = new Set(addresses.map((address) => String(address)));
  let count = 0;
  for (const task of listActiveTasks(db)) {
    if (!wanted.has(String(task.worker_addr))) continue;
    touchTask(db, task.task_id, { last_event_at: now }, now);
    count += 1;
  }
  return count;
}

function pumpEvents(
  proc: any,
  handleLine: (line: string) => void,
): Promise<void> {
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) handleLine(line);
        }
      }
    } finally {
      const rest = buffer.trim();
      if (rest) handleLine(rest);
    }
  })();
}

export interface WatchdogHandle {
  stop(): void;
  sweep(): Promise<void>;
  readonly lastSeq: number;
}

export interface StartWatchdogOptions {
  db: Database;
  deps?: Partial<HcDeps>;
  intervalMs?: number;
  logger?: (message: string) => void;
  onAction?: (result: ReconcileResult) => void | Promise<void>;
}

/**
 * Start the dual-trigger daemon: hc events stream plus a periodic reconcile backstop.
 * Returns a handle with stop()/sweep(); the caller owns the open database handle.
 */
export function startWatchdog(options: StartWatchdogOptions): WatchdogHandle {
  const { db } = options;
  if (!db) throw new Error('startWatchdog requires an open database');

  const hc = createHcDeps();
  const d = { ...hc, ...(options.deps ?? {}) } as HcDeps;
  const hcPath = d.hcPath ?? resolveHc();
  const intervalMs = Number(options.intervalMs ?? 20000);
  const logger = options.logger ?? console.error;
  const tracker = { lastSeq: 0 };
  let sweepBusy = false;
  let pendingSweep = false;
  let eventsProc: any = null;
  let reconnectTimer: Timer | null = null;
  let backstopTimer: Timer | null = null;
  let attempts = 0;
  let stopped = false;

  async function sweep(): Promise<void> {
    if (sweepBusy) {
      pendingSweep = true;
      return;
    }
    sweepBusy = true;
    try {
      const result = await reconcileOnce(db, Date.now(), d);
      if (!result.ok) {
        logger(`[watchdog] reconcile skipped: ${result.reason}`);
      } else {
        const notable = result.actions.filter((action) => action.action !== 'none');
        if (notable.length > 0) {
          logger(
            `[watchdog] ${notable.length} action(s): ${notable
              .map((action) => `${action.task_id}:${action.action}${action.kind ? `:${action.kind}` : ''}`)
              .join(', ')}`,
          );
        }
        if (options.onAction) {
          try {
            await options.onAction(result);
          } catch (error) {
            logger(`[watchdog] onAction failed: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
    } catch (error) {
      logger(`[watchdog] reconcile failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      sweepBusy = false;
      if (pendingSweep) {
        pendingSweep = false;
        setTimeout(() => {
          void sweep();
        }, 50);
      }
    }
  }

  function scheduleSweep(delay = 0): void {
    if (stopped) return;
    setTimeout(() => {
      void sweep();
    }, delay);
  }

  function handleLine(line: string): void {
    const parsed = parseEventLine(line, tracker);
    if (!parsed.ok) {
      logger(`[watchdog] ignoring event line: ${parsed.reason}`);
      return;
    }
    if (parsed.kind === 'snapshot' || parsed.kind === 'missed') {
      touchActiveWorkers(db, (parsed.terminals ?? []).map((terminal) => String(terminal.address)));
      scheduleSweep(0);
      return;
    }
    if (parsed.kind === 'event') {
      const touched = parsed.terminal ? touchActiveWorkers(db, [parsed.terminal]) : 0;
      if (!parsed.terminal || touched > 0) scheduleSweep(0);
    }
  }

  async function doStartup(): Promise<void> {
    const list = await d.listLive();
    if (!list.ok) {
      logger(`[watchdog] initial hc ls failed (${list.error}); skipping orphan sweep`);
      return;
    }
    const live = (list.terminals ?? []).map((terminal) => String(terminal.address));
    const orphaned = sweepOrphansOnStartup(db, live, Date.now());
    for (const task of orphaned) {
      const result: Extract<EvaluateResult, { action: 'alert' }> = {
        action: 'alert',
        kind: 'ORPHANED',
        status: 'orphaned',
        summary: 'worker terminal not found',
        stateKey: 'missing',
      };
      const notified = await notifyMaster(db, task, result, Date.now(), d);
      if (notified.sent) logger(`[watchdog] ORPHANED ${task.task_id} alerted master ${task.master_addr}`);
    }
    await sweep();
  }

  async function connect(): Promise<void> {
    if (stopped) return;
    try {
      const proc = Bun.spawn([hcPath, 'events', '--json'], { stdout: 'pipe', stderr: 'pipe' });
      eventsProc = proc;
      void new Response(proc.stderr).text().catch(() => {});
      void pumpEvents(proc, handleLine);
      void sweep();

      const stableTimer = setTimeout(() => {
        attempts = 0;
      }, 5000);
      proc.exited.then((code) => {
        clearTimeout(stableTimer);
        if (stopped) return;
        const delay = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** attempts);
        attempts += 1;
        logger(`[watchdog] hc events exited (${code}); reconnecting in ${delay}ms`);
        reconnectTimer = setTimeout(() => {
          void connect();
        }, delay);
      });
    } catch (error) {
      attempts += 1;
      const delay = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** attempts);
      logger(`[watchdog] hc events failed to start: ${error instanceof Error ? error.message : String(error)}; retrying in ${delay}ms`);
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delay);
    }
  }

  void doStartup();
  backstopTimer = setInterval(() => {
    void sweep();
  }, intervalMs);
  void connect();

  return {
    stop() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (backstopTimer) clearInterval(backstopTimer);
      try {
        eventsProc?.kill();
      } catch {
        // Already gone.
      }
    },
    sweep,
    get lastSeq() {
      return tracker.lastSeq;
    },
  };
}

interface ParsedFlags {
  _: string[];
  [key: string]: unknown;
}

function parseFlags(argv: string[]): ParsedFlags {
  const flags: ParsedFlags = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith('--')) {
      flags._.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq >= 0) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (index + 1 < argv.length && !argv[index + 1]!.startsWith('--')) {
      flags[arg.slice(2)] = argv[index + 1];
      index += 1;
    } else {
      flags[arg.slice(2)] = true;
    }
  }
  return flags;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const flags = parseFlags(argv.slice(1));
  const dbPath = String(
    flags.db
      ?? process.env.AI_TOWN_WATCHDOG_DB
      ?? path.join(os.homedir(), '.ai-town', 'watchdog.db'),
  );
  const db = openWatchdogDb(dbPath);

  try {
    if (command === 'register') {
      const taskId = String(flags.task ?? '');
      const workerAddr = String(flags.worker ?? '');
      const masterAddr = String(flags.master ?? '');
      if (!taskId || !workerAddr || !masterAddr) {
        throw new Error('register requires --task, --worker, and --master');
      }
      const row = registerTask(
        db,
        {
          task_id: taskId,
          worker_addr: workerAddr,
          master_addr: masterAddr,
          artifact_path: flags.artifact ? String(flags.artifact) : null,
          idle_timeout_s: Number(flags['idle-timeout'] ?? 180),
          hard_deadline_at: flags.deadline ? toEpochMs(String(flags.deadline)) : null,
          last_summary: flags.summary ? String(flags.summary) : null,
        },
        Date.now(),
      );
      console.log(JSON.stringify(row, null, 2));
      return;
    }

    if (command === 'tick') {
      const result = await reconcileOnce(db, Date.now(), createHcDeps());
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.ok ? 0 : 1;
      return;
    }

    if (command === 'status') {
      const tasks = listActiveTasks(db);
      const alerts = db.prepare('SELECT * FROM alerts ORDER BY sent_at DESC LIMIT 200').all() as AlertRow[];
      console.log(JSON.stringify({ tasks, alerts }, null, 2));
      return;
    }

    if (command === 'run') {
      const handle = startWatchdog({
        db,
        deps: createHcDeps(),
        logger: (message) => console.error(message),
      });
      console.log(`[watchdog] watching (db: ${dbPath}); press ctrl-c to stop`);
      await new Promise<void>((resolve) => {
        const stop = () => {
          handle.stop();
          resolve();
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
      return;
    }

    throw new Error(
      'usage: watchdog.ts <register|tick|run|status> [--task <id> --worker <addr> --master <addr>] [--artifact <path>] [--idle-timeout <s>] [--deadline <iso|epoch-ms>] [--db <path>]',
    );
  } finally {
    closeWatchdogDb(db);
  }
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  main().catch((error) => {
    console.error(`[watchdog] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}