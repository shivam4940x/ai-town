import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function mkRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'town-write-temp-'));
}

function runWriteTemp(root: string, args: string[]): { exit: number | null; out: string; err: string } {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'scripts/cli/write-temp.ts', ...args],
    cwd: path.resolve(import.meta.dir, '..', '..'),
    env: { ...process.env, NO_COLOR: '1', TOWN_ROOT: root },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exit: proc.exitCode,
    out: new TextDecoder().decode(proc.stdout).trim(),
    err: new TextDecoder().decode(proc.stderr).trim(),
  };
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

function todayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}`;
}

function findWritten(root: string, project: string | undefined, date: string, titleSuffix: string): string {
  const dir = path.join(root, 'temp', project ?? '', 'responses', date);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(`-${titleSuffix}.md`));
  if (files.length === 0) throw new Error(`No written file found in ${dir}: ${fs.readdirSync(dir)}`);
  return path.join(dir, files[0]!);
}

describe('write-temp project-scoped responses', () => {
  test('--project writes to temp/<project>/responses/<date>/<time>-<title>.md', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayStamp();
    const res = runWriteTemp(root, [
      '--response', '--project', 'myproj', '--title', 'resp-one', '--content', 'hello world',
    ]);
    expect(res.exit).toBe(0);
    expect(res.out).toContain('WROTE');
    const written = findWritten(root, 'myproj', date, 'resp-one');
    expect(fs.readFileSync(written, 'utf8')).toBe('hello world');
  });

  test('without --project keeps legacy path and prints deprecation warning', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayStamp();
    const res = runWriteTemp(root, ['--response', '--title', 'legacy-one', '--content', 'hello world']);
    expect(res.exit).toBe(0);
    expect(res.err).toContain('DEPRECATED');
    const written = findWritten(root, undefined, date, 'legacy-one');
    expect(fs.readFileSync(written, 'utf8')).toBe('hello world');
  });

  test('redacts fake token before write', () => {
    const root = mkRoot(); roots.push(root);
    const date = todayStamp();
    const res = runWriteTemp(root, [
      '--response', '--project', 'secproj', '--title', 'secret', '--content',
      'token sk-ant-abc123def456ghi789jkl here',
    ]);
    expect(res.exit).toBe(0);
    const written = findWritten(root, 'secproj', date, 'secret');
    const content = fs.readFileSync(written, 'utf8');
    expect(content).not.toContain('sk-ant-');
    expect(content).toContain('<token>');
    expect(content).toContain('here');
  });

  test('--path writes to an explicit temp path', () => {
    const root = mkRoot(); roots.push(root);
    const res = runWriteTemp(root, ['--path', 'temp/scratch/notes.md', '--content', 'ok']);
    expect(res.exit).toBe(0);
    expect(fs.readFileSync(path.join(root, 'temp', 'scratch', 'notes.md'), 'utf8')).toBe('ok');
  });
});
