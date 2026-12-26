import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'bun:test';
import {
  DEFAULT_THEME,
  banner,
  bar,
  boxedTable,
  card,
  diagramCanvas,
  erTableBox,
  fkJoin,
  flowConnector,
  gradient,
  inlineTable,
  layerBox,
  sparkline,
  splitBoxes,
  statusPill,
  stripAnsi,
  table,
  treeBranch,
  visibleWidth,
} from '../../scripts/lib/ascii-ui.js';

const REPO_ROOT = path.resolve(import.meta.dir, '..', '..');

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

  it('keeps the badge and trims the title when the card header overflows', () => {
    const out = card(
      'A very long card title that must not overflow',
      ['Short line'],
      { width: 44, border: 'rail', color: 'never', badge: { text: 'OK', tone: 'ok' } },
    );
    const lines = out.split('\n');
    assert.ok(lines[0]!.toLowerCase().includes('ok'), 'badge should survive header truncation');
    for (const line of lines) assert.ok(visibleWidth(line) <= 44);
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

  it('renders diagram primitives with exact 101-col width and zero overflow', () => {
    const layer = layerBox(
      'FRONTEND',
      ['  • very long line that must wrap cleanly without overflowing the 101-column outer border at all ever'],
      { subtitle: 'ALL/frontend', width: 101, color: 'never' },
    );
    const layerLines = layer.split('\n');
    assert.ok(layerLines[0]!.startsWith('+---'));
    for (const l of layerLines) assert.equal(visibleWidth(l), 101);

    const split = splitBoxes(
      [
        { body: ['TABLE: clients', '• id (UUID PK)', '• name', '• type'] },
        { body: ['TABLE: chart_of_accounts', '• coa_code (PK)'] },
      ],
      { width: 101, gap: 3, color: 'never' },
    );
    for (const l of split.split('\n')) assert.equal(visibleWidth(l), 101);

    const flow = flowConnector([{ down: ['PUT /steps/2'], up: ['GET /steps'] }], { width: 101, color: 'never' });
    assert.ok(flow.includes('▼') && flow.includes('▲'));

    const er = erTableBox(
      ['TABLE: clients'],
      [{ name: 'client_id', type: 'UUID PK' }, { name: 'control_coa_code', note: 'chart_of_accounts.coa_code', fk: true }],
      [{ glyph: '├', cardinality: '1:N', text: 'client_documents' }],
      { width: 60, color: 'never' },
    );
    assert.ok(er.includes('TABLE: clients') && er.includes('├── 1:N ──> client_documents'));

    const pipe = inlineTable(['Col', 'Type'], [['id', 'UUID']], { border: 'ascii' });
    assert.ok(pipe.includes('Col | Type') && pipe.includes('----|-----'));

    const join = fkJoin(10, 40, { label: 'FK (RESTRICT)', width: 101, color: 'never' });
    assert.ok(join.includes('▲') && join.includes('┘'));

    const tree = treeBranch([{ glyph: '└', cardinality: 'M:N', text: 'client_addresses' }], { width: 101 });
    assert.equal(tree, '└── M:N ──> client_addresses');

    const canvas = diagramCanvas([{ kind: 'box', content: layer }], { width: 101 });
    for (const l of canvas.split('\n')) assert.ok(visibleWidth(l) <= 101);
  });

  it('runs CLI demo diagram --plain with exact <= 101 width', () => {
    const proc = Bun.spawnSync(
      [process.execPath, path.join(REPO_ROOT, 'scripts/cli/ascii.ts'), 'demo', 'diagram', '--plain'],
      { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' },
    );
    assert.equal(proc.exitCode, 0, proc.stderr.toString('utf8'));
    const out = proc.stdout.toString('utf8');
    assert.equal(out.includes('\x1b['), false);
    assert.ok(out.includes('FRONTEND  (ALL/frontend)'));
    for (const l of out.trimEnd().split('\n')) {
      assert.ok(visibleWidth(l) <= 101, `line exceeded 101 cols: ${l}`);
    }
  });
});

describe('ascii showcase', () => {
  const CLI = path.join(REPO_ROOT, 'scripts/cli/ascii.ts');

  it('runs showcase plain with a block hero and no ANSI', () => {
    const proc = Bun.spawnSync([process.execPath, CLI, 'showcase', '--plain'], {
      cwd: REPO_ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(proc.exitCode, 0, proc.stderr.toString('utf8'));
    const out = proc.stdout.toString('utf8');
    assert.equal(out.includes('\x1b['), false);
    assert.ok(out.includes('Multi-Agent Orchestration Hub'));
    assert.ok(out.includes('Town Pulse'));
    assert.ok(out.includes('USERS'));
    for (const line of out.trimEnd().split('\n')) {
      assert.ok(visibleWidth(line) <= 88, `line exceeded 88 cols: ${line}`);
    }
  });

  it('showcase emits ANSI when forced and strips cleanly', () => {
    const proc = Bun.spawnSync([process.execPath, CLI, 'showcase', '--color'], {
      cwd: REPO_ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(proc.exitCode, 0, proc.stderr.toString('utf8'));
    const out = proc.stdout.toString('utf8');
    assert.ok(out.includes('\x1b[38;2;'), 'expected truecolor gradients');
    const plain = stripAnsi(out);
    assert.equal(plain.includes('\x1b['), false);
    for (const line of plain.trimEnd().split('\n')) {
      assert.ok(visibleWidth(line) <= 88, `line exceeded 88 cols: ${line}`);
    }
  });
});

describe('boxed table', () => {
  const headers = ['ID', 'Name', 'Email', 'Role', 'Status'];
  const rows = [
    ['1', 'Ava Chen', 'ava@example.com', 'Engineer', statusPill('ACTIVE', 'ok', 'never')],
    ['2', 'Diego Ramos', 'diego@example.com', 'Designer', statusPill('ACTIVE', 'ok', 'never')],
  ];

  it('renders a title-band box at exact width in plain mode', () => {
    const out = boxedTable('USERS (ALL/app, 2 rows)', headers, rows, {
      width: 80,
      border: 'ascii',
      color: 'never',
    });
    const lines = out.split('\n');
    assert.equal(lines.length, 8);
    for (const line of lines) assert.equal(visibleWidth(line), 80);
    assert.ok(out.includes('USERS (ALL/app, 2 rows)'));
    assert.ok(out.includes('ava@example.com'));
    assert.equal(out.includes('\x1b['), false);
  });

  it('keeps exact width when colored and when content overflows', () => {
    const out = boxedTable(
      'USERS',
      headers,
      [['1', 'A very long user name that must truncate', 'a very long email address@example.com', 'Engineer', statusPill('ACTIVE', 'ok', 'always')]],
      { width: 64, border: 'rounded', color: 'always' },
    );
    const plain = stripAnsi(out);
    assert.ok(out.includes('\x1b['), 'expected ANSI color');
    for (const line of plain.split('\n')) assert.equal(visibleWidth(line), 64);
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