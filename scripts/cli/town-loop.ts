#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRuntimeAdapter } from '../adapters/runtime-adapter.js';
import { getRootDir, loadLocalConfig, normalizePathForCompare, normalizeRoles } from '../lib/common.js';
import { appendEvent } from '../lib/event-log.js';
import { readJsonQuarantine, withLock, writeJson } from '../lib/state-store.js';
import { verifyTask } from './verify-task.js';

export type TaskStatus = 'planned' | 'running' | 'assist_requested' | 'done' | 'failed';

export interface TownTaskRecord {
  id: string;
  role: string;
  harness: string;
  pane?: string;
  goal: string;
  status: TaskStatus;
  interventions: number;
  maxInterventions: number;
  heartbeatAt?: string;
  worktree?: string;
  baseSha?: string;
  sessionId?: string;
  maxTtlSeconds?: number;
  lastAssistReason?: string;
  lastResolution?: string;
  summary?: string;
  updatedAt: string;
  createdAt: string;
}

export interface TownLoopState {
  version: 1;
  tasks: Record<string, TownTaskRecord>;
}

const STATE_REL_PATH = path.join('temp', 'town-state.json');
const DEFAULT_MAX_INTERVENTIONS = 2;
const DEFAULT_TASK_TTL_MS = 30 * 60 * 1000;

const HARNESS_ALIASES: Record<string, string> = {
  'claude-code': 'claude',
};

/** Reject dispatch pairs that do not match an enabled harness's assigned roles. */
export function validateDispatchRole(root: string, role: string, harness: string): void {
  const local = loadLocalConfig(root);
  const enabled = local.agents?.enabled ?? [];
  const key = HARNESS_ALIASES[harness.toLowerCase()] ?? harness.toLowerCase();

  if (enabled.length > 0 && !enabled.includes(key)) {
    throw new Error(`Harness "${harness}" is not enabled (enabled: ${enabled.join(', ')})`);
  }

  const assigned = local.roles?.[key];
  if (!assigned) {
    throw new Error(
      `No role assigned to harness "${harness}". Assign one in .personal/local.config.json or run bootstrap.`,
    );
  }

  const assignedRoles = normalizeRoles(assigned);
  const requested = normalizeRoles(role);
  const requestedRole = requested[0];
  if (requestedRole === undefined) {
    throw new Error(`Expected one role for --role, got: ${role}`);
  }
  if (!assignedRoles.includes(requestedRole)) {
    throw new Error(
      `Role "${requestedRole}" is not assigned to ${harness} (assigned: ${assignedRoles.join(', ')})`,
    );
  }
}

function resolveIsoNow(nowMs?: number): string {
  return nowMs !== undefined ? new Date(nowMs).toISOString() : new Date().toISOString();
}

export function getStatePath(root: string): string {
  return path.join(root, STATE_REL_PATH);
}

export function loadState(root: string): TownLoopState {
  const statePath = getStatePath(root);
  const { data, quarantinedPath } = readJsonQuarantine<any>(statePath, { version: 1, tasks: {} });
  if (quarantinedPath) {
    appendEvent(root, {
      type: 'state_quarantined',
      actor: 'town-loop',
      state: 'warn',
      detail: `Quarantined corrupt town-state to ${path.basename(quarantinedPath)}`,
      source: 'town-loop',
    });
  }
  if (data && typeof data === 'object' && data.tasks && typeof data.tasks === 'object') {
    return { version: 1, tasks: data.tasks };
  }
  return { version: 1, tasks: {} };
}

export function saveState(root: string, state: TownLoopState): void {
  writeJson(getStatePath(root), state);
}

/** Allocate the next zero-padded sequential task ID across temp/tasks and state. */
export function allocateNextTaskId(root: string): string {
  const state = loadState(root);
  let maxId = 0;

  for (const key of Object.keys(state.tasks)) {
    const m = /^(\d+)/.exec(key);
    if (m) maxId = Math.max(maxId, Number(m[1]));
  }

  const tasksDir = path.join(root, 'temp', 'tasks');
  if (fs.existsSync(tasksDir)) {
    for (const entry of fs.readdirSync(tasksDir, { withFileTypes: true })) {
      if (entry.isFile()) {
        const m = /^(\d+)-/.exec(entry.name);
        if (m) maxId = Math.max(maxId, Number(m[1]));
      } else if (entry.isDirectory()) {
        for (const sub of fs.readdirSync(path.join(tasksDir, entry.name), { withFileTypes: true })) {
          if (!sub.isFile()) continue;
          const m = /^(\d+)-/.exec(sub.name);
          if (m) maxId = Math.max(maxId, Number(m[1]));
        }
      }
    }
  }

  return String(maxId + 1).padStart(3, '0');
}

export function startTask(
  root: string,
  opts: {
    id: string;
    role: string;
    harness: string;
    pane?: string;
    goal?: string;
    maxInterventions?: number;
    worktree?: string;
    baseSha?: string;
    sessionId?: string;
    maxTtlSeconds?: number;
    nowMs?: number;
  },
): TownTaskRecord {
  const record = withLock(root, 'town-state', () => {
    const state = loadState(root);
    const now = resolveIsoNow(opts.nowMs);
    const prev = state.tasks[opts.id];
    const next: TownTaskRecord = {
      id: opts.id,
      role: opts.role,
      harness: opts.harness,
      ...(opts.pane ? { pane: opts.pane } : prev?.pane ? { pane: prev.pane } : {}),
      goal: opts.goal ?? prev?.goal ?? '',
      status: 'running',
      interventions: prev?.interventions ?? 0,
      maxInterventions: opts.maxInterventions ?? prev?.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS,
      heartbeatAt: now,
      ...(opts.worktree ? { worktree: opts.worktree } : prev?.worktree ? { worktree: prev.worktree } : {}),
      ...(opts.baseSha ? { baseSha: opts.baseSha } : prev?.baseSha ? { baseSha: prev.baseSha } : {}),
      ...(opts.sessionId ? { sessionId: opts.sessionId } : prev?.sessionId ? { sessionId: prev.sessionId } : {}),
      ...(opts.maxTtlSeconds !== undefined
        ? { maxTtlSeconds: opts.maxTtlSeconds }
        : prev?.maxTtlSeconds !== undefined
          ? { maxTtlSeconds: prev.maxTtlSeconds }
          : {}),
      ...(prev?.lastAssistReason ? { lastAssistReason: prev.lastAssistReason } : {}),
      ...(prev?.lastResolution ? { lastResolution: prev.lastResolution } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    state.tasks[opts.id] = next;
    saveState(root, state);
    return next;
  });

  appendEvent(root, {
    ts: record.updatedAt,
    type: 'task_started',
    actor: opts.harness || opts.role,
    state: 'info',
    detail: `Task ${opts.id} (${opts.role}) started${opts.pane ? ` in ${opts.pane}` : ''}`,
    source: 'town-loop',
    meta: { taskId: opts.id, role: opts.role, harness: opts.harness, ...(opts.pane ? { pane: opts.pane } : {}) },
  });
  return record;
}

export function heartbeatTask(
  root: string,
  opts: { id: string; pane?: string; sessionId?: string; nowMs?: number },
): TownTaskRecord {
  return withLock(root, 'town-state', () => {
    const state = loadState(root);
    const existing = state.tasks[opts.id];
    if (!existing) throw new Error(`Unknown task "${opts.id}"`);
    if (existing.status === 'done' || existing.status === 'failed') {
      throw new Error(`Cannot heartbeat terminal task "${opts.id}" (status=${existing.status})`);
    }
    const now = resolveIsoNow(opts.nowMs);
    const updated: TownTaskRecord = {
      ...existing,
      ...(opts.pane ? { pane: opts.pane } : {}),
      ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
      heartbeatAt: now,
      updatedAt: now,
    };
    state.tasks[opts.id] = updated;
    saveState(root, state);
    return updated;
  });
}

export function recordAssistRequest(
  root: string,
  opts: { id: string; reason: string; pane?: string; nowMs?: number },
): { task: TownTaskRecord; circuitBreakerTripped: boolean } {
  const result = withLock(root, 'town-state', () => {
    const state = loadState(root);
    const now = resolveIsoNow(opts.nowMs);
    const existing = state.tasks[opts.id];
    if (existing && (existing.status === 'done' || existing.status === 'failed')) {
      throw new Error(`Cannot record assist on terminal task "${opts.id}" (status=${existing.status})`);
    }
    const interventions = (existing?.interventions ?? 0) + 1;
    const maxInterventions = existing?.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS;
    const circuitBreakerTripped = interventions > maxInterventions;

    const task: TownTaskRecord = {
      id: opts.id,
      role: existing?.role ?? 'worker',
      harness: existing?.harness ?? 'unknown',
      ...(opts.pane ? { pane: opts.pane } : existing?.pane ? { pane: existing.pane } : {}),
      goal: existing?.goal ?? '',
      status: circuitBreakerTripped ? 'failed' : 'assist_requested',
      interventions,
      maxInterventions,
      heartbeatAt: now,
      ...(existing?.worktree ? { worktree: existing.worktree } : {}),
      ...(existing?.baseSha ? { baseSha: existing.baseSha } : {}),
      ...(existing?.sessionId ? { sessionId: existing.sessionId } : {}),
      ...(existing?.maxTtlSeconds !== undefined ? { maxTtlSeconds: existing.maxTtlSeconds } : {}),
      lastAssistReason: opts.reason,
      ...(existing?.lastResolution ? { lastResolution: existing.lastResolution } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    state.tasks[opts.id] = task;
    saveState(root, state);
    return { task, circuitBreakerTripped };
  });

  appendEvent(root, {
    ts: result.task.updatedAt,
    type: result.circuitBreakerTripped ? 'assist_circuit_breaker' : 'assist_requested',
    actor: result.task.harness,
    state: result.circuitBreakerTripped ? 'fail' : 'warn',
    detail: `Task ${opts.id} (${result.task.role}) assist #${result.task.interventions}/${result.task.maxInterventions}: ${opts.reason}`,
    source: 'town-loop',
    meta: {
      taskId: opts.id,
      interventions: result.task.interventions,
      maxInterventions: result.task.maxInterventions,
      circuitBreakerTripped: result.circuitBreakerTripped,
    },
  });
  return result;
}

export function resolveAssist(
  root: string,
  opts: { id: string; note: string; pane?: string; harness?: string; nowMs?: number },
): TownTaskRecord {
  const task = withLock(root, 'town-state', () => {
    const state = loadState(root);
    const existing = state.tasks[opts.id];
    if (!existing) throw new Error(`Unknown task "${opts.id}"`);
    if (existing.status !== 'assist_requested') {
      throw new Error(`Cannot resolve assist for task "${opts.id}" in status "${existing.status}"`);
    }
    const now = resolveIsoNow(opts.nowMs);
    const next: TownTaskRecord = {
      ...existing,
      ...(opts.pane ? { pane: opts.pane } : {}),
      ...(opts.harness ? { harness: opts.harness } : {}),
      status: 'running',
      heartbeatAt: now,
      lastResolution: opts.note,
      updatedAt: now,
    };
    state.tasks[opts.id] = next;
    saveState(root, state);
    return next;
  });

  appendEvent(root, {
    ts: task.updatedAt,
    type: 'assist_resolved',
    actor: 'master',
    state: 'ok',
    detail: `Task ${opts.id} (${task.role}) unblocked: ${opts.note}`,
    source: 'town-loop',
    meta: { taskId: opts.id, harness: task.harness },
  });
  return task;
}

export function completeTask(
  root: string,
  opts: { id: string; state: 'done' | 'failed'; summary?: string; direct?: boolean; directReason?: string; nowMs?: number },
): TownTaskRecord {
  if (opts.state === 'done') {
    const check = verifyTask(root, {
      id: opts.id,
      ...(opts.direct ? { direct: true } : {}),
      ...(opts.directReason ? { directReason: opts.directReason } : {}),
    });
    if (!check.ok) {
      throw new Error(
        `Verification gate failed for task ${opts.id}: ${check.reasons.join('; ')} (use --direct for trivial tasks)`,
      );
    }
  }

  const task = withLock(root, 'town-state', () => {
    const state = loadState(root);
    const existing = state.tasks[opts.id];
    if (!existing) throw new Error(`Unknown task "${opts.id}"`);
    if (existing.status === 'done' || existing.status === 'failed') {
      throw new Error(`Cannot complete terminal task "${opts.id}" (status=${existing.status})`);
    }
    const now = resolveIsoNow(opts.nowMs);
    const next: TownTaskRecord = {
      ...existing,
      status: opts.state,
      ...(opts.summary ? { summary: opts.summary } : {}),
      updatedAt: now,
    };
    state.tasks[opts.id] = next;
    saveState(root, state);
    return next;
  });

  appendEvent(root, {
    ts: task.updatedAt,
    type: opts.state === 'done' ? 'task_completed' : 'task_failed',
    actor: task.harness,
    state: opts.state === 'done' ? 'ok' : 'fail',
    detail: `Task ${opts.id} (${task.role}) ${opts.state}${opts.summary ? `: ${opts.summary}` : ''}`,
    source: 'town-loop',
    meta: { taskId: opts.id, status: opts.state },
  });
  return task;
}

export interface RuntimePaneProbe {
  probe(): { available: boolean; runtime: string };
  list(): Array<{ id?: string | null; name?: string | null; status?: string; raw?: { state?: string; address?: string; name?: string } }>;
}

/** Query live Herdr pane identifiers via `RuntimeAdapter`, returning `null` when Herdr is disabled or unavailable. */
export function probeLiveHerdrPanes(
  root: string,
  adapter: RuntimePaneProbe = createRuntimeAdapter({ root }),
): Set<string> | null {
  try {
    const status = adapter.probe();
    if (!status.available || status.runtime !== 'herdr') return null;
    const live = new Set<string>();
    for (const t of adapter.list()) {
      const rawState = t.raw?.state;
      if (rawState && rawState !== 'live') continue;
      if (typeof t.raw?.address === 'string' && t.raw.address) live.add(t.raw.address);
      if (typeof t.id === 'string' && t.id) live.add(t.id);
      if (typeof t.name === 'string' && t.name) live.add(t.name);
      if (typeof t.raw?.name === 'string' && t.raw.name) live.add(t.raw.name);
    }
    return live;
  } catch {
    return null;
  }
}

export interface ReconcileOptions {
  livePanes?: Set<string> | null;
  runtimeAdapter?: RuntimePaneProbe;
  nowMs?: number;
  defaultTtlMs?: number;
}

export function reconcileTasks(root: string, opts: ReconcileOptions = {}) {
  const livePanes =
    opts.livePanes === undefined ? probeLiveHerdrPanes(root, opts.runtimeAdapter) : opts.livePanes;
  const nowMs = opts.nowMs ?? Date.now();
  const defaultTtlMs = opts.defaultTtlMs ?? DEFAULT_TASK_TTL_MS;

  const orphaned = withLock(root, 'town-state', () => {
    const state = loadState(root);
    const changed: TownTaskRecord[] = [];
    const nowIso = new Date(nowMs).toISOString();

    for (const task of Object.values(state.tasks)) {
      if (task.status !== 'running') continue;

      let reason = '';
      if (livePanes !== null && task.pane && !livePanes.has(task.pane)) {
        reason = 'orphaned';
      } else {
        const refTs = Date.parse(task.heartbeatAt || task.updatedAt || task.createdAt);
        const ttlMs = task.maxTtlSeconds ? task.maxTtlSeconds * 1000 : defaultTtlMs;
        if (Number.isFinite(refTs) && nowMs - refTs > ttlMs) {
          reason = 'orphaned (ttl_expired)';
        }
      }

      if (reason) {
        const next: TownTaskRecord = {
          ...task,
          status: 'failed',
          lastAssistReason: reason,
          summary: task.summary ?? reason,
          updatedAt: nowIso,
        };
        state.tasks[task.id] = next;
        changed.push(next);
      }
    }

    if (changed.length > 0) {
      saveState(root, state);
    }
    return changed;
  });

  for (const task of orphaned) {
    appendEvent(root, {
      ts: task.updatedAt,
      type: 'task_orphaned',
      actor: task.harness,
      state: 'fail',
      detail: `Task ${task.id} (${task.role}) marked failed: ${task.lastAssistReason}`,
      source: 'town-loop',
      meta: { taskId: task.id, reason: task.lastAssistReason },
    });
  }

  return { checkedAt: new Date(nowMs).toISOString(), livePaneProbeOk: livePanes !== null, orphaned };
}

export function summarizeState(root: string) {
  const tasks = Object.values(loadState(root).tasks).sort((a, b) => a.id.localeCompare(b.id));
  return {
    total: tasks.length,
    running: tasks.filter((t) => t.status === 'running' || t.status === 'planned'),
    assistRequested: tasks.filter((t) => t.status === 'assist_requested'),
    done: tasks.filter((t) => t.status === 'done'),
    failed: tasks.filter((t) => t.status === 'failed'),
    tasks,
  };
}

function parseCli(argv: string[]) {
  const cmd = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
  const flags: Record<string, any> = { json: false, direct: false };
  for (let i = cmd === argv[0] ? 1 : 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') flags.json = true;
    else if (a === '--direct') flags.direct = true;
    else if (a.startsWith('--') && i + 1 < argv.length) {
      flags[a.slice(2)] = argv[++i];
    }
  }
  return { cmd, flags };
}

const isCli =
  process.argv[1] &&
  normalizePathForCompare(path.resolve(process.argv[1])) ===
    normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));

if (isCli) {
  const root = getRootDir(import.meta.url);
  const { cmd, flags } = parseCli(process.argv.slice(2));

  try {
    if (cmd === 'next-id') {
      const id = allocateNextTaskId(root);
      console.log(flags.json ? JSON.stringify({ id }) : id);
    } else if (cmd === 'start') {
      if (!flags.id || !flags.role || !flags.harness) {
        throw new Error('start requires --id, --role, and --harness');
      }
      validateDispatchRole(root, String(flags.role), String(flags.harness));
      const task = startTask(root, {
        id: String(flags.id),
        role: String(flags.role),
        harness: String(flags.harness),
        ...(flags.pane ? { pane: String(flags.pane) } : {}),
        ...(flags.goal ? { goal: String(flags.goal) } : {}),
        ...(flags.worktree ? { worktree: String(flags.worktree) } : {}),
        ...(flags['base-sha'] ? { baseSha: String(flags['base-sha']) } : {}),
        ...(flags['session-id'] ? { sessionId: String(flags['session-id']) } : {}),
        ...(flags['max-ttl'] ? { maxTtlSeconds: Number(flags['max-ttl']) } : {}),
        ...(flags['max-interventions'] ? { maxInterventions: Number(flags['max-interventions']) } : {}),
      });
      console.log(flags.json ? JSON.stringify(task, null, 2) : `[town-loop] started ${task.id} (${task.role}/${task.harness})`);
    } else if (cmd === 'heartbeat') {
      if (!flags.id) throw new Error('heartbeat requires --id');
      const task = heartbeatTask(root, {
        id: String(flags.id),
        ...(flags.pane ? { pane: String(flags.pane) } : {}),
        ...(flags['session-id'] ? { sessionId: String(flags['session-id']) } : {}),
      });
      console.log(flags.json ? JSON.stringify(task, null, 2) : `[town-loop] heartbeat ${task.id} at ${task.heartbeatAt}`);
    } else if (cmd === 'reconcile') {
      const res = reconcileTasks(root, {
        ...(flags['ttl-ms'] ? { defaultTtlMs: Number(flags['ttl-ms']) } : {}),
      });
      console.log(
        flags.json
          ? JSON.stringify(res, null, 2)
          : `[town-loop] reconcile orphaned=${res.orphaned.length} probe=${res.livePaneProbeOk ? 'hc' : 'ttl-only'}`,
      );
    } else if (cmd === 'assist') {
      if (!flags.id || !flags.reason) {
        throw new Error('assist requires --id and --reason');
      }
      const res = recordAssistRequest(root, {
        id: String(flags.id),
        reason: String(flags.reason),
        ...(flags.pane ? { pane: String(flags.pane) } : {}),
      });
      console.log(
        flags.json
          ? JSON.stringify(res, null, 2)
          : `[town-loop] assist ${res.task.id} (#${res.task.interventions}/${res.task.maxInterventions})${res.circuitBreakerTripped ? ' [CIRCUIT BREAKER TRIPPED]' : ''}`,
      );
      if (res.circuitBreakerTripped) process.exit(2);
    } else if (cmd === 'resolve') {
      if (!flags.id || !flags.note) {
        throw new Error('resolve requires --id and --note');
      }
      const task = resolveAssist(root, {
        id: String(flags.id),
        note: String(flags.note),
        ...(flags.pane ? { pane: String(flags.pane) } : {}),
        ...(flags.harness ? { harness: String(flags.harness) } : {}),
      });
      console.log(flags.json ? JSON.stringify(task, null, 2) : `[town-loop] resolved ${task.id}`);
    } else if (cmd === 'complete') {
      if (!flags.id || (flags.state !== 'done' && flags.state !== 'failed')) {
        throw new Error('complete requires --id and --state <done|failed>');
      }
      const task = completeTask(root, {
        id: String(flags.id),
        state: flags.state,
        ...(flags.summary ? { summary: String(flags.summary) } : {}),
        ...(flags.direct ? { direct: true } : {}),
        ...(flags.reason ? { directReason: String(flags.reason) } : {}),
      });
      console.log(flags.json ? JSON.stringify(task, null, 2) : `[town-loop] ${task.id} -> ${task.status}`);
    } else {
      const summary = summarizeState(root);
      if (flags.json) {
        console.log(JSON.stringify(summary, null, 2));
      } else {
        console.log(
          `[town-loop] total=${summary.total} running=${summary.running.length} assist=${summary.assistRequested.length} done=${summary.done.length} failed=${summary.failed.length}`,
        );
        for (const t of summary.tasks) {
          console.log(`  - ${t.id} [${t.status}] ${t.role}/${t.harness}${t.pane ? ` (${t.pane})` : ''}: ${t.goal || t.lastAssistReason || ''}`);
        }
      }
    }
  } catch (err: any) {
    console.error(`[town-loop] ERROR: ${err?.message || err}`);
    process.exit(1);
  }
}
