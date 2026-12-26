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
} from '../plugins/ai-town-guardrails.js';
import { getRootDir } from '../scripts/lib/common.js';
import {
  ensureHermesSkillsJunction,
  getHerdrTemplatesDir,
  normalizeMcpServersForPlatform,
  syncConfigs,
} from '../scripts/cli/sync-configs.js';
import { buildClaudeHooks, isAiTownGuardHook, mergeClaudeSettings } from '../scripts/lib/harness-hooks.js';
import {
  evaluatePostToolHook,
  evaluatePreToolHook,
  evaluateStopHook,
  mapHookToolName,
  parseGuardCliArgs,
} from '../scripts/cli/guard.js';
import { readTownBootLines, resolveCurrentTask } from '../scripts/lib/guardrails-core.js';
import { AiTownGuardrailsPlugin } from '../plugins/ai-town-kilo-guardrails.js';

const REPO_ROOT = getRootDir();
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-m3-'));
  tempDirs.push(dir);
  return dir;
}

function makeHookContext() {
  const hooks: Record<string, any> = {};
  return {
    hooks,
    ctx: {
      tool: { hook: async (name: any, cb: any) => { hooks[`tool.${name}`] = cb; } },
      session: { hook: async (name: any, cb: any) => { hooks[`session.${name}`] = cb; } },
    },
  };
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('OpenCode guardrail plugin rules', () => {
  const homeDir = 'C:\\Users\\tester';
  const rootDir = 'C:\\Users\\tester\\ai-town';
  const userPrefsDir = 'C:\\Users\\tester\\.ai-town';

  it('exports an OpenCode v2 plugin definition', () => {
    assert.equal(typeof guardrailsPlugin, 'object');
    assert.equal(guardrailsPlugin.id, 'ai-town.guardrails');
    assert.equal(guardrailsPlugin.setup, setupGuardrails);
  });

  it('blocks .env, ~/.ssh, and private keys while allowing .env.example', () => {
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'read', args: { filePath: `${rootDir}\\.env` }, homeDir, rootDir, userPrefsDir }),
      /\.env secret file/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'write', args: { filePath: `${rootDir}\\.env.local` }, homeDir, rootDir, userPrefsDir }),
      /\.env secret file/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'bash', args: { command: 'cat .env' }, homeDir, rootDir, userPrefsDir }),
      /\.env files/,
    );

    assert.doesNotThrow(() =>
      checkToolExecuteBefore({ tool: 'read', args: { filePath: `${rootDir}\\.env.example` }, homeDir, rootDir, userPrefsDir }),
    );
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({ tool: 'bash', args: { command: 'Get-Content .env.example' }, homeDir, rootDir, userPrefsDir }),
    );

    for (const secretPath of [
      '~/.ssh/config',
      `${homeDir}\\.ssh\\known_hosts`,
      `${rootDir}\\certs\\server.pem`,
      `${rootDir}\\api.key`,
      `${homeDir}\\id_rsa`,
      `${homeDir}\\id_ed25519`,
    ]) {
      assert.throws(
        () => checkToolExecuteBefore({ tool: 'read', args: { filePath: secretPath }, homeDir, rootDir, userPrefsDir }),
        /prohibited/,
      );
    }

    assert.throws(
      () => checkToolExecuteBefore({ tool: 'bash', args: { command: 'type ~/.ssh/id_ed25519' }, homeDir, rootDir, userPrefsDir }),
      /prohibited/,
    );
  });

  it('blocks writes to .personal/preferences/ and legacy user dirs while allowing reads', () => {
    const prefFile = `${userPrefsDir}\\preferences\\TELOS.md`;
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({ tool: 'read', args: { filePath: prefFile }, homeDir, rootDir, userPrefsDir }),
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'edit', args: { filePath: prefFile }, homeDir, rootDir, userPrefsDir }),
      /read-only preferences/,
    );
  });

  it('blocks shell writes to legacy and .personal preference directories', () => {
    for (const cmd of [
      'Set-Content C:\\Users\\tester\\.ai-town\\preferences\\TELOS.md "x"',
      'Set-Content C:\\Users\\tester\\ai-town\\.personal\\preferences\\TELOS.md "x"',
    ]) {
      assert.throws(
        () => checkToolExecuteBefore({ tool: 'bash', args: { command: cmd }, homeDir, rootDir, userPrefsDir }),
        /writes to personal preferences directory are prohibited/,
      );
    }
  });

  it('enforces Memory Write-Gate for builder/scout vs master/ops', () => {
    const memTarget = `${rootDir}\\memory\\projects\\demo\\notes.md`;

    for (const role of ['builder', 'scout', '']) {
      assert.throws(
        () =>
          checkToolExecuteBefore({
            tool: 'write',
            args: { filePath: memTarget },
            homeDir,
            rootDir,
            userPrefsDir,
            role,
          }),
        /Memory Write-Gate/,
      );
    }

    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'read',
        args: { filePath: memTarget },
        homeDir,
        rootDir,
        userPrefsDir,
        role: 'builder',
      }),
    );

    for (const role of ['master', 'ops']) {
      assert.doesNotThrow(() =>
        checkToolExecuteBefore({
          tool: 'write',
          args: { filePath: memTarget },
          homeDir,
          rootDir,
          userPrefsDir,
          role,
        }),
      );
    }
  });


  it('enforces Memory Write-Gate for town memory', () => {
    const townTarget = `${rootDir}\\memory\\town\\LEARNINGS.md`;
    for (const role of ['builder', 'scout', '']) {
      assert.throws(
        () =>
          checkToolExecuteBefore({
            tool: 'write',
            args: { filePath: townTarget },
            homeDir,
            rootDir,
            userPrefsDir,
            role,
          }),
        /Memory Write-Gate/,
      );
    }
    for (const role of ['master', 'ops']) {
      assert.doesNotThrow(() =>
        checkToolExecuteBefore({
          tool: 'write',
          args: { filePath: townTarget },
          homeDir,
          rootDir,
          userPrefsDir,
          role,
        }),
      );
    }
    assert.throws(
      () =>
        checkToolExecuteBefore({
          tool: 'bash',
          args: { command: `Set-Content ${townTarget} "x"` },
          homeDir,
          rootDir,
          userPrefsDir,
          role: 'builder',
        }),
      /Memory Write-Gate/,
    );
  });

  it('enforces Memory Write-Gate for agent-memory-db and fallback path args', () => {
    const dbTarget = `${rootDir}\\memory\\agent-memory-db\\data.lance`;
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'write', args: { destination: dbTarget }, homeDir, rootDir, userPrefsDir, role: 'builder' }),
      /agent-memory-db/,
    );
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({ tool: 'write', args: { destination: dbTarget }, homeDir, rootDir, userPrefsDir, role: 'master' }),
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'write', args: { filepath: `${rootDir}\\memory\\projects\\demo\\notes.md` }, homeDir, rootDir, userPrefsDir, role: 'builder' }),
      /Memory Write-Gate/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'write', args: { destination: `${rootDir}\\.env` }, homeDir, rootDir, userPrefsDir, role: 'master' }),
      /\.env secret file/,
    );
  });

  it('redacts secret patterns in the v2 execute.after result', () => {
    const fakeSk = ['sk', 'proj', 'abc123def456ghi789jkl012'].join('-');
    const fakeGh = ['ghp', '1234567890abcdefghij1234567890ab'].join('_');
    const fakeAwsId = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const fakeAwsSecret = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
    const fakeGoogle = ['AIza', 'SyDummyKeyValue1234567890abcd'].join('');
    const raw = [
      ['-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEAtest', '-----END RSA PRIVATE KEY-----'].join('\n'),
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456',
      `OPENAI=${fakeSk}`,
      `GH=${fakeGh}`,
      `GOOGLE=${fakeGoogle}`,
      `AWS_ID=${fakeAwsId}`,
      `aws_secret_access_key=${fakeAwsSecret}`,
    ].join('\n');

    const cleaned = redactSecrets(raw);
    assert.doesNotMatch(cleaned, /BEGIN RSA PRIVATE KEY/);
    assert.doesNotMatch(cleaned, /eyJhbGciOiJIUzI1NiJ9/);
    assert.ok(!cleaned.includes(fakeSk));
    assert.ok(!cleaned.includes(fakeGh));
    assert.ok(!cleaned.includes(fakeGoogle));
    assert.ok(!cleaned.includes(fakeAwsId));
    assert.ok(!cleaned.includes(fakeAwsSecret));
    assert.match(cleaned, /\[REDACTED\]/);

    const event = {
      tool: 'shell',
      status: 'completed',
      input: { command: 'echo ok' },
      result: {
        content: `token=${fakeGh}`,
        output: `token=${fakeSk}`,
      },
    };
    applyToolExecuteAfter(event);
    assert.equal(event.result.content, 'token=[REDACTED]');
    assert.equal(event.result.output, 'token=[REDACTED]');
  });

  it('tracks modified files and temp/tasks briefs across v2 hooks for compaction recovery', async () => {
    const { hooks, ctx } = makeHookContext();
    await setupGuardrails(ctx, { homeDir, rootDir, userPrefsDir, role: 'builder' });

    await hooks['tool.execute.before']({
      tool: 'read',
      id: 'c1',
      input: { filePath: `${rootDir}\\temp\\tasks\\001-builder.md` },
    });
    await hooks['tool.execute.after']({
      tool: 'read',
      id: 'c1',
      status: 'completed',
      input: { filePath: `${rootDir}\\temp\\tasks\\001-builder.md` },
      result: { content: 'Task brief loaded' },
    });

    await hooks['tool.execute.before']({
      tool: 'edit',
      id: 'c2',
      input: { filePath: `${rootDir}\\src\\index.js` },
    });
    await hooks['tool.execute.after']({
      tool: 'edit',
      id: 'c2',
      status: 'completed',
      input: { filePath: `${rootDir}\\src\\index.js` },
      result: { content: 'Updated src/index.js' },
    });

    const compactEvent: { system: any[] } = { system: [] };
    await hooks['session.compaction'](compactEvent);
    assert.equal(compactEvent.system.length, 1);
    assert.match(compactEvent.system[0].text, /001-builder\.md/);
    assert.match(compactEvent.system[0].text, /index\.js/);

    const emptyEvent = { system: [] };
    applyCompactionContext(emptyEvent, { modifiedFiles: new Set(), taskBriefs: new Set(), rootDir });
    assert.equal(emptyEvent.system.length, 0);
  });

  it('injects active town-state tasks into compaction context', () => {
    const townRoot = makeTempDir();
    fs.mkdirSync(path.join(townRoot, 'temp'), { recursive: true });
    fs.writeFileSync(
      path.join(townRoot, 'temp', 'town-state.json'),
      JSON.stringify({
        version: 1,
        tasks: {
          '003': { id: '003', status: 'running', role: 'scout', harness: 'kilo' },
          '004': { id: '004', status: 'assist_requested', role: 'builder', harness: 'opencode', lastAssistReason: 'tests fail' },
        },
      }),
      'utf8',
    );

    const event: { system: any[] } = { system: [] };
    applyCompactionContext(event, { modifiedFiles: new Set(), taskBriefs: new Set(), rootDir: townRoot });
    assert.equal(event.system.length, 1);
    assert.match(event.system[0].text, /Active town tasks: 003\(scout\/kilo\)/);
    assert.match(event.system[0].text, /ASSIST blockers: 004:tests fail/);
  });

  it('renders plugins/ai-town-guardrails.ts to a valid ESM plugin loadable by Node and OpenCode', async () => {
    const root = makeTempDir();
    const home = makeTempDir();
    const userDir = makeTempDir();

    for (const rel of [
      'mcp/mcp.json',
      'configs/opencode/opencode.json',
      'configs/kilo/kilo.jsonc',
      'configs/pi/settings.json',
      'configs/herdr/settings.json',
      'configs/herdr/keys.json',
      'configs/hermes/config.yaml',
      'configs/claude-code/CLAUDE.md',
      'configs/claude-code/settings.json',
      'plugins/ai-town-guardrails.ts',
      'scripts/lib/guardrails-core.ts',
      'scripts/lib/task-model.ts',
      'scripts/lib/redact.ts',
      'scripts/lib/state-store.ts',
      'scripts/lib/common.ts',
    ]) {
      const dst = path.join(root, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, rel), dst);
    }
    // Copy permissions templates
    fs.cpSync(path.join(REPO_ROOT, 'configs', 'permissions'), path.join(root, 'configs', 'permissions'), { recursive: true });

    fs.writeFileSync(
      path.join(root, 'local.config.json'),
      JSON.stringify({ projectsRoot: root, roles: { opencode: 'builder' } }),
      'utf8',
    );

    const syncedPluginPath = path.join(home, '.config', 'opencode', 'plugins', 'ai-town-guardrails.js');
    fs.mkdirSync(path.dirname(syncedPluginPath), { recursive: true });
    fs.writeFileSync(syncedPluginPath, '// legacy plugin\n', 'utf8');

    const res = syncConfigs({
      root,
      homeDir: home,
      userPrefsDir: userDir,
      checkOnly: false,
      log: () => {},
      error: () => {},
    });
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(`${syncedPluginPath}.ai-town.bak`, 'utf8'), '// legacy plugin\n');

    const checkRes = syncConfigs({
      root,
      homeDir: home,
      userPrefsDir: userDir,
      checkOnly: true,
      log: () => {},
      error: () => {},
    });
    assert.equal(checkRes.drifted, false);

    // Import rendered file directly to verify valid Windows path escaping & v2 ESM definition
    const mod = await import(`${pathToFileURL(syncedPluginPath).href}?t=${Date.now()}`);
    assert.equal(mod.default.id, 'ai-town.guardrails');
    assert.equal(typeof mod.default.setup, 'function');
    assert.doesNotMatch(fs.readFileSync(syncedPluginPath, 'utf8'), /\{\{[A-Z_]+\}\}/);

    const { hooks, ctx } = makeHookContext();
    await mod.setupGuardrails(ctx, { rootDir: root, role: 'builder' });
    await assert.rejects(
      () =>
        hooks['tool.execute.before']({
          tool: 'write',
          id: 'm1',
          input: { filePath: path.join(root, 'memory', 'projects', 'app', 'notes.md') },
        }),
      /Memory Write-Gate/,
    );
  });
});

// ── M5 Tests: Junction Escape, detectGitCheckoutKind, Destructive Shell, Worktree ──────────────

describe('M5 guardrail hardening', () => {
  const homeDir = 'C:\\Users\\tester';
  const rootDir = 'C:\\Users\\tester\\ai-town';
  const userPrefsDir = 'C:\\Users\\tester\\.ai-town';

  // ── detectGitCheckoutKind ────────────────────────────────────────────────────

  it('detectGitCheckoutKind: primary checkout (.git dir)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-gck-'));
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, '.git'));
    assert.equal(detectGitCheckoutKind(tmpDir), 'primary');
    // A file inside the primary checkout
    fs.writeFileSync(path.join(tmpDir, 'file.txt'), 'x');
    assert.equal(detectGitCheckoutKind(path.join(tmpDir, 'file.txt')), 'primary');
  });

  it('detectGitCheckoutKind: worktree (.git file)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-gck-'));
    tempDirs.push(tmpDir);
    fs.writeFileSync(path.join(tmpDir, '.git'), 'gitdir: /main/.git/worktrees/feature');
    assert.equal(detectGitCheckoutKind(tmpDir), 'worktree');
  });

  it('detectGitCheckoutKind: none (no .git anywhere)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-gck-'));
    tempDirs.push(tmpDir);
    // Isolated temp dir with no .git
    assert.equal(detectGitCheckoutKind(tmpDir), 'none');
  });

  // ── Destructive shell guard ──────────────────────────────────────────────────

  it('blocks git reset --hard', () => {
    assert.throws(
      () => checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'git reset --hard HEAD~1' },
        homeDir, rootDir, userPrefsDir,
      }),
      /git reset --hard/,
    );
  });

  it('blocks git push --force and git push -f', () => {
    assert.throws(
      () => checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'git push origin main --force' },
        homeDir, rootDir, userPrefsDir,
      }),
      /git push --force/,
    );
    assert.throws(
      () => checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'git push -f origin main' },
        homeDir, rootDir, userPrefsDir,
      }),
      /git push --force/,
    );
  });

  it('blocks rm -rf targeting home, root, or drive root', () => {
    for (const cmd of [
      'rm -rf $HOME',
      'rm -rf ~',
      'rm -rf %USERPROFILE%',
      'rm -rf /',
      'rm -rf C:\\',
      `rm -rf ${homeDir}`,
      `rm -rf ${rootDir}`,
    ]) {
      assert.throws(
        () => checkToolExecuteBefore({
          tool: 'bash',
          args: { command: cmd },
          homeDir, rootDir, userPrefsDir,
        }),
        /destructive recursive deletion/,
        `expected block for: ${cmd}`,
      );
    }
  });

  it('blocks Remove-Item -Recurse -Force targeting home/root', () => {
    assert.throws(
      () => checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'Remove-Item -Recurse -Force $env:USERPROFILE' },
        homeDir, rootDir, userPrefsDir,
      }),
      /destructive recursive deletion/,
    );
  });

  it('allows safe rm -rf on a subdir (not home/root/drive)', () => {
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'rm -rf ./dist' },
        homeDir, rootDir, userPrefsDir,
      }),
    );
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'rm -rf ./node_modules' },
        homeDir, rootDir, userPrefsDir,
      }),
    );
  });

  it('allows git reset --soft HEAD~1 (not destructive)', () => {
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'bash',
        args: { command: 'git reset --soft HEAD~1' },
        homeDir, rootDir, userPrefsDir,
      }),
    );
  });

  it('blocks Windows recursive destructive deletes on protected targets', () => {
    for (const cmd of [
      'del /f /s /q %USERPROFILE%',
      'rd /s /q C:\\',
      'rmdir /s /q $AI_TOWN_ROOT',
    ]) {
      assert.throws(
        () => checkToolExecuteBefore({ tool: 'bash', args: { command: cmd }, homeDir, rootDir, userPrefsDir }),
        /destructive recursive deletion/,
        `expected block for: ${cmd}`,
      );
    }
  });

  it('allows safe Windows deletes in subdirs', () => {
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({ tool: 'bash', args: { command: 'del /f .\\dist\\file.txt' }, homeDir, rootDir, userPrefsDir }),
    );
    assert.doesNotThrow(() =>
      checkToolExecuteBefore({ tool: 'bash', args: { command: 'rmdir /s /q .\\dist' }, homeDir, rootDir, userPrefsDir }),
    );
  });

  it('does not false-positive on destructive git text inside quoted/heredoc args', () => {
    const allowed = [
      "git commit -m \"explain git reset --hard\"",
      "git commit -m 'mention git push --force in docs'",
      'grep "git reset --hard" file',
      "echo 'git clean -fd'",
      "cat <<'EOF'\ngit reset --hard\ngit push --force\nEOF",
    ];
    for (const command of allowed) {
      assert.doesNotThrow(
        () => checkToolExecuteBefore({ tool: 'bash', args: { command }, homeDir, rootDir, userPrefsDir }),
        `expected allow for: ${command}`,
      );
    }
  });

  it('still blocks executed destructive commands outside inert text', () => {
    const blocked = [
      'git reset --hard',
      'bash -c "git reset --hard"',
      'cmd && git push -f',
      "powershell -Command \"git clean -fd\"",
    ];
    for (const command of blocked) {
      assert.throws(
        () => checkToolExecuteBefore({ tool: 'bash', args: { command }, homeDir, rootDir, userPrefsDir }),
        /destructive command/,
        `expected block for: ${command}`,
      );
    }
  });

  // ── Worktree / Single-Writer check ───────────────────────────────────────────

  it('worktree check: blocks builder write in primary checkout when AI_TOWN_WORKTREE_REQUIRED=1', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-wt-'));
    tempDirs.push(tmpDir);
    // Create a primary checkout (.git dir)
    fs.mkdirSync(path.join(tmpDir, '.git'));
    const targetFile = path.join(tmpDir, 'src', 'index.js');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(targetFile, '');

    assert.throws(
      () => checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: targetFile },
        homeDir: os.homedir(),
        rootDir: tmpDir,
        userPrefsDir: path.join(os.homedir(), '.ai-town'),
        role: 'builder',
        env: { AI_TOWN_WORKTREE_REQUIRED: '1' },
      }),
      /Single-Writer Rule/,
    );
  });

  it('worktree check: allows builder write in worktree (.git file) when AI_TOWN_WORKTREE_REQUIRED=1', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-wt-'));
    tempDirs.push(tmpDir);
    // Create a worktree (.git file)
    fs.writeFileSync(path.join(tmpDir, '.git'), 'gitdir: /main/.git/worktrees/feat');
    const targetFile = path.join(tmpDir, 'src', 'index.js');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(targetFile, '');

    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: targetFile },
        homeDir: os.homedir(),
        rootDir: tmpDir,
        userPrefsDir: path.join(os.homedir(), '.ai-town'),
        role: 'builder',
        env: { AI_TOWN_WORKTREE_REQUIRED: '1' },
      }),
    );
  });

  it('worktree check: allows master role to write in primary checkout when AI_TOWN_WORKTREE_REQUIRED=1', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-wt-'));
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, '.git'));
    const targetFile = path.join(tmpDir, 'src', 'index.js');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(targetFile, '');

    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: targetFile },
        homeDir: os.homedir(),
        rootDir: tmpDir,
        userPrefsDir: path.join(os.homedir(), '.ai-town'),
        role: 'master',
        env: { AI_TOWN_WORKTREE_REQUIRED: '1' },
      }),
    );
  });

  it('worktree check: allows builder write to temp/reports/ in primary checkout when AI_TOWN_WORKTREE_REQUIRED=1', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-wt-'));
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, '.git'));
    const reportsDir = path.join(tmpDir, 'temp', 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    const targetFile = path.join(reportsDir, '001-builder.md');
    fs.writeFileSync(targetFile, '');

    assert.doesNotThrow(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: targetFile },
        homeDir: os.homedir(),
        rootDir: tmpDir,
        userPrefsDir: path.join(os.homedir(), '.ai-town'),
        role: 'builder',
        env: { AI_TOWN_WORKTREE_REQUIRED: '1' },
      }),
    );
  });
});

// ── P0-1 Tests: bypass guards, default worktree isolation, guard.ts CLI, Claude hooks ─────────

describe('P0-1 guard core, guard CLI, and Claude hook wiring', () => {
  const homeDir = 'C:\\Users\\tester';
  const rootDir = 'C:\\Users\\tester\\ai-town';
  const userPrefsDir = 'C:\\Users\\tester\\.ai-town';

  function makePrimaryCheckout() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-p01-'));
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, '.git'));
    const targetFile = path.join(tmpDir, 'src', 'index.js');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(targetFile, '');
    return { tmpDir, targetFile };
  }

  it('blocks git clean -f, git branch -D, git checkout --, and git restore', () => {
    for (const cmd of [
      'git clean -fd',
      'git clean -fdx',
      'git clean -df',
      'git clean --force',
      'git branch -D feature/x',
      'git checkout -- .',
      'git checkout HEAD -- src/index.ts',
      'git restore src/index.ts',
      'git restore .',
    ]) {
      assert.throws(
        () => checkToolExecuteBefore({ tool: 'bash', args: { command: cmd }, homeDir, rootDir, userPrefsDir }),
        /destructive command/,
        `expected block for: ${cmd}`,
      );
    }
  });

  it('still allows the non-destructive variants of the same git commands', () => {
    for (const cmd of [
      'git status',
      'git diff',
      'git checkout -b feature/x',
      'git checkout main',
      'git branch -d merged-branch',
      'git branch --list',
      'git clean -n',
      'git restore --staged src/index.ts',
    ]) {
      assert.doesNotThrow(
        () =>
          checkToolExecuteBefore({ tool: 'bash', args: { command: cmd }, homeDir, rootDir, userPrefsDir }),
        `expected allow for: ${cmd}`,
      );
    }
  });

  it('defaults worktree isolation on for builder/co-lead and respects explicit opt-out', () => {
    const { tmpDir, targetFile } = makePrimaryCheckout();
    const base = {
      tool: 'write',
      args: { filePath: targetFile },
      homeDir: os.homedir(),
      rootDir: tmpDir,
      userPrefsDir: path.join(os.homedir(), '.ai-town'),
    };

    assert.doesNotThrow(() => checkToolExecuteBefore({ ...base, role: 'builder', env: {} }));
    assert.doesNotThrow(() => checkToolExecuteBefore({ ...base, role: 'co-lead', env: {} }));
    assert.throws(
      () => checkToolExecuteBefore({ ...base, role: 'builder', env: { AI_TOWN_WORKTREE_REQUIRED: '1' } }),
      /Single-Writer Rule/,
    );
    assert.doesNotThrow(() => checkToolExecuteBefore({ ...base, role: 'builder', env: { AI_TOWN_WORKTREE_REQUIRED: '0' } }));
    assert.doesNotThrow(() => checkToolExecuteBefore({ ...base, role: 'master', env: {} }));
    assert.doesNotThrow(() => checkToolExecuteBefore({ ...base, role: '', env: {} }));
  });

  it('evaluatePreToolHook maps Claude tool names and returns exit 2 only for blocked calls', () => {
    const envBlocked = evaluatePreToolHook(
      { tool_name: 'Read', tool_input: { file_path: '.env' }, cwd: rootDir },
      { rootDir, homeDir, userPrefsDir, env: {} },
    );
    assert.equal(envBlocked.exitCode, 2);
    assert.match(String(envBlocked.reason), /\.env secret file/);

    const memoryBlocked = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(rootDir, 'memory', 'town', 'LEARNINGS.md') } },
      { rootDir, homeDir, userPrefsDir, role: 'builder', env: {} },
    );
    assert.equal(memoryBlocked.exitCode, 2);
    assert.match(String(memoryBlocked.reason), /Memory Write-Gate/);

    const allowed = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: rootDir },
      { rootDir, homeDir, userPrefsDir, env: {} },
    );
    assert.equal(allowed.exitCode, 0);

    assert.equal(mapHookToolName('MultiEdit'), 'multiedit');
    assert.equal(mapHookToolName('Bash'), 'bash');
  });

  it('guard.ts pre-tool CLI exits 2 on blocked calls and 0 on allowed calls', () => {
    const blocked = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'pre-tool'],
      cwd: REPO_ROOT,
      stdin: Buffer.from(
        JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '.env' }, cwd: REPO_ROOT }),
        'utf8',
      ),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(blocked.exitCode, 2);
    assert.match(blocked.stderr.toString(), /\.env secret file/);

    const allowed = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'pre-tool'],
      cwd: REPO_ROOT,
      stdin: Buffer.from(
        JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: REPO_ROOT }),
        'utf8',
      ),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(allowed.exitCode, 0);
  });

  it('evaluatePostToolHook redacts secret output and tracks written files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-post-'));
    tempDirs.push(tmpDir);
    const fakeGh = ['ghp', '1234567890abcdefghij1234567890ab'].join('_');
    const targetFile = path.join(tmpDir, 'src', 'index.js');

    const decision = evaluatePostToolHook(
      {
        tool_name: 'Write',
        tool_input: { file_path: targetFile },
        tool_response: { content: `token=${fakeGh}` },
        session_id: 's1',
      },
      { rootDir: tmpDir, homeDir, userPrefsDir },
    );
    assert.equal(decision.exitCode, 0);
    assert.equal(decision.secretFound, true);
    assert.ok(!decision.redactedText.includes(fakeGh));
    assert.deepEqual(decision.touchedFiles, [targetFile]);
    assert.equal(fs.existsSync(path.join(tmpDir, 'temp', 'guard', 'touched-files.jsonl')), true);
  });

  it('evaluateStopHook only gates an active task and requires a passing artifact', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-stop-'));
    tempDirs.push(tmpDir);

    assert.equal(evaluateStopHook({}, { rootDir: tmpDir, env: {} }).exitCode, 0);

    const missing = evaluateStopHook({}, { rootDir: tmpDir, taskId: '001', env: {} });
    assert.equal(missing.exitCode, 2);
    assert.match(String(missing.reason), /No verification artifact/);

    const verifyDir = path.join(tmpDir, 'temp', 'verify');
    fs.mkdirSync(verifyDir, { recursive: true });
    fs.writeFileSync(path.join(verifyDir, '001.json'), JSON.stringify({ ok: true }));
    assert.equal(evaluateStopHook({}, { rootDir: tmpDir, taskId: '001', env: {} }).exitCode, 0);

    fs.writeFileSync(
      path.join(verifyDir, '002.json'),
      JSON.stringify({ commands: [{ command: 'bun test', exitCode: 1 }] }),
    );
    const failing = evaluateStopHook({}, { rootDir: tmpDir, taskId: '002', env: {} });
    assert.equal(failing.exitCode, 2);
    assert.match(String(failing.reason), /verification commands failed/);
  });

  it('mergeClaudeSettings preserves unrelated keys and hooks, and is idempotent', () => {
    const existing = {
      excludeDynamicSystemPromptSections: true,
      env: { ANTHROPIC_MODEL: 'x' },
      theme: 'dark',
      enabledPlugins: { 'caveman@local': true },
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'powershell rtk-hook.ps1' }] },
          { matcher: 'Write', hooks: [{ type: 'command', command: 'bun scripts/cli/guard.ts pre-tool' }] },
        ],
        SessionStart: [{ hooks: [{ type: 'command', command: 'powershell herdr-agent-state.ps1' }] }],
      },
    };
    const payload = buildClaudeHooks('D:\\ai-town');

    const once = mergeClaudeSettings(existing, payload);
    assert.deepEqual(once.env, existing.env);
    assert.equal(once.theme, 'dark');
    assert.deepEqual(once.enabledPlugins, existing.enabledPlugins);
    assert.equal(once.hooks?.SessionStart?.length, 2);
    assert.match(once.hooks?.SessionStart?.[0]?.hooks?.[0]?.command ?? '', /herdr-agent-state\.ps1/);
    assert.equal(isAiTownGuardHook(once.hooks?.SessionStart?.[1]?.hooks?.[0]?.command), true);
    assert.match(once.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command ?? '', /rtk-hook\.ps1/);
    assert.equal(
      once.hooks?.PreToolUse?.some((entry) => entry.hooks.some((h) => h.command.includes('scripts/cli/guard.ts'))),
      false,
    );
    assert.equal(
      once.hooks?.PreToolUse?.filter((entry) => entry.hooks.some((h) => isAiTownGuardHook(h.command))).length,
      1,
    );
    assert.equal(once.hooks?.Stop?.length, 1);

    const twice = mergeClaudeSettings(once, payload);
    assert.deepEqual(twice, once);
  });

  it('mergeClaudeSettings sets excludeDynamicSystemPromptSections when missing or already true', () => {
    const payload = buildClaudeHooks('D:\\ai-town');

    assert.equal(mergeClaudeSettings({}, payload).excludeDynamicSystemPromptSections, true);
    const preserved = mergeClaudeSettings({ excludeDynamicSystemPromptSections: true }, payload);
    assert.equal(preserved.excludeDynamicSystemPromptSections, true);
  });
});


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

describe('W1 Hermes hook adapter', () => {
  const REPO_ROOT = getRootDir();
  const blockedInput = JSON.stringify({
    tool_name: 'Write',
    tool_input: { file_path: '/home/user/.env' },
    cwd: REPO_ROOT,
  });
  const allowedInput = JSON.stringify({
    tool_name: 'Bash',
    tool_input: { command: 'git status' },
    cwd: REPO_ROOT,
  });

  function spawnGuard(args: string[], input: string) {
    return Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), ...args],
      cwd: REPO_ROOT,
      stdin: Buffer.from(input, 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
    });
  }

  it('pre-tool hermes blocked write to .env prints block JSON and exits 0', () => {
    const res = spawnGuard(['pre-tool', '--format', 'hermes'], blockedInput);
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.decision, 'block');
    assert.match(String(out.reason), /\.env secret file/);
    assert.equal(res.stderr.toString(), '');
  });

  it('pre-tool hermes allowed call prints {} and exits 0', () => {
    const res = spawnGuard(['pre-tool', '--format', 'hermes'], allowedInput);
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.toString().trim(), '{}');
    assert.equal(res.stderr.toString(), '');
  });

  it('pre-tool hermes accepts input.args as tool_input fallback', () => {
    const res = spawnGuard(
      ['pre-tool', '--format', 'hermes'],
      JSON.stringify({ tool_name: 'write_file', args: { file_path: '/home/user/.env.local' }, cwd: REPO_ROOT }),
    );
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.decision, 'block');
  });

  it('post-tool hermes allowed call prints {} and exits 0', () => {
    const res = spawnGuard(
      ['post-tool', '--format', 'hermes'],
      JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: REPO_ROOT }),
    );
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.toString().trim(), '{}');
  });

  it('claude pre-tool behavior unchanged (stderr + exit 2 on block)', () => {
    const res = spawnGuard(['pre-tool'], blockedInput);
    assert.equal(res.exitCode, 2);
    assert.match(res.stderr.toString(), /\.env secret file/);
  });
});

// ── W2: Claude PreCompact + fresh install ─────────────────────────────────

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
    assert.equal(pi.role, 'scout');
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
    assert.match(fs.readFileSync(clineHook, 'utf8'), /--role "builder"/);
    if (process.platform !== 'win32') fs.accessSync(clineHook, fs.constants.X_OK);

    const agy = JSON.parse(fs.readFileSync(agyHooks, 'utf8'));
    const entry = Object.values(agy as Record<string, any>).find((value) => Array.isArray(value?.PreToolUse));
    assert.ok(entry);
    assert.match(String((entry as any).PreToolUse[0].hooks[0].command), /--format agy/);
    assert.match(String((entry as any).PreToolUse[0].hooks[0].command), /--role "builder"/);

    const pi = fs.readFileSync(piExt, 'utf8');
    assert.match(pi, /const ROLE = "scout"/);
    assert.match(pi, /--format', 'pi/);

    const check = syncConfigs({ root, homeDir: home, userPrefsDir: userDir, checkOnly: true, log: () => {}, error: () => {} });
    assert.equal(check.drifted, false);
  });
});

describe('Cline/Antigravity/Pi hook adapters', () => {
  const guardPath = path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts');

  function runGuard(format: string, payload: any) {
    return Bun.spawnSync({
      cmd: [process.execPath, guardPath, 'pre-tool', '--format', format],
      cwd: REPO_ROOT,
      stdin: Buffer.from(JSON.stringify(payload), 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: REPO_ROOT },
    });
  }

  it('maps Cline PreToolUse and returns a cancel decision', () => {
    const res = runGuard('cline', {
      preToolUse: { toolName: 'read_file', parameters: { path: '.env' } },
      cwd: REPO_ROOT,
    });
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.cancel, true);
    assert.match(out.errorMessage, /\.env/);
  });

  it('maps Antigravity toolCall.args and returns deny', () => {
    const res = runGuard('agy', {
      toolCall: { name: 'write_file', args: { Path: '.env' } },
      cwd: REPO_ROOT,
    });
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(out.decision, 'deny');
    assert.match(out.reason, /\.env/);
  });

  it('maps Pi toolName/input and returns allow', () => {
    const res = runGuard('pi', {
      toolName: 'bash',
      input: { command: 'git status' },
      cwd: REPO_ROOT,
    });
    assert.equal(res.exitCode, 0);
    assert.deepEqual(JSON.parse(res.stdout.toString()), { decision: 'allow' });
  });

  it('redacts secrets in Antigravity post-tool output', () => {
    const fakeGh = ['ghp', '1234567890abcdefghij1234567890ab'].join('_');
    const res = Bun.spawnSync({
      cmd: [process.execPath, guardPath, 'post-tool', '--format', 'agy'],
      cwd: REPO_ROOT,
      stdin: Buffer.from(
        JSON.stringify({
          toolName: 'Bash',
          toolInput: { command: 'echo hi' },
          tool_response: { content: `token=${fakeGh}` },
          cwd: REPO_ROOT,
        }),
        'utf8',
      ),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: REPO_ROOT },
    });
    assert.equal(res.exitCode, 0);
    const out = JSON.parse(res.stdout.toString());
    assert.equal(typeof out.overwriteResult, 'string');
    assert.ok(!out.overwriteResult.includes(fakeGh));
    assert.match(out.overwriteResult, /\[REDACTED\]/);
  });


});

describe('Reliability & security hardening (Round 1)', () => {
  it('blocks nested bare secret filenames, patch Move-to, git -C destructive ops, and rm -r -f', () => {
    const root = makeTempDir();
    const home = makeTempDir();

    assert.throws(
      () => checkToolExecuteBefore({ tool: 'multiedit', args: { edits: [{ file_path: '.env' }] }, rootDir: root, homeDir: home }),
      /\.env/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'apply_patch', args: { patchText: '*** Update File: safe.txt\n*** Move to: .env\n' }, rootDir: root, homeDir: home }),
      /\.env/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'bash', args: { command: 'git -C /tmp/repo reset --hard' }, rootDir: root, homeDir: home }),
      /git reset --hard/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'bash', args: { command: 'git -C /tmp/repo push --force' }, rootDir: root, homeDir: home }),
      /git push --force/,
    );
    assert.throws(
      () => checkToolExecuteBefore({ tool: 'bash', args: { command: 'rm -r -f ~' }, rootDir: root, homeDir: home }),
      /destructive recursive deletion/,
    );
    assert.equal(redactSecrets('token=xoxb-1234567890-abcdef123456'), 'token=[REDACTED]');
  });

  it('rejects path traversal in guard.ts evaluateStopHook taskId', async () => {
    const root = makeTempDir();
    const res = evaluateStopHook({}, { rootDir: root, taskId: '../escape' });
    assert.equal(res.exitCode, 2);
    assert.match(res.reason || '', /Invalid task id/);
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
    assert.match(claudeSettings.hooks.PreToolUse[0].hooks[0].command, /--role "builder"/);

    const hermesConfig = fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8');
    assert.match(hermesConfig, /--format hermes --role "ops,scout"/);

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

describe('Town boot injection and TTY-safe guard CLI', () => {
  it('readTownBootLines includes role label and active town tasks', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'temp', 'town-state.json'),
      JSON.stringify({
        version: 1,
        tasks: {
          '003': { id: '003', status: 'running', role: 'scout', harness: 'kilo' },
          '004': {
            id: '004',
            status: 'assist_requested',
            role: 'builder',
            harness: 'opencode',
            lastAssistReason: 'tests fail',
          },
          '005': { id: '005', status: 'done', role: 'scout', harness: 'pi' },
        },
      }),
      'utf8',
    );

    fs.mkdirSync(path.join(root, 'skills', 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(root, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: Alpha skill.\n---\n', 'utf8');

    const lines = readTownBootLines(root, 'master');
    assert.equal(lines[0], '[ai-town boot] Role: master | Style: caveman ultra');
    // Static lines first: BOOT pointer + role card, then one-line skill names, dynamic lines last.
    assert.equal(lines[1], 'Boot: follow town/BOOT.md. Role card: town/roles/master.md, then town/MISTAKES.md. Rules: town/RULES.md.');
    assert.equal(lines[2], 'Skills (load matches only, max 3; token-economy always): alpha');
    assert.ok(!lines.some((line) => line.includes('Alpha skill.')));
    const activeIdx = lines.findIndex((line) => line.startsWith('Active town tasks:'));
    assert.ok(activeIdx > 2);
    assert.ok(lines.some((line) => line.startsWith('Active town tasks:') && line.includes('003(scout/kilo)')));
    assert.ok(lines.some((line) => line.startsWith('ASSIST blockers:') && line.includes('004:tests fail')));
    assert.ok(!lines.some((line) => line.includes('005(')));
  });

  it('readTownBootLines handles empty rootDir', () => {
    const lines = readTownBootLines('', 'master');
    assert.equal(lines[0], '[ai-town boot] Role: master | Style: caveman ultra');
    assert.ok(lines[1]?.startsWith('Boot: follow town/BOOT.md.'));
    assert.ok(!lines.some((line) => line.startsWith('Active town tasks:') || line.startsWith('ASSIST blockers:')));
  });

  it('readTownBootLines prompts for role or unbound skip when unassigned', () => {
    const lines = readTownBootLines('', '');
    assert.ok(lines[0]?.includes('Role: unassigned'));
    assert.ok(lines[0]?.includes('skip for normal unbound mode'));
    assert.ok(lines[1]?.includes('Always pass a role when using another harness'));
  });

  it('guard.ts boot --role master prints boot lines and exits 0', () => {
    const root = makeTempDir();
    const env: Record<string, string | undefined> = { ...process.env, AI_TOWN_ROOT: root };
    delete env.AI_TOWN_ROLE;

    const res = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'boot', '--role', 'master'],
      cwd: root,
      stdin: Buffer.from(''),
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    });

    assert.equal(res.exitCode, 0, res.stderr.toString());
    assert.equal(res.stdout.toString(), readTownBootLines(root, 'master').join('\n') + '\n');
  });

  it('setupGuardrails session.created injects readTownBootLines', async () => {
    const root = makeTempDir();
    const { hooks, ctx } = makeHookContext();
    await setupGuardrails(ctx, { rootDir: root, role: 'master', homeDir: root, userPrefsDir: root });

    const event: { system: { type: string; text: string }[] } = { system: [] };
    await hooks['session.created'](event);

    const expected = readTownBootLines(root, 'master').join('\n');
    assert.ok(event.system.some((entry) => entry.type === 'text' && entry.text === expected));
  });

  it('AiTownGuardrailsPlugin injects boot lines once into output.system', async () => {
    const root = makeTempDir();
    const savedRoot = process.env.AI_TOWN_ROOT;
    const savedRole = process.env.AI_TOWN_ROLE;
    process.env.AI_TOWN_ROOT = root;
    process.env.AI_TOWN_ROLE = 'master';

    try {
      const hooks = await AiTownGuardrailsPlugin({ directory: root });
      const output = { system: ['existing'] };
      const transform = hooks['experimental.chat.system.transform'];

      await transform({}, output);
      await transform({}, output);

      const expected = readTownBootLines(root, 'master').join('\n');
      assert.equal(output.system.length, 2);
      assert.ok(output.system.includes('existing'));
      assert.ok(output.system.includes(expected));
    } finally {
      if (savedRoot === undefined) delete process.env.AI_TOWN_ROOT;
      else process.env.AI_TOWN_ROOT = savedRoot;
      if (savedRole === undefined) delete process.env.AI_TOWN_ROLE;
      else process.env.AI_TOWN_ROLE = savedRole;
    }
  });

  it('blocks PowerShell Set-Content/Out-File/Add-Content in shell commands', () => {
    assert.throws(
      () =>
        checkToolExecuteBefore({
          tool: 'bash',
          args: { command: 'Set-Content -Path foo.ts -Value "bar"' },
          rootDir: REPO_ROOT,
          role: 'builder',
        }),
      /native edit\/write tools/i,
    );
  });
});

describe('WP-3.5 active-task hooks (scope, G4, memory, graphify, matcher)', () => {
  function makeActiveTaskFixture(opts: { kind?: string; state?: string; withWorktree?: boolean } = {}) {
    const root = makeTempDir();
    const taskId = 'T-261221-99';
    const kind = opts.kind ?? 'build';
    const state = opts.state ?? 'claimed';
    const worktreeDir = path.join(root, '.town-worktrees', taskId);
    if (opts.withWorktree) {
      fs.mkdirSync(path.join(worktreeDir, 'scripts', 'cli'), { recursive: true });
    }
    fs.mkdirSync(path.join(root, 'work', taskId), { recursive: true });
    fs.mkdirSync(path.join(root, 'scripts', 'cli'), { recursive: true });
    fs.mkdirSync(path.join(root, 'other'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'beta'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(root, 'temp', 'town'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', 'beta'), { recursive: true });
    fs.mkdirSync(path.join(root, 'memory', 'projects', '_example'), { recursive: true });

    // board.json intentionally omits scope/repo/worktree (matching task.ts collectBoard).
    fs.writeFileSync(
      path.join(root, 'work', 'board.json'),
      JSON.stringify([
        {
          id: taskId,
          title: 'WP-3.5 fixture task',
          project: 'alpha',
          kind,
          role: 'builder',
          state,
          owner: 'opencode@t113#ses_abc',
          updated: '2026-12-21T16:00:00Z',
        },
      ]),
      'utf8',
    );

    const fmLines = [
      '---',
      `id: ${taskId}`,
      'title: "WP-3.5 fixture task"',
      'project: alpha',
      `kind: ${kind}`,
      'role: builder',
      `repo: ${root.replace(/\\/g, '/')}`,
      'scope:',
      '  - scripts/cli/guard.ts',
      '  - scripts/lib/**',
      `state: ${state}`,
      'owner: opencode@t113#ses_abc',
      ...(opts.withWorktree ? [`worktree: ${worktreeDir.replace(/\\/g, '/')}`] : []),
      '---',
      '## Goal',
      'Test active-task hooks.',
    ];
    fs.writeFileSync(path.join(root, 'work', taskId, 'task.md'), fmLines.join('\n'), 'utf8');
    return { root, taskId, worktreeDir };
  }

  it('resolveCurrentTask hydrates scope, repo, and worktree from work/<id>/task.md', () => {
    const { root, taskId, worktreeDir } = makeActiveTaskFixture({ withWorktree: true });
    const resolved = resolveCurrentTask(root, 't113');
    assert.ok(resolved);
    assert.equal(resolved.id, taskId);
    assert.equal(resolved.project, 'alpha');
    assert.deepEqual(resolved.scope, ['scripts/cli/guard.ts', 'scripts/lib/**']);
    assert.equal(resolved.repo, root.replace(/\\/g, '/'));
    assert.equal(resolved.worktree, worktreeDir.replace(/\\/g, '/'));

    assert.equal(resolveCurrentTask(root, 't999'), null);
    const closed = makeActiveTaskFixture({ state: 'closed' });
    assert.equal(resolveCurrentTask(closed.root, 't113'), null);
  });

  it('allows writes inside scope globs, work/<id>/, and temp/<project>/, and blocks writes outside scope', () => {
    const { root, taskId, worktreeDir } = makeActiveTaskFixture({ withWorktree: true });
    const env = { HC_TERMINAL_ID: 't113' };

    for (const allowedFile of [
      path.join(root, 'scripts', 'cli', 'guard.ts'),
      'scripts/lib/guardrails-core.ts',
      path.join(worktreeDir, 'scripts', 'cli', 'guard.ts'),
      path.join(root, 'work', taskId, 'report.md'),
      path.join(root, 'temp', 'alpha', 'notes.md'),
    ]) {
      const res = evaluatePreToolHook(
        { tool_name: 'Edit', tool_input: { file_path: allowedFile }, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
      );
      assert.equal(res.exitCode, 0, `expected allow for ${allowedFile}: ${res.reason}`);
    }

    for (const blockedFile of [
      path.join(root, 'other', 'x.ts'),
      path.join(root, 'temp', 'beta', 'notes.md'),
      path.join(root, 'scripts', 'cli', 'task.ts'),
    ]) {
      const res = evaluatePreToolHook(
        { tool_name: 'Write', tool_input: { file_path: blockedFile }, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
      );
      assert.equal(res.exitCode, 2, `expected block for ${blockedFile}`);
      assert.match(String(res.reason), /write outside task scope/);
      assert.match(String(res.reason), /scripts\/cli\/guard\.ts/);
    }
  });

  it('blocks G4 cross-project reads via read/grep/glob while exempting _example, system temp dirs, and current project', () => {
    const { root } = makeActiveTaskFixture();
    const env = { HC_TERMINAL_ID: 't113' };

    for (const call of [
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'temp', 'beta', 'secret.md') } },
      { tool_name: 'Grep', tool_input: { pattern: 'foo', path: path.join(root, 'memory', 'projects', 'beta') } },
      { tool_name: 'Glob', tool_input: { pattern: '*.md', directory: path.join(root, 'temp', 'beta') } },
      { tool_name: 'Glob', tool_input: { pattern: '*.md', dir: path.join(root, 'memory', 'projects', 'beta') } },
    ]) {
      const res = evaluatePreToolHook({ ...call, cwd: root }, { rootDir: root, homeDir: root, userPrefsDir: root, env });
      assert.equal(res.exitCode, 2, `expected G4 block for ${call.tool_name}`);
      assert.match(String(res.reason), /G4 cross-project read/);
    }

    for (const allowedCall of [
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'memory', 'projects', '_example', 'README.md') } },
      { tool_name: 'Grep', tool_input: { pattern: 'foo', path: path.join(root, 'temp', 'tasks') } },
      { tool_name: 'Glob', tool_input: { pattern: '*.md', dir: path.join(root, 'temp', 'town') } },
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'temp', 'alpha', 'ok.md') } },
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'memory', 'projects', 'alpha', 'notes.md') } },
    ]) {
      const res = evaluatePreToolHook(
        { ...allowedCall, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, env },
      );
      assert.equal(res.exitCode, 0, `expected G4 allow for ${JSON.stringify(allowedCall)}: ${res.reason}`);
    }
  });

  it('enforces memory_store tag requirement and emits non-blocking memory search warnings cleanly per format', () => {
    const { root } = makeActiveTaskFixture();
    const env = { HC_TERMINAL_ID: 't113' };

    const missingTag = evaluatePreToolHook(
      { tool_name: 'mcp__agent-memory__memory_store', tool_input: { content: 'x', tags: ['type:decision'] }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, env },
    );
    assert.equal(missingTag.exitCode, 2);
    assert.match(String(missingTag.reason), /memory_store requires tag project:alpha or scope:town/);

    for (const tags of [['project:alpha'], ['scope:town']]) {
      const ok = evaluatePreToolHook(
        { tool_name: 'mcp__agent-memory__memory_store', tool_input: { content: 'x', tags }, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, env },
      );
      assert.equal(ok.exitCode, 0);
    }

    const searchWarn = evaluatePreToolHook(
      { tool_name: 'mcp__agent-memory__memory_search', tool_input: { query: 'x', tags: [] }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, env },
    );
    assert.equal(searchWarn.exitCode, 0);
    assert.equal(searchWarn.warnings?.length, 1);
    assert.match(searchWarn.warnings![0]!, /prefer tag project:alpha/);

    const searchFiltered = evaluatePreToolHook(
      { tool_name: 'mcp__agent-memory__memory_search', tool_input: { query: 'x', tags: ['project:alpha'] }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, env },
    );
    assert.equal(searchFiltered.exitCode, 0);
    assert.equal(searchFiltered.warnings, undefined);

    const guardPath = path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts');
    const warnPayload = JSON.stringify({
      tool_name: 'mcp__agent-memory__memory_search',
      tool_input: { query: 'x', tags: [] },
      cwd: root,
    });
    const claudeRes = Bun.spawnSync({
      cmd: [process.execPath, guardPath, 'pre-tool', '--root', root],
      cwd: root,
      stdin: Buffer.from(warnPayload, 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, AI_TOWN_ROOT: root, HC_TERMINAL_ID: 't113' },
    });
    assert.equal(claudeRes.exitCode, 0);
    assert.match(claudeRes.stderr.toString(), /prefer tag project:alpha/);

    for (const [fmt, expectedJson] of [
      ['hermes', {}],
      ['cline', {}],
      ['agy', { decision: 'allow' }],
      ['pi', { decision: 'allow' }],
    ] as const) {
      const fmtRes = Bun.spawnSync({
        cmd: [process.execPath, guardPath, 'pre-tool', '--format', fmt, '--root', root],
        cwd: root,
        stdin: Buffer.from(warnPayload, 'utf8'),
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, AI_TOWN_ROOT: root, HC_TERMINAL_ID: 't113' },
      });
      assert.equal(fmtRes.exitCode, 0);
      assert.deepEqual(JSON.parse(fmtRes.stdout.toString()), expectedJson);
      assert.equal(fmtRes.stderr.toString(), '');
    }
  });

  it('blocks graphify update on build tasks and allows it on graph-refresh tasks', () => {
    const buildFix = makeActiveTaskFixture({ kind: 'build' });
    const blocked = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'graphify update .' }, cwd: buildFix.root },
      { rootDir: buildFix.root, homeDir: buildFix.root, userPrefsDir: buildFix.root, env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(blocked.exitCode, 2);
    assert.match(String(blocked.reason), /graphify update is only allowed for graph-refresh tasks/);

    const refreshFix = makeActiveTaskFixture({ kind: 'graph-refresh' });
    const allowed = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'graphify update .' }, cwd: refreshFix.root },
      { rootDir: refreshFix.root, homeDir: refreshFix.root, userPrefsDir: refreshFix.root, env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(allowed.exitCode, 0);
  });

  it('passes through when no current task is active for the pane (ad-hoc session)', () => {
    const { root } = makeActiveTaskFixture();
    const env = { HC_TERMINAL_ID: 't999' };

    for (const call of [
      { tool_name: 'Write', tool_input: { file_path: path.join(root, 'other', 'x.ts') } },
      { tool_name: 'Read', tool_input: { file_path: path.join(root, 'temp', 'beta', 'secret.md') } },
      { tool_name: 'mcp__agent-memory__memory_store', tool_input: { content: 'x', tags: [] } },
      { tool_name: 'Bash', tool_input: { command: 'graphify update .' } },
    ]) {
      const res = evaluatePreToolHook(
        { ...call, cwd: root },
        { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
      );
      assert.equal(res.exitCode, 0, `expected ad-hoc passthrough for ${call.tool_name}: ${res.reason}`);
    }
  });

  it('buildClaudeHooks expands PreToolUse matcher to include Grep, Glob, and agent-memory MCP tools', () => {
    const hooks = buildClaudeHooks('C:\\Users\\tester\\ai-town');
    assert.equal(
      hooks.PreToolUse?.[0]?.matcher,
      '^(Bash|Write|Edit|MultiEdit|Read|Grep|Glob|mcp__agent-memory__.*)$',
    );
  });

  it('checkScopeWriteBlock handles absolute paths, case-insensitive win32 globs, ? wildcards, and legacy drive-object entries', () => {
    const absDir = makeTempDir();
    const targetDir = path.join(absDir, 'apps', 'api');
    fs.mkdirSync(targetDir, { recursive: true });
    const targetFile = path.join(targetDir, 'a.ts');
    const otherFile = path.join(absDir, 'other', 'b.ts');

    const { root } = makeActiveTaskFixture();
    const boardPath1 = path.join(root, 'work', 'board.json');
    const board1 = JSON.parse(fs.readFileSync(boardPath1, 'utf8'));
    board1[0].scope = [targetDir, 'apps/web/src/?.ts'];
    fs.writeFileSync(boardPath1, JSON.stringify(board1), 'utf8');
    const allowedAbs = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: targetFile }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(allowedAbs.exitCode, 0, allowedAbs.reason);

    const allowedQ = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(root, 'apps', 'web', 'src', 'x.ts') }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(allowedQ.exitCode, 0, allowedQ.reason);

    const deniedOther = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: otherFile }, cwd: root },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(deniedOther.exitCode, 2);

    if (process.platform === 'win32') {
      const lowerGlob = `${absDir.toLowerCase().replace(/\\/g, '/')}/apps/**`;
      const fixWin = makeActiveTaskFixture();
      const boardPathWin = path.join(fixWin.root, 'work', 'board.json');
      const boardWin = JSON.parse(fs.readFileSync(boardPathWin, 'utf8'));
      boardWin[0].scope = [lowerGlob];
      fs.writeFileSync(boardPathWin, JSON.stringify(boardWin), 'utf8');
      const allowedCase = evaluatePreToolHook(
        { tool_name: 'Write', tool_input: { file_path: targetFile }, cwd: fixWin.root },
        { rootDir: fixWin.root, homeDir: fixWin.root, userPrefsDir: fixWin.root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
      );
      assert.equal(allowedCase.exitCode, 0, allowedCase.reason);

      // Legacy corrupted YAML object {"\"D\"": "/..."} in board.json
      const m = targetDir.match(/^([A-Za-z]):(.*)$/);
      if (m) {
        const corrupted = { [`"${m[1]}"`]: m[2]!.replace(/\\/g, '/') };
        const fixLegacy = makeActiveTaskFixture();
        const boardPath = path.join(fixLegacy.root, 'work', 'board.json');
        const board = JSON.parse(fs.readFileSync(boardPath, 'utf8'));
        board[0].scope = [corrupted];
        fs.writeFileSync(boardPath, JSON.stringify(board), 'utf8');
        const allowedLegacy = evaluatePreToolHook(
          { tool_name: 'Write', tool_input: { file_path: targetFile }, cwd: fixLegacy.root },
          { rootDir: fixLegacy.root, homeDir: fixLegacy.root, userPrefsDir: fixLegacy.root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
        );
        assert.equal(allowedLegacy.exitCode, 0, allowedLegacy.reason);
      }
    }
  });

  it('short-circuits guard.ts and plugins outside AI_TOWN_ROOT when no town task is active', async () => {
    const root = makeTempDir();
    const outsideDir = makeTempDir();
    const env: Record<string, string | undefined> = { ...process.env, AI_TOWN_ROOT: root };
    delete env.AI_TOWN_ROLE;
    delete env.AI_TOWN_TASK_ID;
    delete env.HC_TERMINAL_ID;

    // Even destructive git / secret paths pass through outside town when no town task is active
    const pre = evaluatePreToolHook(
      { tool_name: 'Bash', tool_input: { command: 'git reset --hard' }, cwd: outsideDir },
      { rootDir: root, homeDir: root, userPrefsDir: root, role: 'builder', env },
    );
    assert.equal(pre.exitCode, 0);

    const post = evaluatePostToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(outsideDir, 'a.ts') }, cwd: outsideDir },
      { rootDir: root, env },
    );
    assert.equal(post.exitCode, 0);
    assert.equal(fs.existsSync(path.join(root, 'temp', 'guard', 'touched-files.jsonl')), false);

    const stop = evaluateStopHook(
      { cwd: outsideDir },
      { rootDir: root, env: { ...env, AI_TOWN_TASK_ID: '' } },
    );
    assert.equal(stop.exitCode, 0);

    const bootOut = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'boot', '--role', 'master'],
      cwd: outsideDir,
      stdin: Buffer.from(''),
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    });
    assert.equal(bootOut.exitCode, 0);
    assert.equal(bootOut.stdout.toString(), '');

    // CLI pre-tool without cwd in stdin JSON must still fall back to process.cwd() and allow outside town
    const preNoCwd = Bun.spawnSync({
      cmd: [process.execPath, path.join(REPO_ROOT, 'scripts', 'cli', 'guard.ts'), 'pre-tool', '--format', 'hermes', '--root', root],
      cwd: outsideDir,
      stdin: Buffer.from(JSON.stringify({ tool_name: 'Bash', args: { command: 'git reset --hard' } }), 'utf8'),
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    });
    assert.equal(preNoCwd.exitCode, 0);
    assert.deepEqual(JSON.parse(preNoCwd.stdout.toString('utf8')), {});

    const { hooks, ctx } = makeHookContext();
    await setupGuardrails({ ...ctx, directory: outsideDir }, { rootDir: root, role: 'master', homeDir: root, userPrefsDir: root, env });
    const event: { system: { type: string; text: string }[] } = { system: [] };
    await hooks['session.created'](event);
    assert.equal(event.system.length, 0);

    // Active town task for HC_TERMINAL_ID still enforces guardrails even in outsideDir
    const activeFix = makeActiveTaskFixture();
    const activePre = evaluatePreToolHook(
      { tool_name: 'Write', tool_input: { file_path: path.join(outsideDir, 'unscoped.ts') }, cwd: outsideDir },
      { rootDir: activeFix.root, homeDir: activeFix.root, userPrefsDir: activeFix.root, role: 'builder', env: { HC_TERMINAL_ID: 't113' } },
    );
    assert.equal(activePre.exitCode, 2);
  });
});
