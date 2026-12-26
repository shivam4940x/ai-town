import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { computeMetrics, isoWeek, renderHtml, updateAgentsPassRate, writeWeekly } from '../../scripts/cli/town-metrics.js';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-metrics-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-12-21T12:00:00.000Z');
const h = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString();

function writeTask(root: string, rel: string, fm: Record<string, string>, log: object[], extra: Record<string, string> = {}) {
  const dir = path.join(root, 'work', rel);
  fs.mkdirSync(dir, { recursive: true });
  const front = Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join('\n');
  fs.writeFileSync(path.join(dir, 'task.md'), `---\n${front}\n---\n\n## Goal\nx\n`);
  fs.writeFileSync(path.join(dir, 'log.jsonl'), log.map((r) => JSON.stringify(r)).join('\n') + '\n');
  for (const [name, text] of Object.entries(extra)) fs.writeFileSync(path.join(dir, name), text);
}

function fixture(owner2 = 'pi@t2#s2') {
  const root = makeTempDir();
  writeTask(root, 'T-1', { id: 'T-1', kind: 'build', role: 'builder', state: 'closed', owner: 'opencode@t1#s1' }, [
    { ts: h(10), command: 'heartbeat', to: 'in_progress', by: 'opencode@t1#s1', tokens: 100 },
    { ts: h(9), command: 'heartbeat', to: 'in_progress', by: 'opencode@t1#s1', tokens: 300 },
    { ts: h(8), command: 'close', to: 'closed', by: 'pi@v#v' },
  ], {
    'intent.md': '# Intent\n\n## Accepted\nuser on 2026-12-21T00:00:00.000Z\n',
    'plan.md': '# Plan\n\n## Accepted\nt1 on 2026-12-21T02:00:00.000Z\n',
  });
  writeTask(root, 'T-2', { id: 'T-2', kind: 'recon', role: 'scout', state: 'closed', owner: owner2 }, [
    { ts: h(20), command: 'block', to: 'blocked', by: owner2, code: 'scope' },
    { ts: h(18), command: 'reject', to: 'rejected', by: 'opencode@v#v' },
    { ts: h(16), command: 'close', to: 'closed', by: 'opencode@v#v' },
  ]);
  writeTask(root, '_archive/2026-12/T-3', { id: 'T-3', kind: 'build', role: 'builder', state: 'archived', owner: 'opencode@t3#s3' }, [
    { ts: h(30), command: 'reject', to: 'rejected', by: 'pi@v#v' },
    { ts: h(29), command: 'reject', to: 'rejected', by: 'pi@v#v' },
    { ts: h(28), command: 'close', to: 'closed', by: 'pi@v#v' },
  ]);
  writeTask(root, 'T-4', { id: 'T-4', kind: 'build', role: 'builder', state: 'in_progress', owner: 'opencode@t4#s4' }, [
    { ts: h(30), command: 'heartbeat', to: 'in_progress', by: 'opencode@t4#s4' },
  ]);
  writeTask(root, 'T-5', { id: 'T-5', kind: 'build', role: 'builder', state: 'submitted', owner: 'opencode@t5#s5' }, [
    { ts: h(1), command: 'submit', to: 'submitted', by: 'opencode@t5#s5' },
  ]);
  fs.mkdirSync(path.join(root, 'memory', 'town'), { recursive: true });
  fs.writeFileSync(path.join(root, 'memory', 'town', 'LEARNINGS.md'), '- a → b (seen 1×, last 2026-12-01)\n- c → d (seen 3×, last 2026-12-02)\n');
  return root;
}

describe('town-metrics', () => {
  it('computes metrics from work/ files', () => {
    const m = computeMetrics(fixture(), NOW);
    assert.equal(m.tasks, 5);
    assert.deepEqual(m.open_by_state, { in_progress: 1, submitted: 1 });
    assert.deepEqual(m.intent_to_plan_hours, { avg: 2, ids: ['T-1'] });
    assert.equal(m.first_pass_rate.value, 0.33);
    assert.equal(m.first_pass_rate.verified, 3);
    assert.equal(m.reject_loops_per_task.value, 1);
    assert.deepEqual(m.assist_codes, [{ code: 'scope', role: 'scout', harness: 'pi', count: 1 }]);
    assert.deepEqual(m.repeat_mistake_rate, { value: 0.5, repeated: 1, entries: 2 });
    assert.deepEqual(m.verify_queue, { value: 1, ids: ['T-5'] });
    assert.deepEqual(m.stale_tasks, { value: 1, ids: ['T-4'] });
    assert.deepEqual(m.tokens_per_closed_task, { value: 300, ids: ['T-1'] });
    assert.equal(m.ledger_effect, null);
    assert.equal(m.context_hit_rate, null);
    assert.ok(m.notes.ledger_effect && m.notes.context_hit_rate);
    assert.deepEqual(m.pass_rate, { opencode: { build: 0.5 }, pi: { recon: 0 } });
  });

  it('reports null with notes on an empty root', () => {
    const m = computeMetrics(makeTempDir(), NOW);
    assert.equal(m.first_pass_rate.value, null);
    assert.equal(m.tokens_per_closed_task.value, null);
    assert.ok(m.notes.tokens_per_closed_task && m.notes.repeat_mistake_rate && m.notes.intent_to_plan_hours);
  });

  it('updates town/agents.json pass_rate only when the registry exists', () => {
    const root = fixture();
    const m = computeMetrics(root, NOW);
    assert.equal(updateAgentsPassRate(root, m), false);
    fs.mkdirSync(path.join(root, 'town'));
    const reg = { generated: 'x', agents: { opencode: { roles: ['builder'], tier: 'fast', pass_rate: { docs: null } } } };
    fs.writeFileSync(path.join(root, 'town', 'agents.json'), JSON.stringify(reg));
    assert.equal(updateAgentsPassRate(root, m), true);
    const out = JSON.parse(fs.readFileSync(path.join(root, 'town', 'agents.json'), 'utf8'));
    assert.deepEqual(out.agents.opencode.pass_rate, { docs: null, build: 0.5 });
    assert.equal(out.agents.pi, undefined);
  });

  it('writes the weekly file after a clean leak check and refuses leaks', () => {
    const root = fixture();
    const dest = writeWeekly(root, computeMetrics(root, NOW), NOW);
    assert.equal(path.basename(dest), `${isoWeek(NOW)}.md`);
    assert.match(fs.readFileSync(dest, 'utf8'), /first_pass_rate \| 0\.33/);

    const leaky = fixture('secretproj@t2#s2');
    fs.mkdirSync(path.join(leaky, 'memory', 'projects', 'secretproj'), { recursive: true });
    assert.throws(() => writeWeekly(leaky, computeMetrics(leaky, NOW), NOW), /leak-check failed/);
    assert.deepEqual(fs.readdirSync(path.join(leaky, 'docs', 'metrics')), []);
  });

  it('renders a self-contained dashboard with no network URLs', () => {
    const html = renderHtml(computeMetrics(fixture(), NOW));
    assert.match(html, /^<!DOCTYPE html>/);
    assert.match(html, /prefers-color-scheme:dark/);
    assert.match(html, /T-5/);
    assert.doesNotMatch(html, /(src|href)\s*=\s*["']?https?:\/\//i);
    assert.doesNotMatch(html, /https?:\/\//);
    assert.doesNotMatch(html, /<script|<link/i);
  });

  it('isoWeek follows ISO-8601', () => {
    assert.equal(isoWeek(new Date('2026-12-21T00:00:00Z')), '2026-52');
    assert.equal(isoWeek(new Date('2027-01-01T00:00:00Z')), '2026-53');
  });
});
