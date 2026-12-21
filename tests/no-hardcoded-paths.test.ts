import { describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');

/**
 * Scan instruction/template surfaces for hardcoded Windows drive paths.
 * Allowed: template placeholders like `{{AI_TOWN_ROOT}}` (excluded via negative lookahead).
 * Scope per WP-0.2: configs/, skills/, AGENTS.md, rules-and-guidelines.md.
 */
const SCAN_TARGETS = ['configs', 'skills', 'AGENTS.md', 'rules-and-guidelines.md'];

const TEXT_EXT = new Set(['.md', '.json', '.ts', '.js', '.txt', '.yml', '.yaml', '.toml']);

// Hardcoded drive path, e.g. D:\ai-town or C:/Users/... but NOT {{...}} placeholders.
// Negative lookahead (?!\{\{) avoids flagging template tokens that follow a drive-like pattern.
const HARDCODED_PATH_RE = /\b[A-Z]:[\\/](?!\{\{)/g;

function collectFiles(target: string): string[] {
  const full = path.join(ROOT, target);
  if (!fs.existsSync(full)) return [];
  const stat = fs.statSync(full);
  if (stat.isFile()) return [full];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'graphify-out') continue;
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && TEXT_EXT.has(path.extname(entry.name).toLowerCase())) out.push(p);
    }
  };
  walk(full);
  return out;
}

function isExampleLine(line: string): boolean {
  // Allow explicit doc examples that label themselves as examples.
  return /\b(example|e\.g\.|sample)\b/i.test(line);
}

describe('no hardcoded drive paths in instruction/template files', () => {
  test('configs/skills/AGENTS.md/rules-and-guidelines.md contain no literal drive paths', () => {
    const hits: string[] = [];
    for (const target of SCAN_TARGETS) {
      for (const file of collectFiles(target)) {
        const rel = path.relative(ROOT, file).replace(/\\/g, '/');
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (!HARDCODED_PATH_RE.test(line)) continue;
          HARDCODED_PATH_RE.lastIndex = 0;
          if (isExampleLine(line)) continue;
          hits.push(`${rel}:${i + 1}: ${line.trim()}`);
        }
      }
    }

    expect(hits, `Hardcoded drive paths found (use {{AI_TOWN_ROOT}} or a relative/placeholder path):\n${hits.join('\n')}`).toEqual([]);
  });
});
