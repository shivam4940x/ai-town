import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { DEFAULT_INTEGRATIONS, getRootDir, loadLocalConfig } from '../../scripts/lib/common.js';
import { createContextProvider } from '../../scripts/adapters/context-provider.js';
import { createRuntimeAdapter } from '../../scripts/adapters/runtime-adapter.js';

const REPO_ROOT = getRootDir();
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-m1-'));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('loadLocalConfig backward compatibility & integrations schema', () => {
  it('provides DEFAULT_INTEGRATIONS when local.config.json is missing', () => {
    const dir = makeTempDir();
    const cfg = loadLocalConfig(dir);
    assert.equal(cfg.exists, false);
    assert.deepEqual(cfg.integrations, DEFAULT_INTEGRATIONS);
  });

  it('loads legacy local.config.json without integrations', () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        roles: { agy: 'master' },
        personalization: { ownerName: 'Ada' },
      }),
      'utf8',
    );

    const cfg = loadLocalConfig(dir);
    assert.equal(cfg.exists, true);
    assert.equal(cfg.valid, true);
    assert.equal(cfg.personalization.ownerName, 'Ada');
    assert.deepEqual(cfg.integrations, DEFAULT_INTEGRATIONS);
  });

  it('merges partial integrations and expands ~ in preferences.userDir', () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        integrations: {
          preferences: { enabled: true, userDir: '~/CustomAiTown' },
        },
      }),
      'utf8',
    );

    const cfg = loadLocalConfig(dir, { userPrefsDir: path.join(dir, 'unused-user') });
    assert.equal(cfg.integrations.preferences.enabled, true);
    assert.equal(cfg.integrations.preferences.userDir, path.resolve(os.homedir(), 'CustomAiTown'));
    assert.deepEqual(cfg.integrations.herdr, DEFAULT_INTEGRATIONS.herdr);
    assert.deepEqual(cfg.integrations.rtk, DEFAULT_INTEGRATIONS.rtk);
  });

  it('respects an explicit rtk opt-out', () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, 'local.config.json'),
      JSON.stringify({
        projectsRoot: 'C:\\Projects',
        integrations: { rtk: { enabled: false } },
      }),
      'utf8',
    );

    const cfg = loadLocalConfig(dir, { userPrefsDir: path.join(dir, 'unused-user') });
    assert.equal(cfg.integrations.rtk.enabled, false);
    assert.deepEqual(cfg.integrations.herdr, DEFAULT_INTEGRATIONS.herdr);
  });

  it('keeps local.config.example.json aligned with integrations defaults', () => {
    const example = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'town', 'templates', 'local.config.example.json'), 'utf8'),
    );
    assert.deepEqual(example.integrations, DEFAULT_INTEGRATIONS);
  });
});

describe('ContextProvider (self-contained fallback)', () => {
  it('reads native personal and _example project context', () => {
    const tempRoot = makeTempDir();
    fs.cpSync(
      path.join(REPO_ROOT, 'memory', 'projects', '_example'),
      path.join(tempRoot, 'memory', 'projects', '_example'),
      { recursive: true },
    );
    const emptyUserDir = makeTempDir();
    const provider = createContextProvider({
      root: tempRoot,
      userPrefsDir: emptyUserDir,
      config: {
        personalization: {
          ownerName: 'Tester',
          defaultBranch: 'main',
          commitStyle: 'conventional',
          preferredSkills: ['ponytail'],
          notes: 'Keep it small',
        },
        integrations: DEFAULT_INTEGRATIONS,
      },
    });

    const detected = provider.detect();
    assert.equal(detected.available, true);
    assert.equal(detected.provider, 'native');

    const personal = provider.getPersonalContext();
    assert.equal(personal.source, 'native');
    assert.equal(personal.ownerName, 'Tester');
    assert.deepEqual(personal.preferredSkills, ['ponytail']);

    const project = provider.getProjectContext('_example');
    assert.equal(project.exists, true);
    assert.match(project.readme ?? '', /Example Project/);
    assert.match(project.notes ?? '', /Module Notes/);
    assert.deepEqual(project.memoryTags, ['project:_example']);

    const missing = provider.getProjectContext('does-not-exist');
    assert.equal(missing.exists, false);
    assert.equal(missing.readme, null);

    const hook = provider.syncInstructionHook('claude');
    assert.equal(hook.supported, true);
    assert.equal(hook.provider, 'native');
  });

  it('rejects invalid project names and projects bounded markdown', () => {
    const emptyUserDir = makeTempDir();
    const provider = createContextProvider({
      root: REPO_ROOT,
      userPrefsDir: emptyUserDir,
      config: {
        personalization: { ownerName: 'FallbackUser' },
        integrations: DEFAULT_INTEGRATIONS,
      },
    });

    assert.throws(() => provider.getProjectContext('../secret'), /Invalid project name/);

    const md = provider.formatPersonalContextMarkdown();
    assert.match(md, /FallbackUser/);
  });
});

describe('RuntimeAdapter (Windows manual/shell fallback)', () => {
  it('reports shell fallback in probe() when hc is missing or disabled', () => {
    const missingHc = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => null,
    });
    const p1 = missingHc.probe();
    assert.equal(p1.available, false);
    assert.equal(p1.runtime, 'shell');
    assert.equal(p1.state, 'MISSING');
    assert.equal(p1.herdrDetected, false);

    const disabledHerdr = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: { ...DEFAULT_INTEGRATIONS, herdr: { enabled: false, fallback: 'shell' } } },
    });
    const p2 = disabledHerdr.probe();
    assert.equal(p2.available, false);
    assert.equal(p2.runtime, 'shell');
    assert.equal(p2.state, 'DISABLED');
    assert.equal(p2.healthy, true);
    assert.equal(p2.degraded, false);
  });

  it('executes synchronous commands via Windows shell/process fallback', () => {
    const runtime = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => null,
    });

    const spawned = runtime.spawn({
      name: 'echo-test',
      command: process.execPath,
      args: ['-e', 'console.log("line1"); console.log("line2");'],
      bg: false,
    });
    assert.equal(spawned.status, 'done');
    assert.equal((spawned as any).exitCode, 0);
    assert.match(spawned.output, /line2/);

    const waited = runtime.wait('echo-test');
    assert.equal(waited.done, true);
    assert.equal(waited.exitCode, 0);

    const readRes = runtime.read('echo-test', 1);
    assert.equal(readRes.output, 'line2');

    const listed = runtime.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, 'echo-test');
  });

  it('records background/interactive spawns as manual fallback and reports send() honestly', () => {
    const runtime = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => null,
    });

    const manual = runtime.spawn({
      name: 'builder',
      command: 'opencode',
      bg: true,
      taskPrompt: 'Implement feature X',
    });
    assert.equal(manual.mode, 'manual');
    assert.equal(manual.status, 'manual');
    assert.match((manual as any).manualCommand, /opencode/);

    const sent = runtime.send('builder', 'Check status');
    assert.equal(sent.sent, false);
    assert.equal(sent.mode, 'manual');

    const waited = runtime.wait('builder');
    assert.equal(waited.done, false);
    assert.equal(waited.status, 'manual');

    assert.throws(() => runtime.read('missing'), /Unknown runtime session/);
  });
});
