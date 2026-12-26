import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { appendEvent, readEvents } from '../../scripts/lib/event-log.js';
import { readJsonQuarantine, withLock } from '../../scripts/lib/state-store.js';
import {
  allocateNextTaskId,
  completeTask,
  getStatePath,
  heartbeatTask,
  loadState,
  probeLiveHerdrPanes,
  reconcileTasks,
  recordAssistRequest,
  resolveAssist,
  startTask,
  summarizeState,
} from '../../scripts/cli/town-loop.js';
import { recordVerifyResult, verifyTask } from '../../scripts/cli/verify-task.js';

const tempDirs: string[] = [];

function makeTempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-loop-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('town-loop autonomous state and circuit breaker', () => {
  it('allocates sequential task IDs across temp/tasks and state', () => {
    const root = makeTempRoot();
    assert.equal(allocateNextTaskId(root), '001');

    fs.mkdirSync(path.join(root, 'temp', 'tasks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'temp', 'tasks', '003-scout.md'), '# Brief\n', 'utf8');
    assert.equal(allocateNextTaskId(root), '004');

    startTask(root, { id: '004', role: 'builder', harness: 'opencode', pane: 't41', goal: 'Fix bug' });
    assert.equal(allocateNextTaskId(root), '005');
  });

  it('tracks assist requests, resolves them, and trips the circuit breaker past maxInterventions', () => {
    const root = makeTempRoot();
    startTask(root, { id: '001', role: 'builder', harness: 'opencode', pane: 't10', maxInterventions: 2 });

    const a1 = recordAssistRequest(root, { id: '001', reason: 'Missing type import' });
    assert.equal(a1.circuitBreakerTripped, false);
    assert.equal(a1.task.status, 'assist_requested');
    assert.equal(a1.task.interventions, 1);

    const resolved = resolveAssist(root, { id: '001', note: 'Use @/src/types', harness: 'claude', pane: 't12' });
    assert.equal(resolved.status, 'running');
    assert.equal(resolved.harness, 'claude');
    assert.equal(resolved.pane, 't12');

    const a2 = recordAssistRequest(root, { id: '001', reason: 'Still failing build' });
    assert.equal(a2.circuitBreakerTripped, false);
    assert.equal(a2.task.interventions, 2);

    const a3 = recordAssistRequest(root, { id: '001', reason: 'Circular failure #3' });
    assert.equal(a3.circuitBreakerTripped, true);
    assert.equal(a3.task.status, 'failed');
    assert.equal(a3.task.interventions, 3);
  });

  it('enforces verification gate on completeTask done and supports --direct', () => {
    const root = makeTempRoot();
    startTask(root, { id: '001', role: 'scout', harness: 'pi' });
    startTask(root, { id: '002', role: 'builder', harness: 'opencode' });

    assert.throws(() => completeTask(root, { id: '001', state: 'done' }), /Verification gate failed/);

    completeTask(root, { id: '001', state: 'done', summary: 'Recon complete', direct: true, directReason: 'unit test' });

    const summary = summarizeState(root);
    assert.equal(summary.total, 2);
    assert.equal(summary.done.length, 1);
    assert.equal(summary.running.length, 1);
    assert.equal(summary.done[0]?.summary, 'Recon complete');
  });

  it('quarantines corrupt town-state.json instead of silently discarding it', () => {
    const root = makeTempRoot();
    const statePath = getStatePath(root);
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, '{corrupt json!!!', 'utf8');

    const res = readJsonQuarantine(statePath, { version: 1, tasks: {} });
    assert.ok(res.quarantinedPath);
    assert.equal(fs.existsSync(res.quarantinedPath!), true);
    assert.equal(fs.existsSync(statePath), false);

    // Calling loadState on corrupt file quarantines and logs an event
    fs.writeFileSync(statePath, '{also bad', 'utf8');
    const state = loadState(root);
    assert.deepEqual(state, { version: 1, tasks: {} });
    const { events } = readEvents(root, 10);
    assert.ok(events.some((e) => e.type === 'state_quarantined'));
  });

  it('supports atomic locks with stale takeover and locked event-log appends', () => {
    const root = makeTempRoot();
    const lockDir = path.join(root, 'temp', '.locks', 'demo.lock');
    fs.mkdirSync(lockDir, { recursive: true });
    const past = new Date(Date.now() - 10_000);
    fs.utimesSync(lockDir, past, past);

    const val = withLock(root, 'demo', () => 42, { staleMs: 100 });
    assert.equal(val, 42);
    assert.equal(fs.existsSync(lockDir), false);

    appendEvent(root, { type: 'test_ev', actor: 'test', state: 'ok', detail: 'locked append' });
    const { events } = readEvents(root, 10);
    assert.equal(events.length, 1);
  });

  it('updates heartbeats and reconciles dead panes and expired TTLs as orphaned', () => {
    const root = makeTempRoot();
    startTask(root, { id: '001', role: 'builder', harness: 'opencode', pane: 'dead-pane' });
    startTask(root, { id: '002', role: 'scout', harness: 'pi', pane: 'live-pane', maxTtlSeconds: 10 });
    const hb = heartbeatTask(root, { id: '002', sessionId: 'ses-123' });
    assert.equal(hb.sessionId, 'ses-123');

    const livePanes = new Set(['live-pane']);
    const first = reconcileTasks(root, { livePanes, nowMs: Date.now() });
    assert.equal(first.orphaned.length, 1);
    assert.equal(first.orphaned[0]?.id, '001');
    assert.equal(first.orphaned[0]?.lastAssistReason, 'orphaned');

    const second = reconcileTasks(root, { livePanes, nowMs: Date.now() + 60_000 });
    assert.equal(second.orphaned.length, 1);
    assert.equal(second.orphaned[0]?.id, '002');
    assert.match(second.orphaned[0]?.lastAssistReason || '', /ttl_expired/);
  });

  it('probes Herdr panes via injected RuntimeAdapter without falsely orphaning when disabled', () => {
    const root = makeTempRoot();
    startTask(root, { id: '001', role: 'builder', harness: 'opencode', pane: 'pane-a' });
    startTask(root, { id: '002', role: 'scout', harness: 'pi', pane: 'pane-b' });

    const disabledAdapter = {
      probe: () => ({ available: false, runtime: 'shell' }),
      list: () => [],
    };
    assert.equal(probeLiveHerdrPanes(root, disabledAdapter), null);
    const disabledRes = reconcileTasks(root, { runtimeAdapter: disabledAdapter, nowMs: Date.now() });
    assert.equal(disabledRes.livePaneProbeOk, false);
    assert.equal(disabledRes.orphaned.length, 0);

    const liveAdapter = {
      probe: () => ({ available: true, runtime: 'herdr' }),
      list: () => [
        { id: 'pane-a', name: 'builder-1', raw: { state: 'live', address: 'pane-a' } },
        { id: 'pane-b', name: 'scout-1', raw: { state: 'dead', address: 'pane-b' } },
      ],
    };
    const liveRes = reconcileTasks(root, { runtimeAdapter: liveAdapter, nowMs: Date.now() });
    assert.equal(liveRes.livePaneProbeOk, true);
    assert.equal(liveRes.orphaned.length, 1);
    assert.equal(liveRes.orphaned[0]?.id, '002');
  });

  it('supports date-nested temp/tasks and temp/reports directories and locked verify records', () => {
    const root = makeTempRoot();
    const datedTasks = path.join(root, 'temp', 'tasks', '07-12-2026');
    const datedReports = path.join(root, 'temp', 'reports', '07-12-2026');
    fs.mkdirSync(datedTasks, { recursive: true });
    fs.mkdirSync(datedReports, { recursive: true });

    fs.writeFileSync(path.join(datedTasks, '004-nested-task.md'), '# Brief\n', 'utf8');
    assert.equal(allocateNextTaskId(root), '005');

    fs.writeFileSync(path.join(datedReports, '004-nested-task.md'), '## Verification\n- ok\n', 'utf8');
    recordVerifyResult(root, { id: '004', cmd: 'bun test', exitCode: 0, sourceChanged: false });
    const artifact = recordVerifyResult(root, { id: '004', cmd: 'bunx tsc --noEmit', exitCode: 0 });
    assert.equal(artifact.commands?.length, 2);
    assert.equal(artifact.ok, true);

    const check = verifyTask(root, { id: '004' });
    assert.equal(check.ok, true);
    assert.ok(check.briefPath?.endsWith(path.join('07-12-2026', '004-nested-task.md')));
    assert.ok(check.reportPath?.endsWith(path.join('07-12-2026', '004-nested-task.md')));
  });
});
