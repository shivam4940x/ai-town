import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { claudeProjectDir, claudeUsage, usage, USAGE_ADAPTERS } from '../../scripts/adapters/usage.js';

const FIXTURE = path.join(import.meta.dir, '..', 'fixtures', 'claude-session.jsonl');
const EXPECTED = { model: 'claude-test-2', input_tokens: 13, output_tokens: 12, cache_read_tokens: 300, cache_write_tokens: 20 };

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-usage-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function sessionsDir() {
  const dir = makeTempDir();
  const old = path.join(dir, 'old.jsonl');
  fs.writeFileSync(old, '{"message":{"id":"x","model":"old","usage":{"input_tokens":999,"output_tokens":999}}}\n');
  fs.utimesSync(old, new Date('2020-01-01'), new Date('2020-01-01'));
  fs.copyFileSync(FIXTURE, path.join(dir, 'new.jsonl'));
  return dir;
}

describe('harness usage adapters', () => {
  it('claude sums the newest session JSONL, one count per message id', () => {
    assert.deepEqual(claudeUsage({ dir: sessionsDir() }), EXPECTED);
    assert.deepEqual(usage('claude', { dir: sessionsDir() }), EXPECTED);
  });

  it('claude returns null for a missing or usage-free directory', () => {
    assert.equal(claudeUsage({ dir: path.join(makeTempDir(), 'missing') }), null);
    const empty = makeTempDir();
    fs.writeFileSync(path.join(empty, 's.jsonl'), '{"type":"user"}\n');
    assert.equal(claudeUsage({ dir: empty }), null);
  });

  it('derives the Claude project slug from cwd', () => {
    assert.equal(path.basename(claudeProjectDir('/a/b.c_d', '/h')), path.resolve('/a/b.c_d').replace(/[^A-Za-z0-9]/g, '-'));
  });

  it('every other harness returns null', () => {
    for (const h of Object.keys(USAGE_ADAPTERS).filter((k) => !k.startsWith('claude'))) assert.equal(usage(h), null);
    assert.equal(usage('unknown-harness'), null);
  });
});

describe('task.ts heartbeat --auto-usage', () => {
  function runHeartbeat(root: string, harness: string, usageDir: string) {
    const proc = Bun.spawnSync({
      cmd: [process.execPath, 'scripts/cli/task.ts', 'heartbeat', 'T-1', '--auto-usage'],
      cwd: path.resolve(import.meta.dir, '..', '..'),
      env: {
        ...process.env, TOWN_ROOT: root, NO_COLOR: '1', TOWN_HC_BIN: path.join(root, 'hc-missing'),
        HC_TERMINAL_ID: 't9w', HC_HARNESS: harness, CLAUDE_SESSION_ID: 's1', TOWN_CLAUDE_USAGE_DIR: usageDir,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const log = fs.readFileSync(path.join(root, 'work', 'T-1', 'log.jsonl'), 'utf8').trim().split('\n');
    return { status: proc.exitCode, stderr: proc.stderr.toString(), last: JSON.parse(log.at(-1)!) };
  }

  function setup(harness: string) {
    const root = makeTempDir();
    const dir = path.join(root, 'work', 'T-1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'task.md'), `---\nid: T-1\nkind: build\nrole: builder\nstate: in_progress\nowner: ${harness}@t9w#s1\nbudget: { tier: fast, max_turns: 20 }\n---\n\n## Goal\nx\n`);
    fs.writeFileSync(path.join(dir, 'log.jsonl'), '');
    return root;
  }

  it('records claude usage and tokens on the heartbeat log row', () => {
    const r = runHeartbeat(setup('claude'), 'claude', sessionsDir());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.last.usage, EXPECTED);
    assert.equal(r.last.tokens, 25);
  });

  it('warns and still heartbeats when the harness has no usage source', () => {
    const r = runHeartbeat(setup('opencode'), 'opencode', sessionsDir());
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /no usage source for harness opencode/);
    assert.equal(r.last.usage, undefined);
  });
});
