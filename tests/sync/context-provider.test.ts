import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { getRootDir, getUserPrefsDir, loadLocalConfig } from '../../scripts/lib/common.js';
import {
  createContextProvider,
  formatPersonalContextMarkdown,
} from '../../scripts/adapters/context-provider.js';
import {
  getRtkConfigTarget,
  MARKER_END,
  MARKER_START,
  syncConfigs,
} from '../../scripts/cli/sync-configs.js';

const REPO_ROOT = getRootDir();
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-m2-'));
  tempDirs.push(dir);
  return dir;
}

function createFakeRepo() {
  const root = makeTempDir();
  fs.mkdirSync(path.join(root, 'mcp'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'opencode'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'kilo'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'pi'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'herdr'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'hermes'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'claude-code'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'rtk'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'permissions'), { recursive: true });

  fs.copyFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), path.join(root, 'mcp', 'mcp.json'));
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'opencode', 'opencode.json'),
    path.join(root, 'configs', 'opencode', 'opencode.json'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'kilo', 'kilo.jsonc'),
    path.join(root, 'configs', 'kilo', 'kilo.jsonc'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'pi', 'settings.json'),
    path.join(root, 'configs', 'pi', 'settings.json'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'herdr', 'settings.json'),
    path.join(root, 'configs', 'herdr', 'settings.json'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'herdr', 'keys.json'),
    path.join(root, 'configs', 'herdr', 'keys.json'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'hermes', 'config.yaml'),
    path.join(root, 'configs', 'hermes', 'config.yaml'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'claude-code', 'CLAUDE.md'),
    path.join(root, 'configs', 'claude-code', 'CLAUDE.md'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'configs', 'rtk', 'config.toml'),
    path.join(root, 'configs', 'rtk', 'config.toml'),
  );
  // Copy permissions templates
  fs.cpSync(path.join(REPO_ROOT, 'configs', 'permissions'), path.join(root, 'configs', 'permissions'), { recursive: true });

  return root;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('USER_PREFS_DIR resolution & preferences loading', () => {
  it('resolves AI_TOWN_USER_DIR from .env and prefers USER_PREFS_DIR/local.config.json', () => {
    const repoRoot = makeTempDir();
    const userDir = makeTempDir();

    fs.writeFileSync(
      path.join(repoRoot, '.env'),
      `AI_TOWN_ROOT=${repoRoot}\nAI_TOWN_USER_DIR=${userDir}\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(repoRoot, 'local.config.json'),
      JSON.stringify({ projectsRoot: 'C:\\RepoProjects', personalization: { ownerName: 'RepoUser' } }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(userDir, 'local.config.json'),
      JSON.stringify({ projectsRoot: 'C:\\UserProjects', personalization: { ownerName: 'ExternalUser' } }),
      'utf8',
    );

    assert.equal(getUserPrefsDir(repoRoot, null, {}), userDir);
    const cfg = loadLocalConfig(repoRoot, { env: {} });
    assert.equal(cfg.configPath, path.join(userDir, 'local.config.json'));
    assert.equal(cfg.personalization.ownerName, 'ExternalUser');
    assert.equal(fs.existsSync(path.join(repoRoot, 'local.config.json')), true);
  });

  it('defaults user dir to .personal and loads .personal/local.config.json', () => {
    const repoRoot = makeTempDir();
    const personalDir = path.join(repoRoot, '.personal');
    fs.mkdirSync(path.join(personalDir, 'preferences'), { recursive: true });
    fs.writeFileSync(
      path.join(personalDir, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        personalization: { ownerName: 'LocalUser' },
      }),
      'utf8',
    );

    assert.equal(getUserPrefsDir(repoRoot, null, {}), personalDir);
    const cfg = loadLocalConfig(repoRoot, { env: {} });
    assert.equal(cfg.configPath, path.join(personalDir, 'local.config.json'));
    assert.equal(cfg.personalization.ownerName, 'LocalUser');
    const provider = createContextProvider({ root: repoRoot, config: cfg });
    assert.equal(provider.detect().prefsDir, path.join(personalDir, 'preferences'));
    assert.equal(
      provider.syncInstructionHook('opencode').projectionPath,
      path.join(personalDir, 'context', 'personal-context.md'),
    );
  });

  it('reads preferences/*.md read-only, merges with local.config.json, and bounds markdown', () => {
    const repoRoot = makeTempDir();
    const userDir = makeTempDir();
    const prefsDir = path.join(userDir, 'preferences');
    fs.mkdirSync(prefsDir, { recursive: true });

    fs.writeFileSync(
      path.join(repoRoot, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        personalization: { ownerName: 'Shivam', commitStyle: 'conventional' },
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(prefsDir, 'IDENTITY.md'),
      '# Identity\n<!-- hidden comment -->\nBuilder focused on Windows tooling.\n',
      'utf8',
    );
    fs.writeFileSync(path.join(prefsDir, 'DA_IDENTITY.md'), '# DA\nBe direct.\n', 'utf8');
    fs.writeFileSync(path.join(prefsDir, 'TELOS.md'), '# TELOS\nShip clean M2.\n', 'utf8');

    const provider = createContextProvider({ root: repoRoot, userPrefsDir: userDir });
    const detected = provider.detect();
    assert.equal(detected.provider, 'user-preferences');
    assert.deepEqual(detected.filesFound, ['IDENTITY.md', 'DA_IDENTITY.md', 'TELOS.md']);

    const ctx = provider.getPersonalContext();
    assert.equal(ctx.source, 'user-preferences');
    assert.equal(ctx.ownerName, 'Shivam');
    assert.match((ctx.documents as Record<string, string>)['IDENTITY.md']!, /Builder focused on Windows tooling/);

    const md = formatPersonalContextMarkdown(ctx);
    assert.match(md, /Owner:\*\* Shivam/);
    assert.match(md, /## IDENTITY/);
    assert.match(md, /## DA_IDENTITY/);
    assert.match(md, /## TELOS/);
    assert.doesNotMatch(md, /hidden comment/);

    const bounded = provider.formatPersonalContextMarkdown({ maxChars: 140 });
    assert.ok(bounded.length <= 145);
    assert.match(bounded, /\.\.\.\[truncated\]/);
  });

  it('falls back gracefully to local.config.json when USER_PREFS_DIR is missing', () => {
    const repoRoot = makeTempDir();
    const missingUserDir = path.join(makeTempDir(), 'does-not-exist');
    fs.writeFileSync(
      path.join(repoRoot, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        personalization: { ownerName: 'Standalone', notes: 'Fallback works' },
      }),
      'utf8',
    );

    const provider = createContextProvider({ root: repoRoot, userPrefsDir: missingUserDir });
    const detected = provider.detect();
    assert.equal(detected.available, true);
    assert.equal(detected.provider, 'native');
    assert.deepEqual(detected.filesFound, []);

    const md = provider.formatPersonalContextMarkdown();
    assert.match(md, /Standalone/);
    assert.match(md, /Fallback works/);
  });

  it('returns canonical shared memory path and project tags for project context', () => {
    const repoRoot = makeTempDir();
    const projectDir = path.join(repoRoot, 'memory', 'projects', 'demo');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'notes.md'), '---\nupdated: 2026-11-30\nstale_after_days: 30\n---\n\n# Demo\n', 'utf8');

    const provider = createContextProvider({ root: repoRoot });
    const ctx = provider.getProjectContext('demo');
    assert.equal(ctx.project, 'demo');
    assert.equal(ctx.hasIsolatedDb, false);
    assert.deepEqual(ctx.memoryTags, ['project:demo']);
    assert.equal(ctx.canonicalMemoryDbPath, path.join(repoRoot, 'memory', 'agent-memory-db'));
  });
});

describe('Non-destructive sync-configs.ts (markers, .ai-town.bak, OpenCode projection)', () => {
  it('syncs town CLAUDE.md and opencode.json repo-locally, strips legacy global markers, and keeps global MCPs', () => {
    const root = createFakeRepo();
    const homeDir = makeTempDir();
    const userDir = makeTempDir();
    const prefsDir = path.join(userDir, 'preferences');
    fs.mkdirSync(prefsDir, { recursive: true });
    fs.writeFileSync(path.join(prefsDir, 'IDENTITY.md'), '# Identity\nShip cleanly.\n', 'utf8');

    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        roles: { opencode: 'builder' },
        personalization: { ownerName: 'Shivam' },
      }),
      'utf8',
    );

    const claudeDir = path.join(homeDir, '.claude');
    const globalClaudeMdPath = path.join(claudeDir, 'CLAUDE.md');
    const globalOpenCodePath = path.join(homeDir, '.config', 'opencode', 'opencode.json');
    const repoClaudeMdPath = path.join(root, '.claude', 'CLAUDE.md');
    const repoOpenCodePath = path.join(root, 'opencode.json');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(path.dirname(globalOpenCodePath), { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'settings.json'), '{}\n', 'utf8');
    fs.writeFileSync(
      globalClaudeMdPath,
      `# My Existing Claude Rules\nKeep me intact.\n\n${MARKER_START}\nOld global town rules\n${MARKER_END}\n`,
      'utf8',
    );
    fs.writeFileSync(globalOpenCodePath, '{"legacy": true}\n', 'utf8');

    const logs = [];
    const errs = [];
    const first = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: false,
      log: (m: any) => logs.push(m),
      error: (m: any) => errs.push(m),
    });
    assert.equal(first.ok, true);

    assert.equal(fs.readFileSync(`${globalOpenCodePath}.ai-town.bak`, 'utf8'), '{"legacy": true}\n');

    // Global CLAUDE.md had legacy ai-town markers stripped while preserving user text
    assert.equal(
      fs.readFileSync(globalClaudeMdPath, 'utf8'),
      '# My Existing Claude Rules\nKeep me intact.\n',
    );

    // Repo-local .claude/CLAUDE.md holds the marker-bounded town instructions
    const syncedClaude = fs.readFileSync(repoClaudeMdPath, 'utf8');
    assert.ok(syncedClaude.includes(MARKER_START));
    assert.ok(syncedClaude.includes(MARKER_END));

    // Projected personal context wired into repo-local opencode.json, NOT global opencode.json
    const projectedPath = path.join(root, '.personal', 'context', 'personal-context.md');
    assert.equal(fs.existsSync(projectedPath), true);
    assert.match(fs.readFileSync(projectedPath, 'utf8'), /Ship cleanly/);
    const syncedRepoOpenCode = JSON.parse(fs.readFileSync(repoOpenCodePath, 'utf8'));
    assert.ok(syncedRepoOpenCode.instructions.includes(projectedPath));
    assert.ok(syncedRepoOpenCode.permission);

    const syncedGlobalOpenCode = JSON.parse(fs.readFileSync(globalOpenCodePath, 'utf8'));
    assert.ok(syncedGlobalOpenCode.mcp?.['agent-memory']);
    assert.equal(syncedGlobalOpenCode.permission, undefined);
    assert.equal(syncedGlobalOpenCode.skills, undefined);
    assert.ok(!(syncedGlobalOpenCode.instructions ?? []).some((p: string) => p.includes(projectedPath)));

    // Idempotent second sync makes zero changes
    const second = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(second.synced.length, 0);

    // Editing repo-local CLAUDE.md outside markers passes --check
    const withOutside = `# Custom Local Header\n\n${syncedClaude}`;
    fs.writeFileSync(repoClaudeMdPath, withOutside, 'utf8');
    const checkAfterOutsideEdit = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: true,
      log: () => {},
      error: (m: any) => errs.push(m),
    });
    assert.equal(checkAfterOutsideEdit.drifted, false);

    // Editing inside markers triggers DRIFT in --check
    fs.writeFileSync(repoClaudeMdPath, withOutside.replace('Read and follow', 'Tampered:'), 'utf8');
    const checkAfterInsideEdit = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: true,
      log: () => {},
      error: () => {},
    });
    assert.equal(checkAfterInsideEdit.drifted, true);
    assert.ok(checkAfterInsideEdit.driftedTargets.includes(repoClaudeMdPath));

    // Re-syncing preserves outside user edit AND original .ai-town.bak
    syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    const repairedClaude = fs.readFileSync(repoClaudeMdPath, 'utf8');
    assert.match(repairedClaude, /# Custom Local Header/);
    assert.equal(
      fs.readFileSync(`${globalOpenCodePath}.ai-town.bak`, 'utf8'),
      '{"legacy": true}\n',
    );

    // CRLF global marker-only file (e.g. ~/.cline/rules/ai-town.md) is deleted cleanly on sync
    const globalClineRule = path.join(homeDir, '.cline', 'rules', 'ai-town.md');
    fs.mkdirSync(path.dirname(globalClineRule), { recursive: true });
    fs.writeFileSync(globalClineRule, `${MARKER_START}\r\nCRLF town rules\r\n${MARKER_END}\r\n`, 'utf8');
    const crlfGlobalClaude = `# Keep CRLF\r\n\r\n${MARKER_START}\r\nCRLF town\r\n${MARKER_END}\r\n`;
    fs.writeFileSync(globalClaudeMdPath, crlfGlobalClaude, 'utf8');
    syncConfigs({ root, homeDir, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    assert.equal(fs.existsSync(globalClineRule), false);
    assert.equal(fs.readFileSync(globalClaudeMdPath, 'utf8'), '# Keep CRLF\r\n');
  });
});

describe('RTK config sync', () => {
  it('syncs the town-owned config to the OS config path by default', () => {
    const root = createFakeRepo();
    const homeDir = makeTempDir();
    const userDir = makeTempDir();
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: 'C:\\Projects', roles: { opencode: 'master' } }),
      'utf8',
    );

    const result = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(result.ok, true);

    const target = getRtkConfigTarget(homeDir);
    assert.equal(fs.existsSync(target), true);
    assert.equal(
      fs.readFileSync(target, 'utf8'),
      fs.readFileSync(path.join(root, 'configs', 'rtk', 'config.toml'), 'utf8'),
    );
    assert.equal(
      syncConfigs({ root, homeDir, userPrefsDir: userDir, checkOnly: true, log: () => {}, error: () => {} }).drifted,
      false,
    );
  });

  it('does not sync RTK config when the integration is disabled', () => {
    const root = createFakeRepo();
    const homeDir = makeTempDir();
    const userDir = makeTempDir();
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        roles: { opencode: 'master' },
        integrations: { rtk: { enabled: false } },
      }),
      'utf8',
    );

    const result = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(result.ok, true);
    assert.equal(fs.existsSync(getRtkConfigTarget(homeDir)), false);
  });
});

describe('Hermes MCP config sync', () => {
  it('renders mcp_servers YAML including agent-browser and MEMORY_DB_PATH into ~/.hermes/config.yaml and stays clean on --check', () => {
    const root = createFakeRepo();
    const homeDir = makeTempDir();
    const userDir = makeTempDir();
    fs.mkdirSync(path.join(homeDir, '.hermes'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: 'C:\\Projects', roles: { hermes: 'ops' } }),
      'utf8',
    );

    const result = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(result.ok, true);

    const hermesConfigPath = path.join(homeDir, '.hermes', 'config.yaml');
    const hermesConfig = fs.readFileSync(hermesConfigPath, 'utf8');
    assert.doesNotMatch(hermesConfig, /^mcp:\s*$/m);
    assert.match(hermesConfig, /^mcp_servers:/m);
    assert.match(hermesConfig, /^  agent-browser:\r?\n    command: "[^"]*agent-browser[^"]*"\r?\n    args: \["mcp","--tools","core"\]/m);
    assert.match(hermesConfig, /MEMORY_DB_PATH:/);
    assert.ok(hermesConfig.includes(JSON.stringify(path.join(root, 'memory', 'agent-memory-db'))));

    const check = syncConfigs({
      root,
      homeDir,
      userPrefsDir: userDir,
      checkOnly: true,
      log: () => {},
      error: () => {},
    });
    assert.equal(check.drifted, false);
  });

  it('prefers single .personal/profile.md and supports core vs full tiers', () => {
    const rootDir = makeTempDir();
    const userDir = makeTempDir();
    fs.writeFileSync(
      path.join(userDir, 'profile.md'),
      [
        '---',
        'owner: TestOwner',
        '---',
        '# Profile',
        '',
        '## Preferences',
        '- Keep diffs minimal.',
        '',
        '## Master Context (on-demand)',
        '- Long-term strategy note.',
        '',
      ].join('\n'),
      'utf8',
    );
    const provider = createContextProvider({ root: rootDir, userPrefsDir: userDir });
    const ctx = provider.getPersonalContext();
    assert.deepEqual(ctx.filesFound, ['profile.md']);
    const core = provider.formatPersonalContextMarkdown({ tier: 'core' });
    assert.match(core, /Keep diffs minimal/);
    assert.doesNotMatch(core, /Long-term strategy note/);
    const full = provider.formatPersonalContextMarkdown({ tier: 'full' });
    assert.match(full, /Long-term strategy note/);
  });
});
