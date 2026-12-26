import { describe, expect, test } from 'bun:test';
import { buildHcCommand, commandString, resolveModel, suggestTier } from '../../scripts/cli/model-router.js';

describe('model-router tiers', () => {
  test('fast wins for small, well-defined edits', () => {
    expect(suggestTier('Rename a symbol in one file and add a small test.')).toBe('fast');
  });

  test('high wins for architecture/multi-file/security work', () => {
    expect(suggestTier('Refactor the multi-file auth flow and fix the security boundary.')).toBe('high');
  });

  test('auto defaults ambiguous briefs to medium', () => {
    expect(suggestTier('Improve the town dispatch loop.')).toBe('medium');
  });

  test('opencode fast uses a free low-cost model and a fresh one-shot session', () => {
    const r = resolveModel({ agent: 'opencode', tier: 'fast' });
    expect(r.model).toBe('opencode-go/muse-ember-1.1-free');
    expect(r.provider).toBe('opencode');
    expect(r.freshSession).toBe(true);
    expect(r.command).toContain('--model');
    expect(r.command).toContain(r.model);
    expect(r.command.some((arg) => arg === '--continue' || arg === '-c')).toBe(false);
  });

  test('brief path is passed to opencode as an attachment', () => {
    const r = resolveModel({
      agent: 'opencode',
      tier: 'fast',
      briefPath: 'D:/ai-town/temp/tasks/example.md',
    });
    expect(r.command).toContain('--file');
    expect(r.command).toContain('D:/ai-town/temp/tasks/example.md');
  });

  test('auto chooses high from a high-signal brief', () => {
    const r = resolveModel({ agent: 'kilo', tier: 'auto', briefText: 'Multi-file migration with security checks.' });
    expect(r.tier).toBe('high');
    expect(r.model).toBe('kilo/~moonshotai/kimi-pro-latest');
  });

  test('unconfigured cline requires an explicit model override', () => {
    expect(() => resolveModel({ agent: 'cline', tier: 'fast' })).toThrow(/No fast model configured/);
    const r = resolveModel({ agent: 'cline', tier: 'fast', model: 'openrouter/free' });
    expect(r.model).toBe('openrouter/free');
    expect(r.command[0]).toBe('cline');
    expect(r.command).toContain('-m');
  });

  test('hc wrapper adds a fresh pane name/cwd and never continues a session', () => {
    const r = resolveModel({ agent: 'hermes', tier: 'medium' });
    const hc = buildHcCommand(r, { name: 'worker-medium', cwd: 'D:/ai-town' });
    expect(hc.slice(0, 6)).toEqual(['hc', 'run', '--bg', '--name', 'worker-medium', '--cwd']);
    expect(hc).toContain('D:/ai-town');
    expect(hc.some((arg) => arg === '--continue' || arg === '-c')).toBe(false);
    expect(commandString(hc)).toMatch(/--model|-m /);
  });
});