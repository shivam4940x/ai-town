import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { suggestHarness, type RegistryAgent } from '../../scripts/cli/model-router.js';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-routing-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const REGISTRY: Record<string, RegistryAgent> = {
  opencode: { roles: ['builder', 'scout'], tier: 'fast', pass_rate: { build: 0.5, recon: 0.9 } },
  kilo: { roles: ['builder'], tier: 'fast', pass_rate: { build: null } },
  pi: { roles: ['scout'], tier: 'fast', pass_rate: {} },
  agy: { roles: ['builder'], tier: 'medium', pass_rate: { build: 0.8 } },
  claude: { roles: ['builder', 'master'], tier: 'high', pass_rate: { build: 0.95 } },
};

describe('suggestHarness', () => {
  it('picks the cheapest harness with pass_rate >= 0.7', () => {
    assert.equal(suggestHarness(REGISTRY, { role: 'builder', kind: 'build' })?.harness, 'agy');
    assert.equal(suggestHarness(REGISTRY, { role: 'scout', kind: 'recon' })?.harness, 'opencode');
  });

  it('honours a configured threshold', () => {
    assert.equal(suggestHarness(REGISTRY, { role: 'builder', kind: 'build', minPassRate: 0.9 })?.harness, 'claude');
  });

  it('falls back to unknown pass_rate, then cheapest matching role', () => {
    const s = suggestHarness(REGISTRY, { role: 'builder', kind: 'docs' });
    assert.equal(s?.harness, 'kilo');
    assert.match(s!.reason, /unknown/);
    const low = { a: { roles: ['ops'], tier: 'medium', pass_rate: { ops: 0.1 } }, b: { roles: ['ops'], tier: 'fast', pass_rate: { ops: 0.2 } } };
    assert.equal(suggestHarness(low, { role: 'ops', kind: 'ops' })?.harness, 'b');
  });

  it('escalates one tier above the current one after reject #2', () => {
    assert.equal(suggestHarness(REGISTRY, { role: 'builder', kind: 'build', rejects: 1, currentTier: 'fast' })?.harness, 'agy');
    const s = suggestHarness(REGISTRY, { role: 'builder', kind: 'build', rejects: 2, currentTier: 'medium' });
    assert.equal(s?.harness, 'claude');
    assert.equal(s?.min_tier, 'high');
    assert.match(s!.reason, /escalated after 2 rejects/);
  });

  it('returns null when no harness has the role', () => {
    assert.equal(suggestHarness(REGISTRY, { role: 'reviewer', kind: 'review' }), null);
  });
});

function runSuggest(root: string, id: string) {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'scripts/cli/task.ts', 'suggest', id, '--json'],
    cwd: path.resolve(import.meta.dir, '..', '..'),
    env: { ...process.env, TOWN_ROOT: root, NO_COLOR: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { status: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

describe('task.ts suggest', () => {
  function setup(rejects: number) {
    const root = makeTempDir();
    const dir = path.join(root, 'work', 'T-1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'task.md'), '---\nid: T-1\nkind: build\nrole: builder\nstate: rejected\nowner: opencode@t1#s1\n---\n\n## Goal\nx\n');
    const rows = Array.from({ length: rejects }, () => JSON.stringify({ ts: '2026-12-21T00:00:00Z', command: 'reject', to: 'rejected' }));
    fs.writeFileSync(path.join(dir, 'log.jsonl'), rows.join('\n') + '\n');
    return root;
  }

  it('exits 1 with a clear message when town/agents.json is absent', () => {
    const r = runSuggest(setup(0), 'T-1');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /agents\.json not found/);
  });

  it('suggests from the registry and escalates after the 2nd reject', () => {
    for (const [rejects, want] of [[0, 'agy'], [2, 'agy']] as const) {
      const root = setup(rejects);
      fs.mkdirSync(path.join(root, 'town'));
      fs.writeFileSync(path.join(root, 'town', 'agents.json'), JSON.stringify({ generated: 'x', agents: REGISTRY }));
      const r = runSuggest(root, 'T-1');
      assert.equal(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout);
      assert.equal(out.harness, want);
      assert.equal(out.rejects, rejects);
      if (rejects === 2) assert.equal(out.min_tier, 'medium');
    }
  });
});
