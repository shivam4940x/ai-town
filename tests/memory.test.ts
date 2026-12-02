import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { checkFreshness, findStrayAgentMemoryDbs, parseSimpleFrontmatter, scanMemoryFreshness } from '../scripts/lib/memory.js';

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
