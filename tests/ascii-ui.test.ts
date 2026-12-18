import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'bun:test';
import {
  DEFAULT_THEME,
  banner,
  bar,
  card,
  gradient,
  sparkline,
  statusPill,
  stripAnsi,
  table,
  visibleWidth,
} from '../scripts/lib/ascii-ui.js';

const REPO_ROOT = path.resolve(import.meta.dir, '..');

describe('ascii-ui core engine', () => {
  it('strips ANSI and measures visible width accurately', () => {
    const colored = gradient('AI TOWN', 'cyber', { color: 'always' });
    assert.ok(colored.includes('\x1b[38;2;'));
    assert.equal(stripAnsi(colored), 'AI TOWN');
    assert.equal(visibleWidth(colored), 7);
  });

  it('respects color: never and mono theme with zero ANSI escapes', () => {
    const b = banner('AI TOWN', { subtitle: 'Ready', theme: 'cyber', color: 'never' });
    const c = card('Status', ['Line 1'], { theme: 'mono', color: 'always', badge: { text: 'OK', tone: 'ok' } });
    assert.equal(b.includes('\x1b['), false);
    // badge uses semantic color unless color: never
    const cPlain = card('Status', ['Line 1'], { theme: 'cyber', color: 'never', badge: { text: 'OK', tone: 'ok' } });
    assert.equal(cPlain.includes('\x1b['), false);
    assert.ok(c.includes('Status'));
  });

  it('keeps card borders aligned on every line (colored and plain)', () => {
    for (const color of ['always', 'never'] as const) {
      const out = card(
        'Town Status',
        [
          `Panes: ${statusPill('3 LIVE', 'ok', color)}`,
          bar(50, 100, { label: 'Sync', width: 16, color }),
          'Short line',
        ],
        { width: 60, border: 'rounded', badge: { text: 'PASS', tone: 'ok' }, color },
      );
      const lines = out.split('\n');
      const expected = visibleWidth(lines[0]!);
      for (const line of lines) {
        assert.equal(visibleWidth(line), expected);
      }
    }
  });

  it('keeps table borders aligned across header and body rows', () => {
    const out = table(
      ['Harness', 'Role', 'State'],
      [
        ['hermes', 'builder', statusPill('READY', 'ok', 'always')],
        ['pi', 'scout', statusPill('IDLE', 'info', 'always')],
      ],
      { maxWidth: 64, border: 'rounded', color: 'always' },
    );
    const lines = out.split('\n');
    const expected = visibleWidth(lines[0]!);
    for (const line of lines) {
      assert.equal(visibleWidth(line), expected);
    }
  });

  it('renders default tables as hairline grids with no cage or gradient headers', () => {
    const out = table(
      ['Harness', 'Role', 'State'],
      [
        ['hermes', 'builder', statusPill('READY', 'ok', 'always')],
        ['pi', 'scout', statusPill('IDLE', 'info', 'always')],
      ],
      { maxWidth: 72, color: 'always' },
    );
    const lines = out.split('\n');
    for (const line of lines) {
      assert.ok(!line.includes('│'), 'default table must not use vertical pipes');
    }
    assert.equal(lines[0]!.includes('\x1b[1m'), false, 'header must not use gradient bold');
    assert.equal(lines[1]!.includes('\x1b[1m'), false, 'rule must not use gradient bold');
  });

  it('handles banner unknown chars, bar bounds, and sparkline edge cases', () => {
    assert.ok(banner('v2.0 @#!', { color: 'never' }).split('\n').length === 5);
    assert.ok(bar(0, 100, { color: 'never' }).includes('0%'));
    assert.ok(bar(150, 100, { color: 'never' }).includes('100%'));
    assert.equal(sparkline([], { color: 'never' }), '');
    assert.equal(visibleWidth(sparkline([5, 5, 5], { color: 'never' })), 3);
  });

  it('runs CLI demo cleanly in --plain mode', () => {
    const proc = Bun.spawnSync([process.execPath, path.join(REPO_ROOT, 'scripts/cli/ascii.ts'), 'demo', '--plain'], {
      cwd: REPO_ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(proc.exitCode, 0, proc.stderr.toString('utf8'));
    const out = proc.stdout.toString('utf8');
    assert.equal(out.includes('\x1b['), false);
    assert.ok(out.includes('Town Pulse'));
    assert.ok(out.includes('herdr'));
    assert.ok(out.includes('Next'));
    assert.ok(!out.includes('███'), 'demo should use a slim banner, not block letters');
  });
});

describe('town-status CLI', () => {
  it('uses sunset as the default theme', () => {
    assert.equal(DEFAULT_THEME, 'sunset');
  });

  it('renders a plain scorecard without ANSI and emits valid JSON with --json', () => {
    const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
    const plain = Bun.spawnSync(
      [process.execPath, path.join(REPO_ROOT, 'scripts/cli/town-status.ts')],
      { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe', env },
    );
    assert.equal(plain.exitCode, 0, plain.stderr.toString('utf8'));
    const out = plain.stdout.toString('utf8');
    assert.ok(out.includes('AI Town Scorecard'));
    assert.equal(out.includes('\x1b['), false);

    const json = Bun.spawnSync(
      [process.execPath, path.join(REPO_ROOT, 'scripts/cli/town-status.ts'), '--json'],
      { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe', env },
    );
    assert.equal(json.exitCode, 0, json.stderr.toString('utf8'));
    assert.doesNotThrow(() => JSON.parse(json.stdout.toString('utf8')));
  });
});