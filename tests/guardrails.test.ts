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
import { getRootDir } from '../scripts/common.js';
import { syncConfigs } from '../scripts/sync-configs.js';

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
    applyCompactionContext(emptyEvent, { modifiedFiles: new Set(), taskBriefs: new Set() });
    assert.equal(emptyEvent.system.length, 0);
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
      'plugins/ai-town-guardrails.ts',
    ]) {
      const dst = path.join(root, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, rel), dst);
    }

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
