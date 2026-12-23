import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export interface ProjectDenylist {
  terms: string[];
  projectsScanned: number;
  warnings: string[];
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

function parseScalar(raw: string): string {
  const v = raw.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1).trim();
  return v;
}

function parseListValue(raw: string): string[] {
  const v = raw.trim();
  if (!v) return [];
  // Inline YAML-ish list: [a, b, "c d"]
  const inline = v.match(/^\[(.*)\]$/);
  if (inline) {
    return inline[1]!
      .split(',')
      .map((s) => parseScalar(s))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  // Scalar fallback
  const scalar = parseScalar(v);
  return scalar ? [scalar] : [];
}

function parseFrontmatter(text: string): Record<string, string | string[]> {
  const m = text.match(FRONTMATTER_RE);
  if (!m) return {};
  const out: Record<string, string | string[]> = {};
  const lines = m[1]!.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!.trim();
    const rest = kv[2] ?? '';
    if (rest.trim() === '') {
      // Block list:
      // key:
      //   - a
      //   - b
      const items: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const li = lines[j]!;
        const item = li.match(/^\s*-\s+(.*)$/);
        if (item) {
          const val = parseScalar(item[1] ?? '');
          if (val) items.push(val);
          j++;
          continue;
        }
        if (/^\s*$/.test(li)) { j++; continue; }
        break;
      }
      if (items.length) {
        out[key] = items;
        i = j - 1;
      } else {
        out[key] = '';
      }
      continue;
    }
    const list = parseListValue(rest);
    out[key] = list.length > 1 || /^\[.*\]$/.test(rest.trim()) ? list : parseScalar(rest);
  }
  return out;
}

const ALLOWLIST_TERMS = new Set(['ai-town', 'town']);

function addTerm(set: Set<string>, raw: unknown) {
  if (Array.isArray(raw)) {
    for (const v of raw) addTerm(set, v);
    return;
  }
  const term = String(raw ?? '').trim();
  if (term.length < 3) return;
  const lower = term.toLowerCase();
  if (ALLOWLIST_TERMS.has(lower)) return;
  set.add(lower);
}

function extractPathLikeTerms(value: string): string[] {
  const v = value.trim();
  if (!v) return [];
  const out = [v];
  const base = path.basename(v.replace(/[\\/]+$/, ''));
  if (base && base !== v) out.push(base);
  return out;
}

/** Collect denylist terms from project memory READMEs. Skips `_example`. */
/** Add dynamic OS/git terms so a real user's identity is never committed. */
function addDynamicTerms(set: Set<string>, root: string): void {
  try {
    addTerm(set, os.userInfo()?.username);
  } catch {}
  try {
    const home = os.homedir();
    if (home) {
      addTerm(set, home);
      addTerm(set, path.basename(home));
    }
  } catch {}
  try {
    const res = spawnSync('git', ['config', '--get', 'user.email'], { cwd: root, encoding: 'utf8' });
    const email = res.status === 0 ? (res.stdout || '').trim() : '';
    if (email) {
      addTerm(set, email);
      addTerm(set, email.split('@')[0]);
    }
  } catch {}
}

export function collectProjectDenylist(root: string): ProjectDenylist {
  const projectsDir = path.join(root, 'memory', 'projects');
  const terms = new Set<string>();
  const warnings: string[] = [];
  let projectsScanned = 0;

  if (!fs.existsSync(projectsDir)) {
    warnings.push('memory/projects not found; denylist empty');
    addDynamicTerms(terms, root);
    return { terms: [...terms].sort(), projectsScanned: 0, warnings };
  }

  for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === '_example') continue;
    projectsScanned++;

    // Folder name is a project identifier.
    addTerm(terms, entry.name);

    const readmePath = path.join(projectsDir, entry.name, 'README.md');
    if (!fs.existsSync(readmePath)) continue;
    const text = fs.readFileSync(readmePath, 'utf8');
    const fm = parseFrontmatter(text);

    for (const key of ['repo', 'aliases', 'denylist'] as const) {
      const val = fm[key];
      if (val === undefined) continue;
      if (key === 'repo' && typeof val === 'string') {
        for (const t of extractPathLikeTerms(val)) addTerm(terms, t);
      } else {
        addTerm(terms, val);
      }
    }
  }

  if (projectsScanned === 0) warnings.push('no project memory folders found (fresh clone); denylist empty');

  addDynamicTerms(terms, root);

  return { terms: [...terms].sort(), projectsScanned, warnings };
}
