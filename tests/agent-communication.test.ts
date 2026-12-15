import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeHelpRequest, writeTempFile } from '../scripts/lib/agent-communication.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-comm-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('agent communication helpers', () => {
  test('writeTempFile creates missing parent directories under temp', () => {
    const file = writeTempFile(root, {
      path: 'temp/responses/12-12-2026/12-00-00-test.md',
      content: 'ok',
    });
    expect(fs.readFileSync(file, 'utf8')).toBe('ok');
  });

  test('writeTempFile rejects writes outside temp', () => {
    expect(() => writeTempFile(root, { path: 'scripts/evil.txt', content: 'x' })).toThrow(/temp/);
  });

  test('writeHelpRequest writes a structured request under temp/help', () => {
    const result = writeHelpRequest(root, {
      task: '061-test',
      target: 't4c',
      error: 'ENOENT: no such file or directory, temp/responses/12-12-2026',
      tried: ['attempted write', 'retried once'],
      need: 'create the directory or grant access',
      fallback: 'use the safe fallback',
      owner: 'master',
    });
    expect(fs.existsSync(result.filePath)).toBe(true);
    const text = fs.readFileSync(result.filePath, 'utf8');
    expect(text).toContain('## Exact error');
    expect(text).toContain('ENOENT');
    expect(text).toContain('## Tried');
    expect(text).toContain('create the directory or grant access');
  });
});