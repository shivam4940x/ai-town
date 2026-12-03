#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, getRootDir, normalizePathForCompare } from './common.js';
import { appendEvent } from './event-log.js';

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

export function getStatePath(root: string): string {
  return path.join(root, STATE_REL_PATH);
}

export function loadState(root: string): TownLoopState {
  const statePath = getStatePath(root);
  if (!fs.existsSync(statePath)) return { version: 1, tasks: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.tasks && typeof parsed.tasks === 'object') {
      return { version: 1, tasks: parsed.tasks };
    }
  } catch {
    // Corrupted ephemeral state falls back to empty ledger cleanly.
  }
  return { version: 1, tasks: {} };
}

export function saveState(root: string, state: TownLoopState): void {
  atomicWriteJson(getStatePath(root), state);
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
    for (const entry of fs.readdirSync(tasksDir)) {
      const m = /^(\d+)-/.exec(entry);
      if (m) maxId = Math.max(maxId, Number(m[1]));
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
  },
): TownTaskRecord {
  const state = loadState(root);
  const now = new Date().toISOString();
  const prev = state.tasks[opts.id];
  const record: TownTaskRecord = {
    id: opts.id,
    role: opts.role,
    harness: opts.harness,
    ...(opts.pane ? { pane: opts.pane } : prev?.pane ? { pane: prev.pane } : {}),
    goal: opts.goal ?? prev?.goal ?? '',
    status: 'running',
    interventions: prev?.interventions ?? 0,
    maxInterventions: opts.maxInterventions ?? prev?.maxInterventions ?? DEFAULT_MAX_INTERVENTIONS,
    ...(prev?.lastAssistReason ? { lastAssistReason: prev.lastAssistReason } : {}),
    ...(prev?.lastResolution ? { lastResolution: prev.lastResolution } : {}),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
  state.tasks[opts.id] = record;
  saveState(root, state);
  appendEvent(root, {
    type: 'task_started',
    actor: opts.harness || opts.role,
    state: 'info',
    detail: `Task ${opts.id} (${opts.role}) started${opts.pane ? ` in ${opts.pane}` : ''}`,
    source: 'town-loop',
  });
  return record;
}

export function recordAssistRequest(
  root: string,
  opts: { id: string; reason: string; pane?: string },
): { task: TownTaskRecord; circuitBreakerTripped: boolean } {
  const state = loadState(root);
  const now = new Date().toISOString();
  const existing = state.tasks[opts.id];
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
    lastAssistReason: opts.reason,
    ...(existing?.lastResolution ? { lastResolution: existing.lastResolution } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  state.tasks[opts.id] = task;
  saveState(root, state);
  appendEvent(root, {
    type: circuitBreakerTripped ? 'assist_circuit_breaker' : 'assist_requested',
    actor: task.harness,
    state: circuitBreakerTripped ? 'fail' : 'warn',
    detail: `Task ${opts.id} (${task.role}) assist #${interventions}/${maxInterventions}: ${opts.reason}`,
    source: 'town-loop',
  });
  return { task, circuitBreakerTripped };
}

export function resolveAssist(
  root: string,
  opts: { id: string; note: string; pane?: string; harness?: string },
): TownTaskRecord {
  const state = loadState(root);
  const existing = state.tasks[opts.id];
  if (!existing) throw new Error(`Unknown task "${opts.id}"`);
  const now = new Date().toISOString();
  const task: TownTaskRecord = {
    ...existing,
    ...(opts.pane ? { pane: opts.pane } : {}),
    ...(opts.harness ? { harness: opts.harness } : {}),
    status: 'running',
    lastResolution: opts.note,
    updatedAt: now,
  };
  state.tasks[opts.id] = task;
  saveState(root, state);
  appendEvent(root, {
    type: 'assist_resolved',
    actor: 'master',
    state: 'ok',
    detail: `Task ${opts.id} (${task.role}) unblocked: ${opts.note}`,
    source: 'town-loop',
  });
  return task;
}

export function completeTask(
  root: string,
  opts: { id: string; state: 'done' | 'failed'; summary?: string },
): TownTaskRecord {
  const state = loadState(root);
  const existing = state.tasks[opts.id];
  if (!existing) throw new Error(`Unknown task "${opts.id}"`);
  const now = new Date().toISOString();
  const task: TownTaskRecord = {
    ...existing,
    status: opts.state,
    ...(opts.summary ? { summary: opts.summary } : {}),
    updatedAt: now,
  };
  state.tasks[opts.id] = task;
  saveState(root, state);
  appendEvent(root, {
    type: opts.state === 'done' ? 'task_completed' : 'task_failed',
    actor: task.harness,
    state: opts.state === 'done' ? 'ok' : 'fail',
    detail: `Task ${opts.id} (${task.role}) ${opts.state}${opts.summary ? `: ${opts.summary}` : ''}`,
    source: 'town-loop',
  });
  return task;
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
  const flags: Record<string, any> = { json: false };
  for (let i = cmd === argv[0] ? 1 : 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') flags.json = true;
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
      const task = startTask(root, {
        id: String(flags.id),
        role: String(flags.role),
        harness: String(flags.harness),
        ...(flags.pane ? { pane: String(flags.pane) } : {}),
        ...(flags.goal ? { goal: String(flags.goal) } : {}),
        ...(flags['max-interventions'] ? { maxInterventions: Number(flags['max-interventions']) } : {}),
      });
      console.log(flags.json ? JSON.stringify(task, null, 2) : `[town-loop] started ${task.id} (${task.role}/${task.harness})`);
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
