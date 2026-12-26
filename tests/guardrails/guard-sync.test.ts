import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { pathToFileURL } from 'node:url';
import guardrailsPlugin, {
  applyCompactionContext,
  applyToolExecuteAfter,
  checkToolExecuteBefore,
  detectGitCheckoutKind,
  redactSecrets,
  resolveRealPath,
  setupGuardrails,
} from '../../plugins/ai-town-guardrails.js';
import { getRootDir } from '../../scripts/lib/common.js';
import {
  ensureHermesSkillsJunction,
  getHerdrTemplatesDir,
  normalizeMcpServersForPlatform,
  syncConfigs,
} from '../../scripts/cli/sync-configs.js';
import { buildClaudeHooks, isAiTownGuardHook, mergeClaudeSettings } from '../../scripts/lib/harness-hooks.js';
import {
  evaluatePostToolHook,
  evaluatePreToolHook,
  evaluateStopHook,
  mapHookToolName,
  parseGuardCliArgs,
} from '../../scripts/cli/guard.js';
import { readTownBootLines, resolveCurrentTask } from '../../scripts/lib/guardrails-core.js';
import { AiTownGuardrailsPlugin } from '../../plugins/ai-town-kilo-guardrails.js';
import { makeHookContext, makeTempDir, REPO_ROOT } from './_helpers.js';

describe('Hermes skills junction', () => {
  it('links ~/.hermes/skills to ai-town skills only when Hermes exists', () => {
    const home = makeTempDir();
    const root = makeTempDir();
    const linkPath = path.join(home, '.hermes', 'skills');
    const targetPath = path.join(root, 'skills');
    fs.mkdirSync(path.join(targetPath, 'token-economy'), { recursive: true });
    fs.writeFileSync(path.join(targetPath, 'token-economy', 'SKILL.md'), '# Token economy');

    ensureHermesSkillsJunction(home, root);
    assert.equal(fs.existsSync(linkPath), false);

    fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
    ensureHermesSkillsJunction(home, root);

    assert.ok(fs.lstatSync(linkPath).isSymbolicLink());
    assert.equal(
      fs.realpathSync(linkPath).toLowerCase(),
      fs.realpathSync(targetPath).toLowerCase(),
    );
    assert.ok(fs.existsSync(path.join(linkPath, 'token-economy', 'SKILL.md')));

    ensureHermesSkillsJunction(home, root); // idempotent
    assert.equal(
      fs.realpathSync(linkPath).toLowerCase(),
      fs.realpathSync(targetPath).toLowerCase(),
    );
  });
});

// ── W1: Hermes hook adapter ───────────────────────────────────────────────

describe('W2 Claude PreCompact and fresh install', () => {
  const rootDir = path.win32.join('C:', 'Users', 'tester', 'ai-town');

  const makeSyncEnv = () => {
    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();
    for (const dir of [
      'configs/claude-code',
      'configs/opencode',
      'configs/kilo',
      'configs/pi',
      'configs/hermes',
      'configs/cline',
      'configs/cline/hooks',
      'configs/antigravity',
      'configs/herdr',
      'mcp',
      'plugins',
      'town/templates/pi',
    ]) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    for (const file of [
      'configs/claude-code/settings.json',
      'configs/claude-code/CLAUDE.md',
      'configs/opencode/opencode.json',
      'configs/kilo/kilo.jsonc',
      'configs/pi/settings.json',
      'configs/hermes/config.yaml',
      'configs/cline/CLINE.md',
      'configs/cline/hooks/PreToolUse',
      'configs/antigravity/hooks.json',
      'town/templates/pi/ai-town-pi-guard.ts.template',
      'configs/herdr/settings.json',
      'configs/herdr/keys.json',
      'mcp/mcp.json',
    ]) {
      fs.copyFileSync(path.join(REPO_ROOT, file), path.join(root, file));
    }
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { opencode: 'builder' } }),
      'utf8',
    );
    return { root, home, userDir };
  };

  it('buildClaudeHooks includes PreCompact', () => {
    const hooks = buildClaudeHooks(rootDir);
    assert.ok(Array.isArray(hooks.PreCompact));
    assert.match(hooks.PreCompact![0]!.hooks![0]!.command, /scripts[\\/](?:cli[\\/])?guard\.ts.*pre-compact/);
  });

  it('passes exclude-dynamic-system-prompt-sections only to Claude read-only Herdr templates', () => {
    const { root, home, userDir } = makeSyncEnv();
    const srcDir = path.join(root, 'configs', 'herdr-core', 'templates');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(
      path.join(srcDir, 'commands.md'),
      ['SCOUT={{SCOUT_CMD}}', 'REVIEWER={{REVIEWER_CMD}}', 'BUILDER={{BUILDER_CMD}}', 'OPS={{OPS_CMD}}'].join('\n'),
    );
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({
        projectsRoot: root,
        roles: { claude: ['scout', 'reviewer', 'builder', 'ops'] },
        agents: { enabled: ['claude'] },
      }),
    );

    syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });

    const output = fs.readFileSync(path.join(getHerdrTemplatesDir(home), 'commands.md'), 'utf8');
    assert.match(output, /^SCOUT=claude --exclude-dynamic-system-prompt-sections$/m);
    assert.match(output, /^REVIEWER=claude --exclude-dynamic-system-prompt-sections$/m);
    assert.match(output, /^BUILDER=claude$/m);
    assert.match(output, /^OPS=claude$/m);
  });

  it('syncs pi skills/role/permission and herdr templates', () => {
    const { root, home, userDir } = makeSyncEnv();
    fs.cpSync(path.join(REPO_ROOT, 'configs', 'permissions'), path.join(root, 'configs', 'permissions'), { recursive: true });
    const srcDir = path.join(root, 'configs', 'herdr-core', 'templates');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'builder.md'), '# Builder\n', 'utf8');
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({
        projectsRoot: root,
        roles: { opencode: 'builder', pi: 'scout' },
        agents: { enabled: ['opencode', 'pi'] },
      }),
      'utf8',
    );

    syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });

    const pi = JSON.parse(fs.readFileSync(path.join(root, '.pi', 'settings.json'), 'utf8'));
    assert.ok(Array.isArray(pi.skills?.paths));
    assert.ok(pi.skills.paths.some((entry: string) => entry.endsWith('skills')));
    assert.equal(pi.role, undefined);
    assert.ok(pi.permission);
    const globalPi = JSON.parse(fs.readFileSync(path.join(home, '.pi', 'agent', 'settings.json'), 'utf8'));
    assert.equal(globalPi.permission, undefined);
    assert.equal(globalPi.instructions, undefined);
    assert.ok(fs.existsSync(path.join(getHerdrTemplatesDir(home), 'builder.md')));
  });

  it('syncConfigs fresh ~/.claude (dir exists, settings.json missing) creates settings + CLAUDE.md', () => {
    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();
    fs.mkdirSync(path.join(root, 'configs', 'claude-code'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'kilo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'pi'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'hermes'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'permissions'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'settings.json'),
      path.join(root, 'configs', 'claude-code', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'CLAUDE.md'),
      path.join(root, 'configs', 'claude-code', 'CLAUDE.md'),
    );
    fs.mkdirSync(path.join(root, 'mcp'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), path.join(root, 'mcp', 'mcp.json'));
    fs.mkdirSync(path.join(root, 'configs', 'herdr'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'settings.json'),
      path.join(root, 'configs', 'herdr', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'keys.json'),
      path.join(root, 'configs', 'herdr', 'keys.json'),
    );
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
      path.join(REPO_ROOT, 'configs', 'hermes', 'config.yaml'),
      path.join(root, 'configs', 'hermes', 'config.yaml'),
    );
    // Copy permissions templates
    fs.cpSync(path.join(REPO_ROOT, 'configs', 'permissions'), path.join(root, 'configs', 'permissions'), { recursive: true });
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });

    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { opencode: 'builder' } }),
      'utf8',
    );

    const res = syncConfigs({
      root,
      homeDir: home,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(res.ok, true);

    const settings = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.ok(settings.hooks?.PreCompact, 'PreCompact hook present');
    assert.ok(settings.hooks?.PreToolUse, 'PreToolUse preserved');
    assert.ok(fs.existsSync(path.join(root, '.claude', 'CLAUDE.md')), 'repo-local CLAUDE.md written');
    assert.equal(fs.existsSync(path.join(home, '.claude', 'CLAUDE.md')), false, 'global CLAUDE.md not created');
  });

  it('syncConfigs preserves existing unrelated settings and hooks', () => {
    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();
    fs.mkdirSync(path.join(root, 'configs', 'claude-code'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'kilo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'pi'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'hermes'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'settings.json'),
      path.join(root, 'configs', 'claude-code', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'CLAUDE.md'),
      path.join(root, 'configs', 'claude-code', 'CLAUDE.md'),
    );
    fs.mkdirSync(path.join(root, 'mcp'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), path.join(root, 'mcp', 'mcp.json'));
    fs.mkdirSync(path.join(root, 'configs', 'herdr'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'settings.json'),
      path.join(root, 'configs', 'herdr', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'keys.json'),
      path.join(root, 'configs', 'herdr', 'keys.json'),
    );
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
      path.join(REPO_ROOT, 'configs', 'hermes', 'config.yaml'),
      path.join(root, 'configs', 'hermes', 'config.yaml'),
    );
    const claudeDir = path.join(home, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify({
        env: { ANTHROPIC_MODEL: 'claude-3' },
        theme: 'light',
        hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'my-hook' }] }] },
      }),
      'utf8',
    );

    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { opencode: 'builder' } }),
      'utf8',
    );

    syncConfigs({
      root,
      homeDir: home,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    const settings = JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
    assert.equal(settings.env.ANTHROPIC_MODEL, 'claude-3');
    assert.equal(settings.theme, 'light');
    assert.equal(settings.hooks.SessionStart?.[0]?.hooks?.[0]?.command, 'my-hook');
    assert.ok(settings.hooks?.PreCompact, 'PreCompact added');
    assert.ok(settings.hooks?.PreToolUse, 'PreToolUse added');
  });

  it('syncConfigs does not spread seed defaults into existing settings', () => {
    const { root, home, userDir } = makeSyncEnv();
    const claudeDir = path.join(home, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify({
        customKey: 'keep',
        hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'my-hook' }] }] },
      }),
      'utf8',
    );

    const res = syncConfigs({
      root,
      homeDir: home,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(res.ok, true);

    const settings = JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
    assert.equal(settings.customKey, 'keep');
    assert.equal('theme' in settings, false, 'seed theme must not be added');
    assert.equal('env' in settings, false, 'seed env must not be added');
    assert.equal('enabledPlugins' in settings, false, 'seed enabledPlugins must not be added');
    assert.ok(settings.hooks?.PreCompact, 'PreCompact added to existing settings');
  });

  it('syncConfigs leaves non-object Claude settings untouched', () => {
    const { root, home, userDir } = makeSyncEnv();
    const claudeDir = path.join(home, '.claude');
    const settingsPath = path.join(claudeDir, 'settings.json');
    const raw = '[]\n';
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(settingsPath, raw, 'utf8');

    const res = syncConfigs({
      root,
      homeDir: home,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(settingsPath, 'utf8'), raw);
  });

  it('syncConfigs is idempotent on second run', () => {
    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();
    fs.mkdirSync(path.join(root, 'configs', 'claude-code'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'kilo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'pi'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'hermes'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'herdr'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'settings.json'),
      path.join(root, 'configs', 'claude-code', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'CLAUDE.md'),
      path.join(root, 'configs', 'claude-code', 'CLAUDE.md'),
    );
    fs.mkdirSync(path.join(root, 'mcp'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), path.join(root, 'mcp', 'mcp.json'));
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'settings.json'),
      path.join(root, 'configs', 'herdr', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'keys.json'),
      path.join(root, 'configs', 'herdr', 'keys.json'),
    );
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
      path.join(REPO_ROOT, 'configs', 'hermes', 'config.yaml'),
      path.join(root, 'configs', 'hermes', 'config.yaml'),
    );
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { opencode: 'builder' } }),
      'utf8',
    );

    const first = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    const firstContent = fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8');
    const second = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    const secondContent = fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8');
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(firstContent, secondContent);
  });

  it('pre-compact subcommand prints active town task lines and exits 0', () => {
    const townRoot = makeTempDir();
    fs.mkdirSync(path.join(townRoot, 'temp'), { recursive: true });
    fs.writeFileSync(
      path.join(townRoot, 'temp', 'town-state.json'),
      JSON.stringify({
        version: 1,
        tasks: { '004': { id: '004', status: 'running', role: 'builder', harness: 'pi' } },
      }),
      'utf8',
    );
    const res = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'pre-compact'],
      cwd: townRoot,
      stdin: Buffer.from(JSON.stringify({ cwd: townRoot }), 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: townRoot },
    });
    assert.equal(res.exitCode, 0);
    assert.match(res.stdout.toString(), /Active town tasks: 004\(builder\/pi\)/);
  });

  it('syncConfigs skips settings write when existing settings.json is malformed', () => {
    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();
    fs.mkdirSync(path.join(root, 'configs', 'claude-code'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'kilo'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'pi'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'hermes'), { recursive: true });
    fs.mkdirSync(path.join(root, 'configs', 'herdr'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'settings.json'),
      path.join(root, 'configs', 'claude-code', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'claude-code', 'CLAUDE.md'),
      path.join(root, 'configs', 'claude-code', 'CLAUDE.md'),
    );
    fs.mkdirSync(path.join(root, 'mcp'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'mcp', 'mcp.json'), path.join(root, 'mcp', 'mcp.json'));
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'settings.json'),
      path.join(root, 'configs', 'herdr', 'settings.json'),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'configs', 'herdr', 'keys.json'),
      path.join(root, 'configs', 'herdr', 'keys.json'),
    );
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
      path.join(REPO_ROOT, 'configs', 'hermes', 'config.yaml'),
      path.join(root, 'configs', 'hermes', 'config.yaml'),
    );
    const claudeDir = path.join(home, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const malformed = '{ not valid json';
    fs.writeFileSync(path.join(claudeDir, 'settings.json'), malformed, 'utf8');

    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { opencode: 'builder' } }),
      'utf8',
    );

    const res = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    assert.equal(res.ok, true);

    // Malformed user settings file must be left untouched (not merged/written).
    const stillMalformed = fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8');
    assert.equal(stillMalformed, malformed);
  });

  it('syncConfigs installs Cline/Antigravity/Pi hook targets and check-only passes', () => {
    const { root, home, userDir } = makeSyncEnv();
    fs.mkdirSync(path.join(home, '.cline'), { recursive: true });
    fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
    fs.mkdirSync(path.join(home, '.pi', 'agent', 'extensions'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({
        projectsRoot: root,
        roles: { opencode: 'builder', cline: 'builder', agy: 'builder', pi: 'scout' },
        agents: { enabled: ['opencode', 'cline', 'agy', 'pi'] },
      }),
      'utf8',
    );

    const res = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    assert.equal(res.ok, true);

    const clineRule = path.join(root, '.cline', 'rules', 'ai-town.md');
    const clineHook = path.join(home, '.cline', 'hooks', 'PreToolUse');
    const agyHooks = path.join(home, '.gemini', 'config', 'hooks.json');
    const piExt = path.join(home, '.pi', 'agent', 'extensions', 'ai-town-guard.ts');
    assert.ok(fs.existsSync(clineRule));
    assert.equal(fs.existsSync(path.join(home, '.cline', 'rules', 'ai-town.md')), false);
    assert.ok(fs.existsSync(clineHook));
    assert.ok(fs.existsSync(agyHooks));
    assert.ok(fs.existsSync(piExt));
    assert.match(fs.readFileSync(clineRule, 'utf8'), /Cline .* AI Town Instructions/);
    assert.match(fs.readFileSync(clineHook, 'utf8'), /--format cline/);
    if (process.platform !== 'win32') fs.accessSync(clineHook, fs.constants.X_OK);

    const agy = JSON.parse(fs.readFileSync(agyHooks, 'utf8'));
    const entry = Object.values(agy as Record<string, any>).find((value) => Array.isArray(value?.PreToolUse));
    assert.ok(entry);
    assert.match(String((entry as any).PreToolUse[0].hooks[0].command), /--format agy/);

    const pi = fs.readFileSync(piExt, 'utf8');
    assert.match(pi, /--format', 'pi/);

    const check = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: true, log: () => {}, error: () => {} });
    assert.equal(check.drifted, false);
  });
});

describe('Harness interoperability: role propagation, Kilo context, and POSIX MCP normalization', () => {
  it('parseGuardCliArgs extracts --role, --root, and --format hermes', () => {
      assert.deepEqual(parseGuardCliArgs(['--format', 'hermes', '--role', 'master,ops', '--root=/tmp/town']), {
        format: 'hermes',
        hermesFormat: true,
        role: 'master,ops',
        rootDir: '/tmp/town',
      });
      assert.deepEqual(parseGuardCliArgs(['--format=hermes', '--role=builder']), {
        format: 'hermes',
        hermesFormat: true,
        role: 'builder',
      });
    });

  it('guard.ts CLI enforces Memory Write-Gate using --role flag and prioritizes AI_TOWN_ROLE env', () => {
    const root = makeTempDir();
    const memoryTarget = path.join(root, 'memory', 'town', 'LEARNINGS.md');
    const payload = JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: memoryTarget },
      cwd: root,
    });
    const guardPath = path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts');

    const cleanEnv = { ...process.env, AI_TOWN_ROLE: '' };
    const blocked = Bun.spawnSync([process.execPath, guardPath, 'pre-tool', '--format', 'hermes', '--role', 'builder', '--root', root], {
      stdin: Buffer.from(payload),
      env: cleanEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(blocked.exitCode, 0);
    const blockedJson = JSON.parse(blocked.stdout.toString('utf8'));
    assert.equal(blockedJson.decision, 'block');
    assert.match(blockedJson.reason, /Memory Write-Gate/);

    // Env AI_TOWN_ROLE=builder must override CLI --role master to prevent privilege escalation
    const escalated = Bun.spawnSync([process.execPath, guardPath, 'pre-tool', '--format', 'hermes', '--role', 'master', '--root', root], {
      stdin: Buffer.from(payload),
      env: { ...process.env, AI_TOWN_ROLE: 'builder' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(escalated.exitCode, 0);
    const escalatedJson = JSON.parse(escalated.stdout.toString('utf8'));
    assert.equal(escalatedJson.decision, 'block');
    assert.match(escalatedJson.reason, /Memory Write-Gate/);

    const allowed = Bun.spawnSync([process.execPath, guardPath, 'pre-tool', '--format', 'hermes', '--role', 'ops', '--root', root], {
      stdin: Buffer.from(payload),
      env: cleanEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(allowed.exitCode, 0);
    assert.deepEqual(JSON.parse(allowed.stdout.toString('utf8')), {});
  });

  it('buildClaudeHooks and syncConfigs propagate configured roles to Claude and Hermes and wire Kilo personal context', () => {
    const rootDir = path.win32.join('C:', 'Users', 'tester', 'ai-town');
    const hooks = buildClaudeHooks(rootDir, { role: ['master', 'ops'] });
    assert.match(hooks.PreToolUse![0]!.hooks![0]!.command, /--role "master,ops"/);
    assert.ok(isAiTownGuardHook(hooks.PreToolUse![0]!.hooks![0]!.command));

    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();
    for (const dir of ['configs/claude-code', 'configs/opencode', 'configs/kilo', 'configs/pi', 'configs/hermes', 'configs/cline', 'configs/cline/hooks', 'configs/antigravity', 'configs/herdr', 'mcp', 'plugins', 'town/templates/pi', 'configs/permissions']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    for (const file of [
      'configs/claude-code/settings.json',
      'configs/claude-code/CLAUDE.md',
      'configs/opencode/opencode.json',
      'configs/kilo/kilo.jsonc',
      'configs/pi/settings.json',
      'configs/hermes/config.yaml',
      'configs/cline/CLINE.md',
      'configs/cline/hooks/PreToolUse',
      'configs/antigravity/hooks.json',
      'town/templates/pi/ai-town-pi-guard.ts.template',
      'configs/herdr/settings.json',
      'configs/herdr/keys.json',
      'mcp/mcp.json',
    ]) {
      fs.copyFileSync(path.join(REPO_ROOT, file), path.join(root, file));
    }
    // Copy permissions templates
    fs.cpSync(path.join(REPO_ROOT, 'configs', 'permissions'), path.join(root, 'configs', 'permissions'), { recursive: true });

    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { claude: 'builder', hermes: ['ops', 'scout'] } }),
      'utf8',
    );

    const res = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: false, log: () => {}, error: () => {} });
    assert.equal(res.ok, true);

    const claudeSettings = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.match(claudeSettings.hooks.PreToolUse[0].hooks[0].command, /guard\.ts" pre-tool/);

    const hermesConfig = fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8');
    assert.match(hermesConfig, /--format hermes/);

    const kiloCfg = JSON.parse(fs.readFileSync(path.join(root, 'kilo.jsonc'), 'utf8'));
    assert.ok(kiloCfg.instructions.includes(path.join(root, '.personal', 'context', 'personal-context.md')));
    const globalKiloCfg = JSON.parse(fs.readFileSync(path.join(home, '.config', 'kilo', 'kilo.jsonc'), 'utf8'));
    assert.equal(globalKiloCfg.instructions, undefined);
    assert.ok(globalKiloCfg.mcp?.['agent-memory']);
  });

  it('normalizeMcpServersForPlatform unwraps cmd.exe /c on non-Windows and preserves it on Windows', () => {
    const servers = {
      'agent-browser': { command: 'cmd.exe', args: ['/c', 'agent-browser', 'mcp'] },
      caveman: { command: 'cmd.exe', args: ['/c', '/home/user\\.caveman\\bin\\caveman-mcp'] },
    };
    const linux = normalizeMcpServersForPlatform(servers, 'linux');
    assert.equal(linux['agent-browser'].command, 'agent-browser');
    assert.deepEqual(linux['agent-browser'].args, ['mcp']);
    assert.equal(linux.caveman.command, '/home/user/.caveman/bin/caveman-mcp');
    assert.deepEqual(linux.caveman.args, []);

    const win = normalizeMcpServersForPlatform(servers, 'win32');
    assert.equal(win['agent-browser'].command, 'cmd.exe');
  });
});
