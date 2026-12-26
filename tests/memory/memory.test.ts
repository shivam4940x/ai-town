import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { AgentMemoryClient } from '../../scripts/lib/agent-memory-client.js';
import { checkFreshness, findStrayAgentMemoryDbs, parseSimpleFrontmatter, scanMemoryFreshness } from '../../scripts/lib/memory.js';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-mem-'));
  tempDirs.push(dir);
  return dir;
}
afterAll(() => { for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('memory lib', () => {
  it('parses simple frontmatter', () => {
    const fm = parseSimpleFrontmatter('---\nupdated: 2026-11-30\nstale_after_days: 30\n---\n# hi');
    assert.equal(fm.updated, '2026-11-30');
    assert.equal(fm.stale_after_days, 30);
  });

  it('detects stale and fresh files', () => {
    const root = makeTempDir();
    const stale = path.join(root, 'stale.md');
    const fresh = path.join(root, 'fresh.md');
    fs.writeFileSync(stale, '---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n', 'utf8');
    fs.writeFileSync(fresh, `---\nupdated: ${new Date().toISOString().slice(0, 10)}\nstale_after_days: 30\n---\n`, 'utf8');
    assert.equal(checkFreshness(stale).stale, true);
    assert.equal(checkFreshness(fresh).stale, false);
  });

  it('finds stray agent-memory-db dirs outside canonical path', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'memory', 'agent-memory-db'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'demo', 'agent-memory-db'), { recursive: true });
    const stray = findStrayAgentMemoryDbs(root);
    assert.equal(stray.length, 1);
    assert.match(stray[0]!.path, /memory[\\/]projects[\\/]demo[\\/]agent-memory-db/);
  });

  it('reports stale project README.md as well as notes.md', () => {
    const root = makeTempDir();
    const projectDir = path.join(root, 'memory', 'projects', 'demo');
    fs.mkdirSync(projectDir, { recursive: true });
    const stale = '---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# stale\n';
    fs.writeFileSync(path.join(projectDir, 'README.md'), stale, 'utf8');
    fs.writeFileSync(path.join(projectDir, 'notes.md'), stale, 'utf8');

    const results = scanMemoryFreshness(root, path.join(root, 'personal', 'preferences'));
    assert.deepEqual(results.map((r) => path.basename(r.path)).sort(), ['README.md', 'notes.md']);
  });
});

function writeMockMcpServer(dir: string): string {
  const scriptPath = path.join(dir, 'mock-mcp.mjs');
  const script = `
import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05' } }) + '\\n');
    return;
  }
  if (msg.method === 'notifications/initialized') return;
  if (msg.method === 'tools/call') {
    const { name, arguments: args } = msg.params;
    const reply = (payload, isError = false) => {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          isError,
          content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }],
        },
      }) + '\\n');
    };
    if (name === 'search') {
      reply({
        results: [
          { id: 'm1', content: 'Found: ' + args.query, category: args.category ?? 'learning', tags: args.tags ?? ['t1'] },
        ],
      });
      return;
    }
    if (name === 'recall') {
      reply({
        topics: {
          [args.topics[0]]: [
            { id: 'r1', content: 'Recalled: ' + args.topics[0], category: 'architecture', tags: ['keep', 'other'] },
            { id: 'r2', content: 'Filtered out', category: 'architecture', tags: ['other'] },
          ],
        },
      });
      return;
    }
    if (name === 'update') {
      if (args.id === 'missing') {
        reply(null);
      } else {
        reply({ id: args.id, content: args.content ?? 'updated', category: args.category ?? 'learning', tags: args.tags ?? [] });
      }
      return;
    }
    if (name === 'delete') {
      if (args.id === 'emit-tool-error') {
        for (let i = 1; i <= 25; i++) {
          process.stderr.write('stderr-line-' + i + '\\n');
        }
        setTimeout(() => reply('delete failed on server', true), 200);
        return;
      }
      reply({ deleted: args.id !== 'missing' });
      return;
    }
    if (name === 'crash') {
      process.stderr.write('fatal: db locked\\n');
      setTimeout(() => process.exit(2), 200);
    }
  }
});
`;
  fs.writeFileSync(scriptPath, script, 'utf8');
  return scriptPath;
}

describe('AgentMemoryClient', () => {
  it('supports search, recall, update, and deleteMemory', async () => {
    const root = makeTempDir();
    const scriptPath = writeMockMcpServer(root);
    const client = new AgentMemoryClient({
      root,
      command: `bun "${scriptPath}"`,
      timeoutMs: 5000,
    });

    try {
      const searched = await client.search('auth flow', { tags: ['project:ai-town'], category: 'architecture', limit: 5 });
      assert.equal(searched.length, 1);
      assert.equal(searched[0]!.id, 'm1');
      assert.equal(searched[0]!.content, 'Found: auth flow');
      assert.equal(searched[0]!.category, 'architecture');
      assert.deepEqual(searched[0]!.tags, ['project:ai-town']);

      const recalled = await client.recall('boot', { tags: ['keep'], limit: 3 });
      assert.equal(recalled.length, 1);
      assert.equal(recalled[0]!.id, 'r1');
      assert.equal(recalled[0]!.content, 'Recalled: boot');

      const updated = await client.update('m1', { content: 'new content', tags: ['v2'] });
      assert.ok(updated);
      assert.equal(updated.id, 'm1');
      assert.equal(updated.content, 'new content');
      assert.deepEqual(updated.tags, ['v2']);

      const missingUpdate = await client.update('missing', { content: 'noop' });
      assert.equal(missingUpdate, null);

      assert.equal(await client.deleteMemory('m1'), true);
      assert.equal(await client.deleteMemory('missing'), false);
    } finally {
      client.close();
    }
  });

  it('captures bounded stderr diagnostics and surfaces them on tool errors and unexpected exit', async () => {
    const root = makeTempDir();
    const scriptPath = writeMockMcpServer(root);
    const client = new AgentMemoryClient({
      root,
      command: `bun "${scriptPath}"`,
      timeoutMs: 5000,
    });

    try {
      await assert.rejects(
        () => client.deleteMemory('emit-tool-error'),
        (err: Error) => {
          assert.match(err.message, /delete failed on server/);
          assert.match(err.message, /Recent stderr:/);
          assert.match(err.message, /stderr-line-25/);
          assert.doesNotMatch(err.message, /stderr-line-1\b/);
          return true;
        },
      );

      await assert.rejects(
        () => (client as any).callTool('crash', {}),
        (err: Error) => {
          assert.match(err.message, /exited with code 2/);
          assert.match(err.message, /fatal: db locked/);
          return true;
        },
      );
    } finally {
      client.close();
    }
  });
});
