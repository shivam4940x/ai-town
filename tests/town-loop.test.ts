import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import {
  allocateNextTaskId,
  completeTask,
  recordAssistRequest,
  resolveAssist,
  startTask,
  summarizeState,
} from '../scripts/town-loop.js';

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

  it('completes tasks and summarizes state cleanly', () => {
    const root = makeTempRoot();
    startTask(root, { id: '001', role: 'scout', harness: 'pi' });
    startTask(root, { id: '002', role: 'builder', harness: 'opencode' });
    completeTask(root, { id: '001', state: 'done', summary: 'Recon complete' });

    const summary = summarizeState(root);
    assert.equal(summary.total, 2);
    assert.equal(summary.done.length, 1);
    assert.equal(summary.running.length, 1);
    assert.equal(summary.done[0]?.summary, 'Recon complete');
  });
});
