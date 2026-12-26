import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { appendEvent, queryEvents, readEvents, rotateEventLog } from '../../scripts/lib/event-log.js';
import { applyLearningProposal, rollbackLearningEntry, type LearningProposal } from '../../scripts/lib/learning.js';
import { buildLearningGraph } from '../../scripts/lib/learning-graph.js';
import { withLock } from '../../scripts/lib/state-store.js';
import {
  completeTask,
  heartbeatTask,
  recordAssistRequest,
  resolveAssist,
  startTask,
} from '../../scripts/cli/town-loop.js';

const tempDirs: string[] = [];

function makeTempRoot(prefix = 'ai-town-sim-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('simulation systems integrity and determinism', () => {
  it('enforces state-machine transitions and prevents resurrecting circuit-broken tasks', () => {
    const root = makeTempRoot();
    const t0 = Date.UTC(2026, 0, 1, 12, 0, 0);
    const t = startTask(root, {
      id: '001',
      role: 'builder',
      harness: 'opencode',
      maxInterventions: 1,
      nowMs: t0,
    });
    assert.equal(t.createdAt, '2026-01-01T12:00:00.000Z');

    const hb = heartbeatTask(root, { id: '001', nowMs: t0 + 10_000 });
    assert.equal(hb.heartbeatAt, '2026-01-01T12:00:10.000Z');

    const a1 = recordAssistRequest(root, { id: '001', reason: 'First block', nowMs: t0 + 20_000 });
    assert.equal(a1.circuitBreakerTripped, false);
    assert.equal(a1.task.status, 'assist_requested');

    const a2 = recordAssistRequest(root, { id: '001', reason: 'Circuit breaker trip', nowMs: t0 + 30_000 });
    assert.equal(a2.circuitBreakerTripped, true);
    assert.equal(a2.task.status, 'failed');

    // Circuit-broken task cannot be resurrected, re-assisted, heartbeated, or completed
    assert.throws(() => resolveAssist(root, { id: '001', note: 'Try resurrect' }), /Cannot resolve assist/);
    assert.throws(() => recordAssistRequest(root, { id: '001', reason: 'Extra' }), /terminal task/);
    assert.throws(() => heartbeatTask(root, { id: '001' }), /terminal task/);
    assert.throws(() => completeTask(root, { id: '001', state: 'failed' }), /terminal task/);

    // Query events correlated by taskId
    const evs = queryEvents(root, { taskId: '001' });
    assert.equal(evs.events.length, 3);
    assert.deepEqual(
      evs.events.map((e) => e.type),
      ['task_started', 'assist_requested', 'assist_circuit_breaker'],
    );
  });

  it('prevents stale lock holder from deleting a new holder lock via owner token', () => {
    const root = makeTempRoot();
    const lockDir = path.join(root, 'temp', '.locks', 'shared.lock');
    const ownerFile = path.join(lockDir, 'owner.json');

    withLock(root, 'shared', () => {
      // Simulate another process having stolen the lock after staleMs by overwriting owner.json
      fs.writeFileSync(ownerFile, JSON.stringify({ pid: 999999, acquiredAt: Date.now(), token: 'other-holder' }), 'utf8');
    });

    // Lock dir must NOT be deleted because token no longer matches
    assert.equal(fs.existsSync(lockDir), true);
    fs.rmSync(lockDir, { recursive: true, force: true });
  });

  it('queries and rotates event logs safely under lock', () => {
    const root = makeTempRoot();
    appendEvent(root, { ts: '2026-01-01T00:00:00.000Z', type: 'a', actor: 'pi', state: 'ok', detail: 'one' });
    appendEvent(root, { ts: '2026-01-02T00:00:00.000Z', type: 'b', actor: 'kilo', state: 'warn', detail: 'two', meta: { taskId: '007' } });
    appendEvent(root, { ts: '2026-01-03T00:00:00.000Z', type: 'a', actor: 'pi', state: 'fail', detail: 'three' });

    const byActor = queryEvents(root, { actor: 'pi', since: '2026-01-02T00:00:00.000Z' });
    assert.equal(byActor.events.length, 1);
    assert.equal(byActor.events[0]?.detail, 'three');

    const byTask = queryEvents(root, { taskId: '007' });
    assert.equal(byTask.events.length, 1);
    assert.equal(byTask.events[0]?.type, 'b');

    const rotated = rotateEventLog(root);
    assert.ok(rotated && fs.existsSync(rotated));
    assert.equal(readEvents(root, 10).events.length, 0);
  });

  it('rolls back Tier 3 learning entries with db-memory note and allows re-apply', async () => {
    const root = makeTempRoot();
    const townLearnings = path.join(root, 'memory', 'town', 'LEARNINGS.md');
    fs.mkdirSync(path.dirname(townLearnings), { recursive: true });
    fs.writeFileSync(townLearnings, '---\nupdated: 2026-01-01\n---\n\n# Town Learnings\n', 'utf8');

    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-01-02T00:00:00.000Z',
      source: 'temp/reports/001-test.md',
      entries: [
        {
          id: 'learn-t3-001',
          project: 'demo',
          tier: 3,
          trigger: 'Test failure',
          symptom: 'Tier 3 rollback failed on backup note',
          rootCause: 'Note had trailing db-memory token',
          prevention: 'Parse backup token up to whitespace',
          verification: 'bun test',
          confidence: 'high',
          source: 'temp/reports/001-test.md',
          tags: ['project:demo'],
          content: 'Parse backup token up to whitespace',
        },
      ],
      skipped: [],
    };

    const applied = await applyLearningProposal({
      root,
      proposal,
      role: 'master',
      now: new Date('2026-01-02T00:00:00.000Z'),
      agentMemoryStore: async () => ({ id: 'mem-123' }),
    });
    assert.equal(applied.applied.length, 1);
    assert.equal(applied.applied[0]?.memoryId, 'mem-123');

    const ledgerFile = path.join(root, 'memory', 'learning', 'ledger.jsonl');
    const ledgerEntry = JSON.parse(fs.readFileSync(ledgerFile, 'utf8').trim());

    const rolledBack = rollbackLearningEntry({
      root,
      ledgerId: ledgerEntry.id,
      now: new Date('2026-01-03T00:00:00.000Z'),
    });
    assert.equal(rolledBack.ledgerId, ledgerEntry.id);

    // Re-applying after rollback should succeed instead of being blocked by appliedIds
    const reapplied = await applyLearningProposal({
      root,
      proposal,
      role: 'master',
      now: new Date('2026-01-04T00:00:00.000Z'),
      agentMemoryStore: async () => ({ id: 'mem-456' }),
    });
    assert.equal(reapplied.applied.length, 1);
    assert.equal(reapplied.skipped.length, 0);
  });

  it('evaluates learning-graph freshness deterministically using injected now', () => {
    const root = makeTempRoot();
    const projFile = path.join(root, 'memory', 'projects', 'alpha', 'notes.md');
    fs.mkdirSync(path.dirname(projFile), { recursive: true });
    fs.writeFileSync(
      projFile,
      '---\nupdated: 2026-01-01\nstale_after_days: 10\n---\n\n# Alpha Notes\n\nSome project note.\n',
      'utf8',
    );

    const freshGraph = buildLearningGraph({ root, now: new Date('2026-01-05T00:00:00.000Z') });
    assert.equal(freshGraph.stats.stale, 0);
    assert.equal(freshGraph.nodes[0]?.stale, false);

    const staleGraph = buildLearningGraph({ root, now: new Date('2026-01-20T00:00:00.000Z') });
    assert.equal(staleGraph.stats.stale, 1);
    assert.equal(staleGraph.nodes[0]?.stale, true);
  });
});
