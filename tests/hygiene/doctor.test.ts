import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, test } from 'bun:test';

const REPO_ROOT = path.resolve(import.meta.dir, '..', '..');
const DOCTOR = path.join(REPO_ROOT, 'scripts', 'cli', 'doctor.ts');
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-doctor-'));
  tempDirs.push(dir);
  return dir;
}

function runDoctor(args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) {
  return spawnSync('bun', [DOCTOR, ...args], {
    cwd: opts.cwd ?? REPO_ROOT,
    env: { ...process.env, ...opts.env },
    encoding: 'utf8',
  });
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('doctor --strict', () => {
  test('exits 1 when a check fails (fixture root missing .env)', () => {
    const root = makeTempDir();
    // Minimal fixture: no .env => .env (AI_TOWN_ROOT) check fails.
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });

    const res = runDoctor(['--root', root, '--json', '--strict']);
    assert.equal(res.status, 1, `expected exit 1, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.aiTownRoot, path.resolve(root));
    const envCheck = (payload.checks as Array<{ name: string; state: string }>).find((c) => c.name === '.env (AI_TOWN_ROOT)');
    assert.ok(envCheck, 'expected .env (AI_TOWN_ROOT) check in payload');
    assert.equal(envCheck.state, 'fail');
  });

  test('default (no --strict) exits 0 even when checks fail', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'temp'), { recursive: true });
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });

    const res = runDoctor(['--root', root, '--json']);
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
  });
});

describe('doctor boot-tokens', () => {
  test('prints per-file table and total', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'configs', 'herdr-core', 'templates'), { recursive: true });
    fs.mkdirSync(path.join(root, 'skills', 'token-economy'), { recursive: true });
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# AGENTS\nhello world\n', 'utf8');
    fs.writeFileSync(path.join(root, 'skills', 'token-economy', 'SKILL.md'), '# token\n', 'utf8');
    fs.writeFileSync(path.join(root, 'configs', 'herdr-core', 'templates', 'master.md'), 'master template\n', 'utf8');
    fs.writeFileSync(
      path.join(root, '.personal', 'local.config.json'),
      JSON.stringify({ roles: { opencode: 'master' } }, null, 2),
      'utf8',
    );

    const res = runDoctor(['boot-tokens', '--root', root]);
    assert.equal(res.status, 0, `expected exit 0\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    assert.match(res.stdout, /FILE\s+CHARS\s+EST_TOKENS/);
    assert.match(res.stdout, /AGENTS\.md/);
    assert.match(res.stdout, /boot-lines:master/);
    assert.match(res.stdout, /configs\/herdr-core\/templates\/master\.md/);
    assert.match(res.stdout, /skills\/token-economy\/SKILL\.md/);
    assert.match(res.stdout, /\bTOTAL\b/);
    assert.match(res.stdout, /chars\/4/);
  });

  test('prints valid JSON with --json', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'configs', 'herdr-core', 'templates'), { recursive: true });
    fs.mkdirSync(path.join(root, 'skills', 'token-economy'), { recursive: true });
    fs.mkdirSync(path.join(root, '.personal'), { recursive: true });
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'A'.repeat(40), 'utf8');
    fs.writeFileSync(path.join(root, 'skills', 'token-economy', 'SKILL.md'), 'B'.repeat(8), 'utf8');
    fs.writeFileSync(path.join(root, 'configs', 'herdr-core', 'templates', 'master.md'), 'C'.repeat(4), 'utf8');
    fs.writeFileSync(
      path.join(root, '.personal', 'local.config.json'),
      JSON.stringify({ roles: { opencode: 'master' } }, null, 2),
      'utf8',
    );

    const res = runDoctor(['boot-tokens', '--json', '--root', root]);
    assert.equal(res.status, 0, `expected exit 0\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.estimate, 'chars/4');
    assert.equal(typeof payload.totalChars, 'number');
    assert.equal(typeof payload.totalEstTokens, 'number');
    assert.ok(Array.isArray(payload.files));
    assert.ok(payload.files.some((f: { label: string }) => f.label === 'AGENTS.md'));
    const agents = payload.files.find((f: { label: string }) => f.label === 'AGENTS.md');
    assert.equal(agents.chars, 40);
    assert.equal(agents.estTokens, 10);
    const sumChars = payload.files.reduce((s: number, f: { chars: number }) => s + f.chars, 0);
    const sumTokens = payload.files.reduce((s: number, f: { estTokens: number }) => s + f.estTokens, 0);
    assert.equal(payload.totalChars, sumChars);
    assert.equal(payload.totalEstTokens, sumTokens);
  });
});
