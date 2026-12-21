import fs from 'node:fs';
import path from 'node:path';

/** Instruction files (L0–L3 + skills) that must hold each rule once. Paths are root-relative, posix. */
export function listInstructionFiles(root: string): string[] {
  const out: string[] = [];
  const add = (rel: string) => {
    if (fs.existsSync(path.join(root, rel))) out.push(rel);
  };
  const addDir = (relDir: string, pick: (name: string) => string | null) => {
    const abs = path.join(root, relDir);
    if (!fs.existsSync(abs)) return;
    for (const name of fs.readdirSync(abs).sort()) {
      const rel = pick(name);
      if (rel) add(`${relDir}/${rel}`);
    }
  };
  add('AGENTS.md');
  add('rules-and-guidelines.md');
  addDir('town', (n) => (n.endsWith('.md') && n !== 'README.md' && n !== 'STATUS.md' ? n : null));
  addDir('town/roles', (n) => (n.endsWith('.md') ? n : null));
  addDir('configs/templates', (n) => (n.endsWith('.md') ? n : null));
  addDir('configs/herdr-core/templates', (n) => (n.endsWith('.md') ? n : null));
  for (const dir of ['claude-code', 'codex', 'kiro', 'antigravity', 'cline']) {
    addDir(`configs/${dir}`, (n) => (n.endsWith('.md') && n !== 'README.md' ? n : null));
  }
  addDir('skills', (n) => (fs.existsSync(path.join(root, 'skills', n, 'SKILL.md')) ? `${n}/SKILL.md` : null));
  return out;
}

/** Lowercase, strip markdown, collapse punctuation; short bullets (lists of paths, headings) are ignored. */
export function normalizeBullet(line: string): string | null {
  const m = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/);
  if (!m?.[1]) return null;
  const text = m[1].toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return text.split(' ').length >= 6 ? text : null;
}

export interface RuleDuplicate {
  text: string;
  files: string[];
}

/** Bullets whose normalized text appears in more than one instruction file. */
export function findRuleDuplicates(root: string, files = listInstructionFiles(root)): RuleDuplicate[] {
  const seen = new Map<string, Set<string>>();
  for (const rel of files) {
    const body = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const line of body.split(/\r?\n/)) {
      const key = normalizeBullet(line);
      if (!key) continue;
      if (!seen.has(key)) seen.set(key, new Set());
      seen.get(key)!.add(rel);
    }
  }
  return [...seen.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([text, set]) => ({ text, files: [...set] }));
}
