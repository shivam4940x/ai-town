import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dir, '..', '..');

function runCliAudit(args: string[] = ['cli-audit', '--json']) {
  const proc = Bun.spawnSync({
    cmd: [process.execPath, 'scripts/cli/skill-audit.ts', ...args],
    cwd: ROOT,
    env: { ...process.env, NO_COLOR: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exit: proc.exitCode ?? -1,
    out: new TextDecoder().decode(proc.stdout).trim(),
    err: new TextDecoder().decode(proc.stderr).trim(),
  };
}

function listCliFiles(): string[] {
  const cliDir = path.join(ROOT, 'scripts', 'cli');
  return fs
    .readdirSync(cliDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => e.name)
    .sort();
}

describe('cli-audit mode', () => {
  test('exits 0 and returns valid JSON', () => {
    const res = runCliAudit();
    expect(res.exit).toBe(0);
    const parsed = JSON.parse(res.out);
    expect(parsed.checkedAt).toBeDefined();
    expect(parsed.cliFiles).toBeGreaterThan(0);
    expect(Array.isArray(parsed.inventory)).toBe(true);
    expect(Array.isArray(parsed.deleteCandidates)).toBe(true);
  });

  test('lists every scripts/cli/*.ts file with caller count and locations', () => {
    const res = runCliAudit();
    const parsed = JSON.parse(res.out);
    const expectedFiles = new Set(listCliFiles().map((f) => `scripts/cli/${f}`));
    const actualFiles = new Set(parsed.inventory.map((entry: { file: string }) => entry.file));
    expect(actualFiles).toEqual(expectedFiles);

    for (const entry of parsed.inventory) {
      expect(typeof entry.callers).toBe('number');
      expect(entry.callers).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(entry.callerLocations)).toBe(true);
      for (const loc of entry.callerLocations) {
        expect(typeof loc).toBe('string');
      }
    }
  });

  test('includes deleteCandidates for 0-caller CLIs', () => {
    const res = runCliAudit();
    const parsed = JSON.parse(res.out);
    const zeroCaller = parsed.inventory.filter((e: { callers: number }) => e.callers === 0);
    const candidates = new Set(parsed.deleteCandidates);
    for (const entry of zeroCaller) {
      expect(candidates.has(entry.file)).toBe(true);
    }
    for (const candidate of parsed.deleteCandidates) {
      const entry = parsed.inventory.find((e: { file: string }) => e.file === candidate);
      expect(entry?.callers).toBe(0);
    }
  });

  test('default skill-audit mode still works without cli-audit subcommand', () => {
    const res = runCliAudit(['--json']);
    expect(res.exit).toBe(0);
    const parsed = JSON.parse(res.out);
    expect(parsed.skills).toBeDefined();
    expect(parsed.tasks).toBeDefined();
    expect(parsed.reports).toBeDefined();
    expect(parsed.topMentions).toBeDefined();
    // cli-audit mode fields should NOT be present in default mode
    expect(parsed.cliFiles).toBeUndefined();
    expect(parsed.inventory).toBeUndefined();
    expect(parsed.deleteCandidates).toBeUndefined();
  });

  test('non-json output is human-readable', () => {
    const res = runCliAudit(['cli-audit']);
    expect(res.exit).toBe(0);
    expect(res.out).toContain('CLI AUDIT');
    expect(res.out).toContain('CLI files:');
  });
});
