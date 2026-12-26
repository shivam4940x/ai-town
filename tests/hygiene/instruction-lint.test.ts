import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { findCapViolations, findRuleDuplicates, normalizeBullet } from '../../scripts/lib/instruction-lint.js';

const REPO_ROOT = path.resolve(import.meta.dir, '..', '..');

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-instr-'));
  tempDirs.push(dir);
  return dir;
}

function write(root: string, rel: string, body: string) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body, 'utf8');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('instruction-lint ruleDuplicates', () => {
  it('normalizes markdown and ignores short bullets', () => {
    assert.equal(normalizeBullet('- **Single writer:** Allow one writer per `git` tree.'), 'single writer allow one writer per git tree');
    assert.equal(normalizeBullet('1. Allow one writer per git tree today.'), 'allow one writer per git tree today');
    assert.equal(normalizeBullet('- `town/` — boot'), null);
    assert.equal(normalizeBullet('plain prose line with many words here'), null);
  });

  it('flags a bullet repeated across instruction files', () => {
    const root = makeTempDir();
    write(root, 'AGENTS.md', '- **Rule:** Allow one writer per git working tree.\n- Unique bullet in agents file only here.\n');
    write(root, 'town/RULES.md', '1. Rule: allow ONE writer per git working tree.\n');
    write(root, 'skills/x/SKILL.md', '- Another unique bullet that lives only in a skill.\n');
    const dups = findRuleDuplicates(root);
    assert.equal(dups.length, 1);
    assert.deepEqual(dups[0]!.files.sort(), ['AGENTS.md', 'town/RULES.md']);
  });
});

describe('instruction-lint caps (guardrail 15)', () => {
  it('reports files over line, byte, and item caps', () => {
    const root = makeTempDir();
    write(root, 'AGENTS.md', 'x\n'.repeat(61));
    write(root, 'town/roles/builder.md', 'y'.repeat(2600));
    write(root, 'town/MISTAKES.md', Array.from({ length: 21 }, (_, i) => `${i + 1}. item`).join('\n'));
    write(root, 'town/BOOT.md', 'ok\n');
    const over = findCapViolations(root);
    assert.deepEqual(over, [
      'AGENTS.md 61 lines > 60',
      'town/MISTAKES.md 21 items > 20',
      'town/roles/builder.md 2600 B > 2560',
    ]);
  });

  it('repo instruction files meet the caps', () => {
    assert.deepEqual(findCapViolations(REPO_ROOT), []);
  });
});
