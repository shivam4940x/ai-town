import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';
import { runLeakCheck } from '../../scripts/cli/leak-check.js';
import { collectProjectDenylist } from '../../scripts/lib/project-denylist.js';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-leak-'));
  tempDirs.push(dir);
  return dir;
}

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function makeFixtureRoot(opts: { withProject?: boolean } = {}) {
  const root = makeTempDir();
  // Town content
  write(path.join(root, 'memory', 'town', 'LEARNINGS.md'), `# Town Learnings\n\n## project:ai-town\n\n- safe lesson\n`);
  write(path.join(root, 'docs', 'guide.md'), '# Guide\n\nGeneric docs.\n');
  write(path.join(root, 'skills', 'x', 'SKILL.md'), '# Skill\n\nNo project names.\n');
  write(path.join(root, 'configs', 'x.json'), '{ "ok": true }\n');

  if (opts.withProject) {
    write(
      path.join(root, 'memory', 'projects', 'secretproj', 'README.md'),
      `---\nupdated: 2026-12-01\nstale_after_days: 30\nrepo: D:/work/secretproj\naliases: [secretproj, Secret Project]\ndenylist: [client-alpha]\n---\n# Secret Project\n`,
    );
  } else {
    // fresh clone: only _example
    write(
      path.join(root, 'memory', 'projects', '_example', 'README.md'),
      `---\nupdated: 2026-12-01\nstale_after_days: 30\nrepo: <PROJECTS_ROOT>/example-project\naliases: [example-project]\ndenylist: [example-client]\n---\n# Example\n`,
    );
  }
  return root;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
});

describe('leak-check G1/G2/G7/G8', () => {
  test('clean town files pass', () => {
    const root = makeFixtureRoot({ withProject: true });
    const res = runLeakCheck({ root });
    assert.equal(res.ok, true, JSON.stringify(res.hits));
    assert.equal(res.hits.length, 0);
  });

  test('project heading other than ai-town fails (G1/G8)', () => {
    const root = makeFixtureRoot({ withProject: true });
    write(path.join(root, 'memory', 'town', 'LEARNINGS.md'), `# Town\n\n## project:secretproj\n\n- leaked\n`);
    const res = runLeakCheck({ root });
    assert.equal(res.ok, false);
    assert.ok(res.hits.some((h) => h.kind === 'g1-g8-project-heading' && h.term.includes('secretproj')));
  });

  test('denylisted term fails (G2/G7)', () => {
    const root = makeFixtureRoot({ withProject: true });
    write(path.join(root, 'docs', 'oops.md'), 'This mentions client-alpha by mistake.\n');
    const res = runLeakCheck({ root });
    assert.equal(res.ok, false);
    assert.ok(res.hits.some((h) => h.kind === 'g2-g7-denylist' && h.term === 'client-alpha'));
  });

  test('denylist also catches folder/repo-derived terms', () => {
    const root = makeFixtureRoot({ withProject: true });
    write(path.join(root, 'docs', 'oops.md'), 'Path mentions secretproj folder.\n');
    const res = runLeakCheck({ root });
    assert.equal(res.ok, false);
    assert.ok(res.hits.some((h) => h.kind === 'g2-g7-denylist' && h.term === 'secretproj'));
  });

  test('project:ai-town heading passes', () => {
    const root = makeFixtureRoot({ withProject: true });
    write(path.join(root, 'memory', 'town', 'LEARNINGS.md'), `# Town\n\n## project:ai-town\n\n- ok\n`);
    const res = runLeakCheck({ root });
    assert.equal(res.ok, true, JSON.stringify(res.hits));
  });

  test('empty denylist (fresh clone, no project memory) passes with warn', () => {
    const root = makeFixtureRoot({ withProject: false });
    const res = runLeakCheck({ root });
    assert.equal(res.ok, true, JSON.stringify(res.hits));
    assert.ok(res.warnings.length > 0);
    assert.ok(res.warnings.some((w) => w.includes('denylist empty') || w.includes('no project memory')));
  });


  test('collectProjectDenylist includes dynamic OS username and home basename', () => {
    const root = makeFixtureRoot({ withProject: false });
    const res = collectProjectDenylist(root);
    const username = os.userInfo()?.username ?? '';
    const homeBase = path.basename(os.homedir());
    const expected = [username, homeBase].filter((t) => t && t.length >= 3).map((t) => t.toLowerCase());
    for (const term of expected) {
      assert.ok(res.terms.includes(term), `expected dynamic term ${term} in ${JSON.stringify(res.terms)}`);
    }
  });

  test('runLeakCheck --all-tracked passes on clean tracked repo', () => {
    const root = makeTempDir();
    spawnSync('git', ['init'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['config', 'user.name', 'CI'], { cwd: root, encoding: 'utf8' });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'note.md'), '# Note\nSafe content.\n', 'utf8');
    spawnSync('git', ['add', 'docs/note.md'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: root, encoding: 'utf8' });
    const res = runLeakCheck({ root, allTracked: true });
    assert.equal(res.ok, true, JSON.stringify(res.hits));
    assert.ok(res.filesScanned > 0, 'expected at least one scanned file');
  });

  test('runLeakCheck --all-tracked flags tracked file containing dynamic username', () => {
    const root = makeTempDir();
    const username = (os.userInfo()?.username ?? 'nouser').toLowerCase();
    spawnSync('git', ['init'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['config', 'user.name', 'CI'], { cwd: root, encoding: 'utf8' });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'leak.md'), `# Leak
This mentions ${username}.
`, 'utf8');
    spawnSync('git', ['add', 'docs/leak.md'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: root, encoding: 'utf8' });
    const res = runLeakCheck({ root, allTracked: true });
    assert.equal(res.ok, false, 'expected leak-check to fail');
    assert.ok(res.hits.some((h) => h.term === username), `expected hit for ${username}: ${JSON.stringify(res.hits)}`);
  });

});
