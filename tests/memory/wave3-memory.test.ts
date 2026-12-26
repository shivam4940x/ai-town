import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import {
  getHomeDir,
  hasStateHome,
  resolveStateReadPath,
  resolveStateWritePath,
  resolveStateWriteTarget,
} from '../../scripts/lib/common.js';
import {
  consolidate,
  pruneBackups,
  type LearningProposal,
} from '../../scripts/lib/learning.js';
import { readProjectContext } from '../../scripts/lib/project-context.js';
import { buildLearningGraph } from '../../scripts/lib/learning-graph.js';

const tempDirs: string[] = [];
const envBackup = process.env.AI_TOWN_HOME;

afterAll(() => {
  if (envBackup === undefined) delete process.env.AI_TOWN_HOME;
  else process.env.AI_TOWN_HOME = envBackup;
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-wave3-'));
  tempDirs.push(dir);
  return dir;
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function legacyRoot() {
  const root = makeTempDir();
  delete process.env.AI_TOWN_HOME;
  // ensure no .user dir
  return root;
}

function migratedRoot() {
  const root = makeTempDir();
  const home = path.join(root, '.user');
  process.env.AI_TOWN_HOME = home;
  fs.mkdirSync(home, { recursive: true });
  return { root, home };
}

describe('wave3 state-home path resolution', () => {
  it('getHomeDir/hasStateHome resolve legacy vs migrated', () => {
    const root = legacyRoot();
    assert.equal(getHomeDir(root), path.join(root, '.user'));
    assert.equal(hasStateHome(root), false);
    assert.equal(resolveStateReadPath(root, 'memory/LEARNINGS.md', 'memory/town/LEARNINGS.md'), path.join(root, 'memory/town/LEARNINGS.md'));
    assert.equal(resolveStateWriteTarget(root, 'memory/LEARNINGS.md', 'memory/town/LEARNINGS.md'), path.join(root, 'memory/town/LEARNINGS.md'));

    const { root: mRoot, home } = migratedRoot();
    assert.equal(getHomeDir(mRoot), home);
    assert.equal(hasStateHome(mRoot), true);
    assert.equal(resolveStateWritePath(mRoot, 'memory/LEARNINGS.md'), path.join(home, 'memory', 'LEARNINGS.md'));
  });

  it('readProjectContext dir follows state home when migrated', () => {
    const root = legacyRoot();
    write(path.join(root, 'memory', 'projects', 'alpha', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\n---\n# Alpha\n');
    const ctx = readProjectContext(root, 'alpha');
    assert.equal(ctx.dir, path.join(root, 'memory', 'projects', 'alpha'));
    assert.equal(ctx.exists, true);

    const { root: mRoot, home } = migratedRoot();
    write(path.join(home, 'memory', 'projects', 'beta', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\n---\n# Beta\n');
    const mCtx = readProjectContext(mRoot, 'beta');
    assert.equal(mCtx.dir, path.join(home, 'memory', 'projects', 'beta'));
  });
});

describe('consolidate', () => {
  it('merges per-project LEARNINGS.md into town LEARNINGS.md under ## project:<p> (legacy root)', () => {
    const root = legacyRoot();
    write(path.join(root, 'memory', 'projects', 'alpha', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Alpha\n\n## project:alpha\n- **2026-12-01 - symptom one** Root cause: rc one. Prevention: prev one.\n- **2026-12-01 - symptom two** Root cause: rc two. Prevention: prev two.\n');
    write(path.join(root, 'memory', 'projects', 'beta', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Beta\n\n## project:beta\n- **2026-12-01 - symptom three** Root cause: rc three. Prevention: prev three.\n');

    const result = consolidate(root);
    assert.equal(result.merged, 2);
    const townFile = path.join(root, 'memory', 'town', 'LEARNINGS.md');
    const text = fs.readFileSync(townFile, 'utf8');
    assert.match(text, /## project:alpha/);
    assert.match(text, /symptom one/);
    assert.match(text, /symptom two/);
    assert.match(text, /## project:beta/);
    assert.match(text, /symptom three/);
    assert.equal(result.townFile, 'memory/town/LEARNINGS.md');
  });

  it('does not duplicate identical bullets on re-consolidate', () => {
    const root = legacyRoot();
    const bullet = '- **2026-12-01 - symptom one** Root cause: rc one. Prevention: prev one.';
    write(path.join(root, 'memory', 'projects', 'alpha', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Alpha\n\n## project:alpha\n' + bullet + '\n');
    consolidate(root);
    const second = consolidate(root);
    assert.equal(second.bullets, 0, 'second consolidate should add no new bullets');
    const after = fs.readFileSync(path.join(root, 'memory', 'town', 'LEARNINGS.md'), 'utf8');
    assert.equal((after.match(/symptom one/g) ?? []).length, 1, 'bullet must appear exactly once');
  });

  it('writes to $AI_TOWN_HOME/memory/LEARNINGS.md when migrated', () => {
    const { root, home } = migratedRoot();
    write(path.join(home, 'memory', 'projects', 'gamma', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Gamma\n\n## project:gamma\n- **2026-12-01 - symptom gamma** Root cause: rc g. Prevention: prev g.\n');
    const result = consolidate(root);
    const homeFile = path.join(home, 'memory', 'LEARNINGS.md');
    assert.ok(fs.existsSync(homeFile), 'home LEARNINGS.md should exist');
    const text = fs.readFileSync(homeFile, 'utf8');
    assert.match(text, /symptom gamma/);
    assert.equal(result.townFile, '.user/memory/LEARNINGS.md');
  });

  it('buildLearningGraph reads state-aware project/town dirs without throwing', () => {
    const root = legacyRoot();
    write(path.join(root, 'memory', 'projects', 'alpha', 'README.md'), '---\nupdated: 2026-12-01\n---\n# Alpha facts\n');
    write(path.join(root, 'memory', 'town', 'LEARNINGS.md'), '---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Town\n\n## project:alpha\n- fact\n');
    const graph = buildLearningGraph({ root, now: new Date('2026-12-01') });
    assert.ok(Array.isArray(graph.nodes));
    assert.ok(Array.isArray(graph.edges));
  });
});

describe('pruneBackups', () => {
  it('deletes backups older than 30 days and keeps recent ones (legacy root)', () => {
    const root = legacyRoot();
    const backupRoot = path.join(root, 'memory', 'learning', 'backups');
    const oldDir = path.join(backupRoot, '2026-10-01T00-00-00');
    const newDir = path.join(backupRoot, '2026-12-01T00-00-00');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(newDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'b.json'), '{}');
    fs.writeFileSync(path.join(newDir, 'b.json'), '{}');
    const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 3600 * 1000);
    const today = new Date();
    fs.utimesSync(oldDir, thirtyOneDaysAgo, thirtyOneDaysAgo);
    fs.utimesSync(newDir, today, today);

    const result = pruneBackups(root);
    assert.equal(result.pruned, 1);
    assert.equal(result.kept, 1);
    assert.equal(fs.existsSync(oldDir), false);
    assert.equal(fs.existsSync(newDir), true);
  });

  it('prunes backups under $AI_TOWN_HOME/cache/learning-backups when migrated', () => {
    const { root, home } = migratedRoot();
    const backupRoot = path.join(home, 'cache', 'learning-backups');
    const oldDir = path.join(backupRoot, '2026-10-01T00-00-00');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'b.json'), '{}');
    const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 3600 * 1000);
    fs.utimesSync(oldDir, thirtyOneDaysAgo, thirtyOneDaysAgo);

    const result = pruneBackups(root);
    assert.equal(result.pruned, 1);
    assert.equal(fs.existsSync(oldDir), false);
  });
});
