#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getRootDir } from '../lib/common.js';
import { collectProjectDenylist } from '../lib/project-denylist.js';
import { patchLeaks } from '../lib/redact.js';

export interface LeakHit {
  file: string;
  line: number;
  term: string;
  kind: 'g1-g8-project-heading' | 'g2-g7-denylist' | 'patch-leak';
}

export interface LeakCheckResult {
  ok: boolean;
  hits: LeakHit[];
  warnings: string[];
  filesScanned: number;
  denylistTerms: number;
}

const TEXT_EXT = new Set(['.md', '.json', '.ts', '.js', '.txt', '.yml', '.yaml', '.toml', '.mjs', '.cjs']);

function isTextFile(file: string) {
  return TEXT_EXT.has(path.extname(file).toLowerCase());
}

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'graphify-out') continue;
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && isTextFile(p)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

function normalizeRel(root: string, file: string): string {
  return path.relative(root, file).replace(/\\/g, '/');
}

function listStagedFiles(root: string): string[] {
  const res = spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (res.status !== 0) return [];
  return res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => path.join(root, s));
}

function listTrackedFiles(root: string): string[] {
  const res = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  if (res.status !== 0) return [];
  return res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => path.join(root, s));
}

function stagedPatch(root: string): string {
  const res = spawnSync('git', ['diff', '--cached', '--unified=0', '--no-color'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (res.status !== 0) return '';
  return res.stdout || '';
}

function inScope(rel: string): boolean {
  return rel.startsWith('memory/town/') || rel.startsWith('docs/') || rel.startsWith('skills/') || rel.startsWith('configs/') || rel.startsWith('town/');
}

function shouldScanFile(root: string, file: string): boolean {
  const rel = normalizeRel(root, file);
  if (!inScope(rel)) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  return isTextFile(file);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function runLeakCheck(opts: { root?: string; staged?: boolean; allTracked?: boolean; files?: string[] } = {}): LeakCheckResult {
  const root = opts.root ? path.resolve(opts.root) : getRootDir(import.meta.url);
  const deny = collectProjectDenylist(root);
  const warnings = [...deny.warnings];

  let files: string[];
  if (opts.files && opts.files.length > 0) {
    files = opts.files.map((f) => path.resolve(root, f)).filter((f) => shouldScanFile(root, f));
  } else if (opts.staged) {
    files = listStagedFiles(root).filter((f) => shouldScanFile(root, f));
  } else if (opts.allTracked) {
    files = listTrackedFiles(root).filter((f) => shouldScanFile(root, f));
  } else {
    files = [
      ...walkFiles(path.join(root, 'memory', 'town')),
      ...walkFiles(path.join(root, 'docs')),
      ...walkFiles(path.join(root, 'skills')),
      ...walkFiles(path.join(root, 'configs')),
      ...walkFiles(path.join(root, 'town')),
    ].filter((f) => shouldScanFile(root, f));
  }

  const hits: LeakHit[] = [];
  const denyTerms = deny.terms;

  for (const file of files) {
    const rel = normalizeRel(root, file);
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      const lineNo = i + 1;

      // G1/G8: project heading other than ai-town/town
      const m = line.match(/^##\s+project:([A-Za-z0-9._-]+)\s*$/i);
      if (m) {
        const name = (m[1] ?? '').toLowerCase();
        if (name !== 'ai-town' && name !== 'town') {
          hits.push({ file: rel, line: lineNo, term: `## project:${m[1]}`, kind: 'g1-g8-project-heading' });
        }
      }

      // G2/G7: denylist term match (case-insensitive, token-ish boundary)
      const lower = line.toLowerCase();
      for (const term of denyTerms) {
        if (!lower.includes(term)) continue;
        // Word-boundary-ish check to reduce accidental substrings.
        const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRe(term)}(?![A-Za-z0-9_])`, 'i');
        if (re.test(line)) {
          hits.push({ file: rel, line: lineNo, term, kind: 'g2-g7-denylist' });
          break; // one hit per line is enough
        }
      }
    }
  }

  // Staged diff patch leak scan (redact.ts patchLeaks) when staged mode.
  if (opts.staged) {
    const patch = stagedPatch(root);
    if (patch.trim()) {
      const leaks = patchLeaks(patch, { root, home: process.env.HOME || process.env.USERPROFILE || '' });
      for (const leak of leaks) {
        hits.push({ file: '(staged patch)', line: 0, term: leak, kind: 'patch-leak' });
      }
    }
  }

  if (deny.projectsScanned === 0) {
    warnings.push('denylist empty (no project memory scanned); G7/G2 term scan limited to headings only');
  }

  return {
    ok: hits.length === 0,
    hits,
    warnings,
    filesScanned: files.length,
    denylistTerms: denyTerms.length,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const staged = argv.includes('--staged');
  const allTracked = argv.includes('--all-tracked');
  const json = argv.includes('--json');
  const rootArgIdx = argv.indexOf('--root');
  const root = rootArgIdx !== -1 && argv[rootArgIdx + 1] ? path.resolve(argv[rootArgIdx + 1]!) : getRootDir(import.meta.url);
  const files = argv.filter((a, i) => !a.startsWith('--') && (i === 0 || argv[i - 1] !== '--root'));
  const result = runLeakCheck({ root, staged, allTracked, files });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const w of result.warnings) console.log(`WARN: ${w}`);
    for (const h of result.hits) {
      console.log(`${h.file}:${h.line}: [${h.kind}] ${h.term}`);
    }
    if (result.ok) {
      console.log(`OK: leak-check passed (${result.filesScanned} files, ${result.denylistTerms} denylist terms)`);
    } else {
      console.log(`FAIL: ${result.hits.length} leak(s) found (${result.filesScanned} files, ${result.denylistTerms} denylist terms)`);
    }
  }

  process.exit(result.ok ? 0 : 1);
}

if (import.meta.main) {
  main();
}
