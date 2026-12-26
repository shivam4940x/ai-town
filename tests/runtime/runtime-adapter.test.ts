import assert from 'node:assert/strict';
import { describe, it } from 'bun:test';
import { DEFAULT_INTEGRATIONS, getRootDir } from '../../scripts/lib/common.js';
import { createRuntimeAdapter } from '../../scripts/adapters/runtime-adapter.js';

const REPO_ROOT = getRootDir();

describe('RuntimeAdapter HERDR hc.exe integration (M3)', () => {
  it('handles READY state and delegates list/spawn/send/wait/read to hc.exe', () => {
    const calls: Array<[string, string[]]> = [];
    const runner = (bin: any, args: any) => {
      calls.push([bin, args]);
      if (args[0] === 'ls') {
        return {
          status: 0,
          stdout: JSON.stringify([
            { id: 't1', name: 'builder', status: 'idle', foreground: { cwd: 'C:\\Projects\\app' } },
          ]),
          stderr: '',
        };
      }
      if (args[0] === 'run') {
        return {
          status: 0,
          stdout: JSON.stringify({ id: 't2', name: 'scout', status: 'working', first_message: { sent: true } }),
          stderr: '',
        };
      }
      if (args[0] === 'send') {
        return { status: 0, stdout: JSON.stringify({ ok: true }), stderr: '' };
      }
      if (args[0] === 'wait') {
        return {
          status: 0,
          stdout: JSON.stringify({ reason: 'done', status: 'idle', exit_code: 0 }),
          stderr: '',
        };
      }
      if (args[0] === 'read') {
        return { status: 0, stdout: 'line-a\nline-b\n', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'unexpected' };
    };

    const runtime = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => 'C:\\Tools\\hc.exe',
      runner,
    });

    const p = runtime.probe();
    assert.equal(p.available, true);
    assert.equal(p.runtime, 'herdr');
    assert.equal(p.state, 'READY');
    assert.equal(p.healthy, true);

    const listed = runtime.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, 't1');
    assert.equal(listed[0].cwd, 'C:\\Projects\\app');

    const spawned = runtime.spawn({
      name: 'scout',
      command: 'opencode',
      cwd: 'C:\\Projects\\app',
      taskPrompt: 'Inspect src/',
      labels: { role: 'scout' },
    });
    assert.equal(spawned.id, 't2');
    assert.equal(spawned.runtime, 'herdr');
    assert.equal((spawned as any).firstMessage.sent, true);

    const sent = runtime.send('t2', 'Focus on tests', { ifStatus: 'idle' });
    assert.equal(sent.sent, true);
    assert.equal(sent.runtime, 'herdr');

    const waited = runtime.wait(null, { children: 'any', timeout: 60 });
    assert.equal(waited.done, true);
    assert.equal(waited.reason, 'done');
    assert.equal(waited.exitCode, 0);

    const screen = runtime.read('t2', 50);
    assert.equal(screen.runtime, 'herdr');
    assert.match(screen.output, /line-b/);

    assert.ok(calls.some(([, args]: any) => args[0] === 'run' && args.includes('--bg')));
    assert.ok(calls.some(([, args]: any) => args[0] === 'wait' && args.includes('--children')));
  });

  it('returns MISSING and falls back to manual/shell mode when hc is absent', () => {
    const runtime = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => null,
    });

    const p = runtime.probe();
    assert.equal(p.available, false);
    assert.equal(p.runtime, 'shell');
    assert.equal(p.state, 'MISSING');
    assert.equal(p.healthy, false);
    assert.equal(p.reason, 'hc not found on PATH');

    const manual = runtime.spawn({ name: 'worker', command: 'opencode', bg: true, taskPrompt: 'Do X' });
    assert.equal(manual.mode, 'manual');
    assert.equal(manual.status, 'manual');
  });

  it('returns DEGRADED and falls back cleanly on Windows os error 5 pipe denial or timeout', () => {
    const pipeDenied = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => 'C:\\Tools\\hc.exe',
      runner: () => ({
        status: 1,
        stdout: '',
        stderr: JSON.stringify({
          error: {
            kind: 'unavailable',
            message: 'the Windows core exists but this process cannot access its pipe: Access is denied. (os error 5)',
          },
        }),
      }),
    });

    const pDenied = pipeDenied.probe();
    assert.equal(pDenied.available, false);
    assert.equal(pDenied.runtime, 'shell');
    assert.equal(pDenied.state, 'DEGRADED');
    assert.equal(pDenied.healthy, false);
    assert.match(pDenied.reason, /os error 5/i);

    const manual = pipeDenied.spawn({ name: 'worker', command: 'opencode', bg: true });
    assert.equal(manual.mode, 'manual');

    const timedOut = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: DEFAULT_INTEGRATIONS },
      commandResolver: () => 'C:\\Tools\\hc.exe',
      timeoutMs: 250,
      runner: () => ({
        status: null,
        stdout: '',
        stderr: '',
        error: { code: 'ETIMEDOUT', message: 'timed out' },
        timedOut: true,
      }),
    });
    const pTimeout = timedOut.probe();
    assert.equal(pTimeout.state, 'DEGRADED');
    assert.equal(pTimeout.runtime, 'shell');
    assert.match(pTimeout.reason, /timed out/i);
  });

  it('returns DISABLED with healthy=true when integrations.herdr.enabled is false', () => {
    const runtime = createRuntimeAdapter({
      root: REPO_ROOT,
      config: { integrations: { ...DEFAULT_INTEGRATIONS, herdr: { enabled: false, fallback: 'shell' } } },
      commandResolver: () => {
        throw new Error('should not resolve hc when disabled');
      },
    });

    const p = runtime.probe();
    assert.equal(p.available, false);
    assert.equal(p.runtime, 'shell');
    assert.equal(p.state, 'DISABLED');
    assert.equal(p.healthy, true);
  });
});
