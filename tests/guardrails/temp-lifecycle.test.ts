import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import { checkToolExecuteBefore } from '../../scripts/lib/guardrails-core.js';
import { fixTempDir } from '../../scripts/cli/doctor.js';

const REPO_ROOT = path.resolve(import.meta.dir, '..', '..');
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-temp-lifecycle-'));
  tempDirs.push(dir);
  return dir;
}

function setMtime(file: string, daysAgo: number) {
  const ms = Date.now() - daysAgo * 24 * 3600 * 1000;
  fs.utimesSync(file, new Date(ms), new Date(ms));
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const homeDir = 'C:\\Users\\tester';
const rootDir = 'C:\\Users\\tester\\ai-town';
const userPrefsDir = 'C:\\Users\\tester\\.ai-town';
const baseCtx = { homeDir, rootDir, userPrefsDir };

describe('temp root guard blocks raw writes at temp/<file>', () => {
  it('blocks a raw write directly at temp root', () => {
    assert.throws(
      () =>
        checkToolExecuteBefore({
          tool: 'write',
          args: { filePath: path.join(rootDir, 'temp', 'dump.txt') },
          ...baseCtx,
        }),
      /raw writes to the temp root/,
    );
  });

  it('blocks raw writes at temp root regardless of extension', () => {
    for (const name of ['notes.md', 'data.json', 'schema-dump.txt', 'all-db-openapi.json', 'HANDOFF_backend.md']) {
      assert.throws(
        () =>
          checkToolExecuteBefore({
            tool: 'write',
            args: { filePath: path.join(rootDir, 'temp', name) },
            ...baseCtx,
          }),
        /raw writes to the temp root/,
        `expected block for ${name}`,
      );
    }
  });

  it('allows known system files directly at temp root', () => {
    for (const name of [
      'events.jsonl',
      'manifest.system.json',
      'device-status.json',
      'spawn-ledger.json',
      'doctor-output.json',
      'context-manifest.json',
      'town-state.json',
    ]) {
      assert.doesNotThrow(
        () =>
          checkToolExecuteBefore({
            tool: 'write',
            args: { filePath: path.join(rootDir, 'temp', name) },
            ...baseCtx,
          }),
        `expected allow for system file ${name}`,
      );
    }
  });

  it('allows temp/guard/* directly at temp root', () => {
    assert.doesNotThrow(
      () =>
        checkToolExecuteBefore({
          tool: 'write',
          args: { filePath: path.join(rootDir, 'temp', 'guard', 'touched-files.jsonl') },
          ...baseCtx,
        }),
    );
  });

  it('allows temp/<project>/<type>/... for all valid types', () => {
    for (const type of ['responses', 'reports', 'tasks', 'plans', 'scratch', 'checkpoints', 'migrations']) {
      assert.doesNotThrow(
        () =>
          checkToolExecuteBefore({
            tool: 'write',
            args: {
              filePath: path.join(rootDir, 'temp', 'myproj', type, '23-12-2026', '12-00-00-file.md'),
            },
            ...baseCtx,
          }),
        `expected allow for temp/myproj/${type}/...`,
      );
    }
  });

  it('allows legacy temp/{reports,tasks,plans,responses}/...', () => {
    for (const type of ['reports', 'tasks', 'plans', 'responses']) {
      assert.doesNotThrow(
        () =>
          checkToolExecuteBefore({
            tool: 'write',
            args: { filePath: path.join(rootDir, 'temp', type, '001-builder.md') },
            ...baseCtx,
          }),
        `expected allow for legacy temp/${type}/...`,
      );
    }
  });

  it('does not block reads at temp root', () => {
    assert.doesNotThrow(
      () =>
        checkToolExecuteBefore({
          tool: 'read',
          args: { filePath: path.join(rootDir, 'temp', 'dump.txt') },
          ...baseCtx,
        }),
    );
  });

  it('does not block writes outside temp', () => {
    assert.doesNotThrow(
      () =>
        checkToolExecuteBefore({
          tool: 'write',
          args: { filePath: path.join(rootDir, 'src', 'index.ts') },
          ...baseCtx,
        }),
    );
  });
});

describe('doctor fixTempDir expires stale temp files', () => {
  it('deletes general temp files older than 14 days and keeps newer ones', () => {
    const root = makeTempDir();
    const tempDir = path.join(root, 'temp');
    fs.mkdirSync(tempDir, { recursive: true });

    const oldFile = path.join(tempDir, 'old.txt');
    const newFile = path.join(tempDir, 'new.txt');
    fs.writeFileSync(oldFile, 'old');
    fs.writeFileSync(newFile, 'new');
    setMtime(oldFile, 20);
    setMtime(newFile, 1);

    const res = fixTempDir(root);
    assert.equal(res.scanned, 2, `expected scanned=2, got ${JSON.stringify(res)}`);
    assert.equal(res.deleted, 1, `expected deleted=1, got ${JSON.stringify(res)}`);
    assert.equal(res.kept, 1, `expected kept=1, got ${JSON.stringify(res)}`);
    assert.equal(fs.existsSync(oldFile), false, 'old general temp file should be deleted');
    assert.equal(fs.existsSync(newFile), true, 'new general temp file should be kept');
  });

  it('deletes reports files older than 30 days and keeps ones <= 30 days', () => {
    const root = makeTempDir();
    const reportsDir = path.join(root, 'temp', 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });

    const oldReport = path.join(reportsDir, 'old-report.md');
    const newReport = path.join(reportsDir, 'new-report.md');
    fs.writeFileSync(oldReport, 'old');
    fs.writeFileSync(newReport, 'new');
    setMtime(oldReport, 40);
    setMtime(newReport, 10);

    const res = fixTempDir(root);
    assert.equal(res.deleted, 1, `expected deleted=1, got ${JSON.stringify(res)}`);
    assert.equal(res.kept, 1, `expected kept=1, got ${JSON.stringify(res)}`);
    assert.equal(fs.existsSync(oldReport), false, 'old report (>30d) should be deleted');
    assert.equal(fs.existsSync(newReport), true, 'new report (<=30d) should be kept');
  });

  it('keeps system root files regardless of age', () => {
    const root = makeTempDir();
    const tempDir = path.join(root, 'temp');
    fs.mkdirSync(tempDir, { recursive: true });

    for (const name of ['events.jsonl', 'manifest.system.json', 'device-status.json', 'town-state.json']) {
      const f = path.join(tempDir, name);
      fs.writeFileSync(f, 'system data');
      setMtime(f, 100);
    }

    const res = fixTempDir(root);
    assert.equal(res.deleted, 0, `expected deleted=0, got ${JSON.stringify(res)}`);
    assert.equal(res.kept, 4, `expected kept=4, got ${JSON.stringify(res)}`);
    for (const name of ['events.jsonl', 'manifest.system.json', 'device-status.json', 'town-state.json']) {
      assert.equal(fs.existsSync(path.join(tempDir, name)), true, `system file ${name} should be kept`);
    }
  });

  it('keeps temp/guard/** regardless of age', () => {
    const root = makeTempDir();
    const guardDir = path.join(root, 'temp', 'guard');
    fs.mkdirSync(guardDir, { recursive: true });

    const oldGuard = path.join(guardDir, 'touched-files.jsonl');
    fs.writeFileSync(oldGuard, 'guard data');
    setMtime(oldGuard, 100);

    const res = fixTempDir(root);
    assert.equal(res.deleted, 0, `expected deleted=0, got ${JSON.stringify(res)}`);
    assert.equal(fs.existsSync(oldGuard), true, 'guard file should be kept');
  });

  it('returns zeros for missing temp dir', () => {
    const root = makeTempDir();
    const res = fixTempDir(root);
    assert.deepEqual(res, { deleted: 0, kept: 0, scanned: 0 });
  });
});
