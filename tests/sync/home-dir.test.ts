import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { getHomeDir, loadLocalConfig, resolveStatePath, resolveStateWritePath } from '../../scripts/lib/common.js';
import { migrateHome } from '../../scripts/cli/bootstrap.js';
import { getRootDir } from '../../scripts/lib/common.js';
import { syncConfigs } from '../../scripts/cli/sync-configs.js';

const REPO_ROOT = getRootDir();
const tempDirs: string[] = [];
const envBackup = process.env.AI_TOWN_HOME;

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-home-'));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  if (envBackup === undefined) delete process.env.AI_TOWN_HOME;
  else process.env.AI_TOWN_HOME = envBackup;
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function createFakeRepo() {
  const root = makeTempDir();
  for (const rel of ['mcp', 'configs/opencode', 'configs/kilo', 'configs/pi', 'configs/herdr', 'configs/hermes', 'configs/claude-code', 'configs/rtk', 'configs/permissions']) {
    fs.mkdirSync(path.join(root, rel), { recursive: true });
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), path.join(root, 'mcp', 'mcp.json'));
  for (const [src, dest] of [
    ['configs/opencode/opencode.json', 'configs/opencode/opencode.json'],
    ['configs/kilo/kilo.jsonc', 'configs/kilo/kilo.jsonc'],
    ['configs/pi/settings.json', 'configs/pi/settings.json'],
    ['configs/herdr/settings.json', 'configs/herdr/settings.json'],
    ['configs/herdr/keys.json', 'configs/herdr/keys.json'],
    ['configs/hermes/config.yaml', 'configs/hermes/config.yaml'],
    ['configs/claude-code/CLAUDE.md', 'configs/claude-code/CLAUDE.md'],
    ['configs/rtk/config.toml', 'configs/rtk/config.toml'],
  ]) fs.copyFileSync(path.join(REPO_ROOT, src!), path.join(root, dest!));
  fs.cpSync(path.join(REPO_ROOT, 'configs', 'permissions'), path.join(root, 'configs', 'permissions'), { recursive: true });
  return root;
}

describe('AI_TOWN_HOME state path resolution', () => {
  it('getHomeDir defaults to <root>/.user and honors AI_TOWN_HOME', () => {
    const root = makeTempDir();
    delete process.env.AI_TOWN_HOME;
    assert.equal(getHomeDir(root), path.join(root, '.user'));
    const custom = path.join(root, 'my-home');
    process.env.AI_TOWN_HOME = custom;
    assert.equal(getHomeDir(root), custom);
    delete process.env.AI_TOWN_HOME;
  });

  it('resolveStatePath prefers AI_TOWN_HOME when present, falls back to legacy', () => {
    const root = makeTempDir();
    const home = path.join(root, '.user');
    delete process.env.AI_TOWN_HOME;
    // legacy-only
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });
    fs.writeFileSync(path.join(root, '.personal', 'profile.md'), 'x', 'utf8');
    assert.equal(resolveStatePath(root, 'profile.md', '.personal/profile.md'), path.join(root, '.personal', 'profile.md'));

    // home exists without config -> read-old-path fallback for files missing in home
    fs.mkdirSync(home, { recursive: true });
    assert.equal(resolveStatePath(root, 'profile.md', '.personal/profile.md'), path.join(root, '.personal', 'profile.md'));
    // migrated home (config.json present) -> prefer home
    fs.writeFileSync(path.join(home, 'config.json'), '{}', 'utf8');
    assert.equal(resolveStatePath(root, 'config.json', '.personal/local.config.json'), path.join(home, 'config.json'));

    // env set forces home target (even if missing) for write-target semantics? resolveStatePath returns home path when preferHome and legacy missing
    process.env.AI_TOWN_HOME = home;
    assert.equal(resolveStatePath(root, 'missing.txt', 'nope.txt'), path.join(home, 'missing.txt'));
    delete process.env.AI_TOWN_HOME;
  });

  it('resolveStateWritePath always targets AI_TOWN_HOME', () => {
    const root = makeTempDir();
    delete process.env.AI_TOWN_HOME;
    assert.equal(resolveStateWritePath(root, 'config.json'), path.join(root, '.user', 'config.json'));
    process.env.AI_TOWN_HOME = 'C:/tmp/aitown-home';
    assert.equal(resolveStateWritePath(root, 'config.json'), path.resolve('C:/tmp/aitown-home', 'config.json'));
    delete process.env.AI_TOWN_HOME;
  });

  it('loadLocalConfig prefers $AI_TOWN_HOME/config.json with legacy fallback', () => {
    const root = makeTempDir();
    delete process.env.AI_TOWN_HOME;
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });
    fs.writeFileSync(path.join(root, '.personal', 'local.config.json'), JSON.stringify({ projectsRoot: root, personalization: { ownerName: 'Legacy' } }), 'utf8');
    let cfg = loadLocalConfig(root, { env: {} });
    assert.equal(cfg.personalization.ownerName, 'Legacy');
    assert.equal(cfg.configPath, path.join(root, '.personal', 'local.config.json'));

    const home = path.join(root, '.user');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ projectsRoot: root, personalization: { ownerName: 'Home' } }), 'utf8');
    process.env.AI_TOWN_HOME = home;
    cfg = loadLocalConfig(root, { env: {} });
    assert.equal(cfg.personalization.ownerName, 'Home');
    assert.equal(cfg.configPath, path.join(home, 'config.json'));
    delete process.env.AI_TOWN_HOME;
  });
});

describe('sync-configs renders {{AI_TOWN_HOME}} and mcp uses home db path', () => {
  it('renders AI_TOWN_HOME into MCP config and template uses {{AI_TOWN_HOME}}/memory/db', () => {
    const mcp = fs.readFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), 'utf8');
    assert.match(mcp, /\{\{AI_TOWN_HOME\}\}\/memory\/db/);

    const root = createFakeRepo();
    const homeDir = makeTempDir();
    const userDir = makeTempDir();
    const aiTownHome = path.join(makeTempDir(), 'state-home');
    process.env.AI_TOWN_HOME = aiTownHome;
    fs.writeFileSync(path.join(root, 'local.config.json'), JSON.stringify({ projectsRoot: 'C:\\Projects', roles: { opencode: 'builder' } }), 'utf8');

    const res = syncConfigs({ root, homeDir, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    assert.equal(res.ok, true);
    const rendered = JSON.parse(fs.readFileSync(path.join(homeDir, '.config', 'opencode', 'opencode.json'), 'utf8'));
    assert.equal(rendered.mcp['agent-memory'].environment.MEMORY_DB_PATH, path.join(aiTownHome, 'memory', 'db'));
    delete process.env.AI_TOWN_HOME;
  });
});

describe('bootstrap --migrate-home', () => {
  it('copies local state into AI_TOWN_HOME non-destructively', () => {
    const root = makeTempDir();
    const home = path.join(root, '.user');
    process.env.AI_TOWN_HOME = home;
    // seed legacy state
    fs.mkdirSync(path.join(root, '.personal', 'context'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'agent-memory-db'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'demo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', '_example'), { recursive: true });
    fs.mkdirSync(path.join(root, 'work', 'T-1'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.mkdirSync(path.join(root, 'evals', 'results'), { recursive: true });
    fs.writeFileSync(path.join(root, '.personal', 'local.config.json'), '{"projectsRoot":"x"}', 'utf8');
    fs.writeFileSync(path.join(root, '.personal', 'profile.md'), 'profile', 'utf8');
    fs.writeFileSync(path.join(root, '.personal', 'context', 'personal-context.md'), 'ctx', 'utf8');
    fs.writeFileSync(path.join(root, '.env'), 'AI_TOWN_ROOT=x\n', 'utf8');
    fs.writeFileSync(path.join(root, 'memory', 'agent-memory-db', 'data.bin'), 'db', 'utf8');
    fs.writeFileSync(path.join(root, 'memory', 'projects', 'demo', 'notes.md'), 'notes', 'utf8');
    fs.writeFileSync(path.join(root, 'memory', 'projects', '_example', 'notes.md'), 'ex', 'utf8');
    fs.writeFileSync(path.join(root, 'work', 'T-1', 'task.md'), 'task', 'utf8');
    fs.writeFileSync(path.join(root, 'temp', 'x.txt'), 'tmp', 'utf8');
    fs.writeFileSync(path.join(root, 'evals', 'results', 'r.json'), '{}', 'utf8');

    migrateHome(false, root, home);

    assert.equal(fs.readFileSync(path.join(home, 'config.json'), 'utf8'), '{"projectsRoot":"x"}');
    assert.equal(fs.readFileSync(path.join(home, 'profile.md'), 'utf8'), 'profile');
    assert.equal(fs.readFileSync(path.join(home, 'context', 'personal-context.md'), 'utf8'), 'ctx');
    assert.equal(fs.readFileSync(path.join(home, '.env'), 'utf8'), 'AI_TOWN_ROOT=x\n');
    assert.equal(fs.readFileSync(path.join(home, 'memory', 'db', 'data.bin'), 'utf8'), 'db');
    assert.equal(fs.readFileSync(path.join(home, 'memory', 'projects', 'demo', 'notes.md'), 'utf8'), 'notes');
    assert.equal(fs.existsSync(path.join(home, 'memory', 'projects', '_example')), false);
    assert.equal(fs.readFileSync(path.join(home, 'work', 'T-1', 'task.md'), 'utf8'), 'task');
    assert.equal(fs.readFileSync(path.join(home, 'temp', 'x.txt'), 'utf8'), 'tmp');
    assert.equal(fs.readFileSync(path.join(home, 'evals', 'results', 'r.json'), 'utf8'), '{}');

    // non-destructive: old paths still exist
    assert.equal(fs.existsSync(path.join(root, '.personal', 'local.config.json')), true);
    assert.equal(fs.existsSync(path.join(root, 'memory', 'agent-memory-db', 'data.bin')), true);

    // no-clobber
    fs.writeFileSync(path.join(home, 'config.json'), '{"projectsRoot":"changed"}', 'utf8');
    migrateHome(false, root, home);
    assert.equal(fs.readFileSync(path.join(home, 'config.json'), 'utf8'), '{"projectsRoot":"changed"}');
    delete process.env.AI_TOWN_HOME;
  });
});
