import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Database } from 'bun:sqlite';
import {
  getTask,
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
  type RegisterTaskInput,
} from '../../scripts/lib/watchdog-store.js';
import {
  defaultArtifactOk,
  evaluateTask,
  notifyMaster,
  parseEventLine,
  reconcileOnce,
  touchActiveWorkers,
  type HcDeps,
  type HcTerminal,
  type WatchdogTask,
} from '../../scripts/cli/watchdog.js';

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ai-town-watchdog-'));
  db = openWatchdogDb(':memory:');
});

afterEach(() => {
  closeWatchdogDb(db);
  rmSync(dir, { recursive: true, force: true });
});

function makeTask(overrides: Partial<WatchdogTask> = {}): WatchdogTask {
  return {
    task_id: 't1',
    worker_addr: 'w1',
    master_addr: 'm1',
    artifact_path: null,
    status: 'running',
    last_hc_state: null,
    last_event_at: 0,
    idle_timeout_s: 180,
    hard_deadline_at: null,
    nudge_count: 0,
    last_summary: null,
    created_at: 0,
    ...overrides,
  };
}

function snap(overrides: Partial<HcTerminal> = {}): HcTerminal {
  return {
    address: 'w1',
    state: 'live',
    status: { state: 'working' },
    exit_code: null,
    reason: null,
    ...overrides,
  };
}

const masterLive = snap({ address: 'm1', status: { state: 'working' } });

function seed(task: RegisterTaskInput, now = 1000): ReturnType<typeof registerTask> {
  return registerTask(db, { last_event_at: now, ...task }, now);
}

function makeDeps(overrides: Partial<HcDeps> = {}): { deps: HcDeps; sends: Array<[string, string, string]> } {
  const sends: Array<[string, string, string]> = [];
  const deps: HcDeps = {
    hcPath: 'hc',
    listLive: async () => ({ ok: true, terminals: [snap()] }),
    getTerminal: async (address) =>
      address === 'm1'
        ? { ok: true, terminal: masterLive }
        : { ok: false, kind: 'not_found', error: 'no terminal' },
    sendMaster: async (target, text) => {
      sends.push(['master', target, text]);
      return { ok: true };
    },
    sendWorker: async (target, text) => {
      sends.push(['worker', target, text]);
      return { ok: true };
    },
    artifactOk: async () => false,
    ...overrides,
  };
  return { deps, sends };
}

describe('watchdog store', () => {
  it('registers, resets, lists, touches, and closes tasks', () => {
    const registered = registerTask(
      db,
      {
        task_id: 'a',
        worker_addr: 'w1',
        master_addr: 'm1',
        idle_timeout_s: 42,
        hard_deadline_at: '2030-01-01T00:00:00.000Z',
        last_event_at: 1000,
      },
      1000,
    );

    expect(registered.status).toBe('running');
    expect(registered.idle_timeout_s).toBe(42);
    expect(registered.hard_deadline_at).toBe(Date.parse('2030-01-01T00:00:00.000Z'));
    expect(listActiveTasks(db)).toHaveLength(1);

    touchTask(db, 'a', { last_hc_state: 'live:working', last_summary: 'working' }, 2000);
    expect(getTask(db, 'a')?.last_hc_state).toBe('live:working');
    expect(getTask(db, 'a')?.last_summary).toBe('working');

    setTaskStatus(db, 'a', 'blocked', 2000);
    expect(listActiveTasks(db)).toHaveLength(1);

    setTaskStatus(db, 'a', 'done', 2000);
    expect(listActiveTasks(db)).toHaveLength(0);

    registerTask(db, { task_id: 'a', worker_addr: 'w1', master_addr: 'm1' }, 3000);
    const restarted = getTask(db, 'a');
    expect(restarted?.status).toBe('running');
    expect(restarted?.nudge_count).toBe(0);
  });

  it('records alerts once, increments nudges, and sweeps orphans', () => {
    seed({ task_id: 'b', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    seed({ task_id: 'c', worker_addr: 'w2', master_addr: 'm2' }, 1000);

    expect(recordAlert(db, 'b:DONE', 'b', 'DONE', 3000)).toBe(true);
    expect(recordAlert(db, 'b:DONE', 'b', 'DONE', 4000)).toBe(false);
    expect(hasAlert(db, 'b:DONE')).toBe(true);
    expect(incrementNudge(db, 'b', 4000)).toBe(1);

    const orphaned = sweepOrphansOnStartup(db, ['w1'], 5000);
    expect(orphaned.map((task) => task.task_id)).toEqual(['c']);
    expect(getTask(db, 'c')?.status).toBe('orphaned');
    expect(listActiveTasks(db).some((task) => task.task_id === 'c')).toBe(false);
  });

  it('refreshes last_event_at only for tracked workers', () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);

    expect(touchActiveWorkers(db, ['w1'], 5000)).toBe(1);
    expect(getTask(db, 't1')?.last_event_at).toBe(5000);

    expect(touchActiveWorkers(db, ['w2'], 6000)).toBe(0);
    expect(getTask(db, 't1')?.last_event_at).toBe(5000);
  });

  it('converts epoch, numeric string, ISO, and invalid values', () => {
    expect(toEpochMs(123)).toBe(123);
    expect(toEpochMs('123')).toBe(123);
    expect(toEpochMs('2020-01-01T00:00:00Z')).toBe(Date.parse('2020-01-01T00:00:00Z'));
    expect(toEpochMs(null)).toBeNull();
    expect(toEpochMs('nope')).toBeNull();
  });
});

describe('evaluateTask', () => {
  const now = 100_000;

  it('alerts BLOCKED for a blocked worker, even when the artifact is missing', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/missing.txt' }),
      snap({ status: { state: 'blocked' } }),
      now,
      false,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('BLOCKED');
    expect(result.status).toBe('blocked');
  });

  it('alerts FAILED_CHECK for an error worker', () => {
    const result = evaluateTask(makeTask(), snap({ status: { state: 'error' } }), now, false);
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('FAILED_CHECK');
    expect(result.status).toBe('failed_check');
  });

  it('alerts DONE when done without an artifact path', () => {
    const result = evaluateTask(makeTask(), snap({ status: { state: 'done' } }), now, null);
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('DONE');
    expect(result.status).toBe('done');
  });

  it('alerts FAILED_CHECK when a worker exits without done', () => {
    const result = evaluateTask(
      makeTask(),
      snap({ state: 'finished', status: null, exit_code: 2, reason: 'exited' }),
      now,
      null,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('FAILED_CHECK');
  });

  it('suppresses a premature exit during the startup grace without an artifact', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/missing.txt', created_at: now - 5000 }),
      snap({ state: 'finished', status: null, exit_code: 0, reason: 'exited' }),
      now,
      false,
    );
    expect(result.action).toBe('none');
  });

  it('alerts FAILED_CHECK after the startup grace', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/missing.txt', created_at: now - 30000 }),
      snap({ state: 'finished', status: null, exit_code: 0, reason: 'exited' }),
      now,
      false,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('FAILED_CHECK');
  });

  it('alerts DONE with an artifact during the startup grace', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt', created_at: now - 5000 }),
      snap({ state: 'finished', status: null, exit_code: 0, reason: 'exited' }),
      now,
      true,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('DONE');
  });

  it('suppresses a missing-artifact nudge during the startup grace', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt', created_at: now - 5000 }),
      snap({ status: { state: 'done' } }),
      now,
      false,
    );
    expect(result.action).toBe('none');
  });

  it('alerts DONE when the artifact exists', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt' }),
      snap({ status: { state: 'working' } }),
      now,
      true,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('DONE');
  });

  it('nudges once when the artifact is missing and the worker is still live', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt' }),
      snap({ status: { state: 'done' } }),
      now,
      false,
    );
    expect(result.action).toBe('nudge');
    if (result.action !== 'nudge') return;
    expect(result.nudgeMessage).toContain('[WATCHDOG NUDGE] t1 (w1)');
  });

  it('alerts FAILED_CHECK after the single nudge', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt', nudge_count: 1 }),
      snap({ status: { state: 'done' } }),
      now,
      false,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('FAILED_CHECK');
  });

  it('never nudges a blocked worker', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt' }),
      snap({ status: { state: 'blocked' } }),
      now,
      false,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('BLOCKED');
  });

  it('does not nudge a silent null-status worker before idle', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt', idle_timeout_s: 180, last_event_at: now - 1000 }),
      snap({ status: null }),
      now,
      false,
    );
    expect(result.action).toBe('none');
  });

  it('treats a silent live worker with a non-empty artifact as done', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt' }),
      snap({ status: null }),
      now,
      true,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('DONE');
  });

  it('stalls on the hard deadline', () => {
    const result = evaluateTask(
      makeTask({ artifact_path: '/tmp/out.txt', hard_deadline_at: now }),
      snap({ status: null }),
      now,
      false,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('STALLED');
    expect(result.status).toBe('stalled');
  });

  it('stalls on the idle timeout', () => {
    const result = evaluateTask(
      makeTask({ idle_timeout_s: 10, last_event_at: 0 }),
      snap({ status: null }),
      now,
      false,
    );
    expect(result.action).toBe('alert');
    if (result.action !== 'alert') return;
    expect(result.kind).toBe('STALLED');
  });

  it('stays none while working within idle and deadline limits', () => {
    const result = evaluateTask(
      makeTask({ idle_timeout_s: 180, last_event_at: now - 1000 }),
      snap({ status: { state: 'working' } }),
      now,
      false,
    );
    expect(result.action).toBe('none');
  });
});

describe('reconcileOnce', () => {
  it('sends one master alert and finalizes a blocked task', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps, sends } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [snap({ status: { state: 'blocked' } })] }),
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]?.kind).toBe('BLOCKED');
    expect(sends).toHaveLength(1);
    expect(sends[0]?.[0]).toBe('master');
    expect(sends[0]?.[1]).toBe('m1');
    expect(sends[0]?.[2]).toContain('[WATCHDOG BLOCKED] t1 (w1)');
    expect(hasAlert(db, 't1:BLOCKED')).toBe(true);
    expect(getTask(db, 't1')?.status).toBe('blocked');
  });

  it('does not alert when the master is blocked', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps, sends } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [snap({ status: { state: 'blocked' } })] }),
      getTerminal: async (address) =>
        address === 'm1'
          ? { ok: true, terminal: snap({ address: 'm1', status: { state: 'blocked' } }) }
          : { ok: false, kind: 'not_found', error: 'no terminal' },
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actions[0]?.notified?.sent).toBe(false);
    expect(result.actions[0]?.notified?.reason).toBe('master_blocked');
    expect(sends).toHaveLength(0);
    expect(hasAlert(db, 't1:BLOCKED')).toBe(false);
    expect(getTask(db, 't1')?.status).toBe('running');
  });

  it('does not alert when the master is unreachable', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps, sends } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [snap({ status: { state: 'blocked' } })] }),
      getTerminal: async (address) =>
        address === 'm1'
          ? { ok: false, kind: 'unavailable', error: 'daemon unavailable' }
          : { ok: false, kind: 'not_found', error: 'no terminal' },
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actions[0]?.notified?.reason).toBe('master_unreachable');
    expect(sends).toHaveLength(0);
    expect(hasAlert(db, 't1:BLOCKED')).toBe(false);
    expect(getTask(db, 't1')?.status).toBe('running');
  });

  it('does not record an alert when hc send fails', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [snap({ status: { state: 'blocked' } })] }),
      sendMaster: async () => ({ ok: false, error: 'send failed' }),
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actions[0]?.notified?.sent).toBe(false);
    expect(result.actions[0]?.notified?.reason).toBe('send_failed');
    expect(hasAlert(db, 't1:BLOCKED')).toBe(false);
    expect(getTask(db, 't1')?.status).toBe('running');
  });

  it('nudges once, then alerts the master when the artifact never appears', async () => {
    seed(
      { task_id: 't1', worker_addr: 'w1', master_addr: 'm1', artifact_path: '/tmp/out.txt' },
      1000,
    );
    const { deps, sends } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [snap({ status: { state: 'done' } })] }),
      artifactOk: async () => false,
    });

    const first = await reconcileOnce(db, 30000, deps);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.actions[0]?.action).toBe('nudge');
    expect(first.actions[0]?.sent).toBe(true);
    expect(sends.some(([kind]) => kind === 'worker')).toBe(true);
    expect(sends.some(([kind]) => kind === 'master')).toBe(false);
    expect(getTask(db, 't1')?.nudge_count).toBe(1);
    expect(getTask(db, 't1')?.status).toBe('running');

    const second = await reconcileOnce(db, 31000, deps);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.actions[0]?.kind).toBe('FAILED_CHECK');
    expect(sends.some(([kind, target, text]) => kind === 'master' && target === 'm1' && text.includes('FAILED_CHECK'))).toBe(true);
    expect(hasAlert(db, 't1:FAILED_CHECK')).toBe(true);
    expect(getTask(db, 't1')?.status).toBe('failed_check');
  });

  it('alerts DONE when a silent worker has a non-empty artifact', async () => {
    seed(
      { task_id: 't1', worker_addr: 'w1', master_addr: 'm1', artifact_path: '/tmp/out.txt' },
      1000,
    );
    const { deps, sends } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [snap({ status: null })] }),
      artifactOk: async () => true,
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actions[0]?.kind).toBe('DONE');
    expect(sends.some(([kind, target, text]) => kind === 'master' && text.includes('[WATCHDOG DONE] t1'))).toBe(true);
    expect(getTask(db, 't1')?.status).toBe('done');
  });

  it('orphans a worker confirmed missing by hc get and alerts once', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps, sends } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [] }),
      getTerminal: async (address) =>
        address === 'm1'
          ? { ok: true, terminal: masterLive }
          : { ok: false, kind: 'not_found', error: 'no terminal' },
    });

    const first = await reconcileOnce(db, 2000, deps);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.actions[0]?.kind).toBe('ORPHANED');
    expect(getTask(db, 't1')?.status).toBe('orphaned');
    expect(hasAlert(db, 't1:ORPHANED')).toBe(true);
    expect(sends.some(([kind, , text]) => kind === 'master' && text.includes('[WATCHDOG ORPHANED] t1'))).toBe(true);

    const second = await reconcileOnce(db, 3000, deps);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.actions).toHaveLength(0);
  });

  it('does not orphan on a transient list failure', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps } = makeDeps({
      listLive: async () => ({ ok: false, error: 'daemon unavailable' }),
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('hc_unreachable');
    expect(getTask(db, 't1')?.status).toBe('running');
    expect(hasAlert(db, 't1:ORPHANED')).toBe(false);
  });

  it('does not orphan when hc get is transiently unavailable', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps } = makeDeps({
      listLive: async () => ({ ok: true, terminals: [] }),
      getTerminal: async (address) =>
        address === 'm1'
          ? { ok: true, terminal: masterLive }
          : { ok: false, kind: 'unavailable', error: 'daemon unavailable' },
    });

    const result = await reconcileOnce(db, 2000, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actions[0]?.action).toBe('skip');
    expect(result.actions[0]?.reason).toBe('hc_unavailable');
    expect(getTask(db, 't1')?.status).toBe('running');
  });

  it('does not duplicate an alert when notified again', async () => {
    seed({ task_id: 't1', worker_addr: 'w1', master_addr: 'm1' }, 1000);
    const { deps, sends } = makeDeps();
    const task = getTask(db, 't1')!;
    const alert = {
      action: 'alert' as const,
      kind: 'BLOCKED' as const,
      status: 'blocked' as const,
      summary: 'worker status blocked',
      stateKey: 'live:blocked',
    };

    const first = await notifyMaster(db, task, alert, 2000, deps);
    expect(first.sent).toBe(true);
    const second = await notifyMaster(db, task, alert, 3000, deps);
    expect(second.sent).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(sends).toHaveLength(1);
  });
});

describe('parseEventLine', () => {
  it('tracks the initial snapshot and JSON-RPC events', () => {
    const tracker = { lastSeq: 0 };
    const snapshot = parseEventLine(
      JSON.stringify({ channel: null, seq: 417, terminals: [snap()] }),
      tracker,
    );
    expect(snapshot.ok).toBe(true);
    if (!snapshot.ok || snapshot.kind !== 'snapshot') return;
    expect(snapshot.seq).toBe(417);
    expect(snapshot.terminals).toHaveLength(1);
    expect(tracker.lastSeq).toBe(417);

    const event = parseEventLine(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'event',
        params: { data: null, seq: 418, terminal: 'w1', type: 'foreground' },
      }),
      tracker,
    );
    expect(event.ok).toBe(true);
    if (!event.ok || event.kind !== 'event') return;
    expect(event.seq).toBe(418);
    expect(event.terminal).toBe('w1');
    expect(event.type).toBe('foreground');
    expect(tracker.lastSeq).toBe(418);

    const stale = parseEventLine(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'event',
        params: { data: null, seq: 417, terminal: 'w1', type: 'status' },
      }),
      tracker,
    );
    expect(stale.ok).toBe(true);
    if (!stale.ok || stale.kind !== 'stale') return;
    expect(stale.seq).toBe(417);
    expect(tracker.lastSeq).toBe(418);
  });

  it('handles missed snapshots', () => {
    const tracker = { lastSeq: 100 };
    const missed = parseEventLine(JSON.stringify({ missed: true, seq: 500, terminals: [] }), tracker);
    expect(missed.ok).toBe(true);
    if (!missed.ok || missed.kind !== 'missed') return;
    expect(missed.seq).toBe(500);
    expect(tracker.lastSeq).toBe(500);
  });
});

describe('defaultArtifactOk', () => {
  it('requires a non-empty regular file', () => {
    const file = path.join(dir, 'artifact.txt');
    const empty = path.join(dir, 'empty.txt');
    writeFileSync(file, 'x');
    writeFileSync(empty, '');

    expect(defaultArtifactOk(file)).toBe(true);
    expect(defaultArtifactOk(empty)).toBe(false);
    expect(defaultArtifactOk(path.join(dir, 'missing.txt'))).toBe(false);
    expect(defaultArtifactOk(null)).toBe(false);
  });
});