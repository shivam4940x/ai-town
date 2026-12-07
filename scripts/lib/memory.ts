import fs from 'node:fs';
import path from 'node:path';

export interface MemoryFrontmatter {
  updated?: string;
  stale_after_days?: number;
  [k: string]: unknown;
}

export interface FreshnessResult {
  path: string;
  exists: boolean;
  updated: string | null;
  staleAfterDays: number | null;
  daysSinceUpdate: number | null;
  stale: boolean;
  error?: string;
}

export interface StrayDbFinding {
  path: string;
  reason: string;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function parseSimpleFrontmatter(text: string): MemoryFrontmatter {
  const m = text.match(FRONTMATTER_RE);
  if (!m) return {};
  const out: MemoryFrontmatter = {};
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const raw = line.slice(idx + 1).trim();
    if (!key) continue;
    if (/^-?\d+$/.test(raw)) out[key] = Number(raw);
    else out[key] = raw.replace(/^['"]|['"]$/g, '');
  }
  return out;
}

export function checkFreshnessFromFrontmatter(
  filePath: string,
  fm: MemoryFrontmatter,
  defaultStaleAfterDays?: number,
  nowMs = Date.now(),
): FreshnessResult {
  const updated = typeof fm.updated === 'string' && fm.updated.trim() ? fm.updated.trim() : null;
  const staleAfterDays =
    typeof fm.stale_after_days === 'number' && Number.isFinite(fm.stale_after_days)
      ? fm.stale_after_days
      : defaultStaleAfterDays ?? null;
  if (!updated || staleAfterDays == null) {
    return { path: filePath, exists: true, updated, staleAfterDays, daysSinceUpdate: null, stale: false };
  }
  const updatedMs = Date.parse(updated);
  if (!Number.isFinite(updatedMs)) {
    return { path: filePath, exists: true, updated, staleAfterDays, daysSinceUpdate: null, stale: false, error: 'invalid updated date' };
  }
  const daysSinceUpdate = Math.floor((nowMs - updatedMs) / (24 * 3600 * 1000));
  return {
    path: filePath,
    exists: true,
    updated,
    staleAfterDays,
    daysSinceUpdate,
    stale: daysSinceUpdate > staleAfterDays,
  };
}

export function checkFreshness(
  filePath: string,
  defaultStaleAfterDays?: number,
  now: Date = new Date(),
): FreshnessResult {
  if (!fs.existsSync(filePath)) {
    return { path: filePath, exists: false, updated: null, staleAfterDays: null, daysSinceUpdate: null, stale: false };
  }
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    const fm = parseSimpleFrontmatter(text);
    return checkFreshnessFromFrontmatter(filePath, fm, defaultStaleAfterDays, now.getTime());
  } catch (err: any) {
    return { path: filePath, exists: true, updated: null, staleAfterDays: null, daysSinceUpdate: null, stale: false, error: err?.message || String(err) };
  }
}

export function findStrayAgentMemoryDbs(root: string): StrayDbFinding[] {
  const canonical = path.resolve(root, 'memory', 'agent-memory-db');
  const findings: StrayDbFinding[] = [];
  const skip = new Set(['.git', 'node_modules', '.agents', 'temp', 'sessions', 'dist', 'build', 'out']);
  const stack = [root];

  while (stack.length) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (skip.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.name === 'agent-memory-db') {
        if (path.resolve(full) !== canonical) {
          findings.push({ path: full, reason: 'non-canonical agent-memory-db directory (only memory/agent-memory-db is allowed)' });
        }
        continue; // do not descend into db dirs
      }
      // Avoid deep recursion into very large unrelated trees outside repo scope; root is ai-town so fine.
      stack.push(full);
    }
  }

  return findings.sort((a, b) => a.path.localeCompare(b.path));
}

export function collectProjectMemoryFiles(root: string): string[] {
  const projectsDir = path.join(root, 'memory', 'projects');
  if (!fs.existsSync(projectsDir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of ['README.md', 'notes.md']) {
      const file = path.join(projectsDir, entry.name, name);
      if (fs.existsSync(file)) out.push(file);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

export function collectPreferenceFiles(userPrefsDir: string): string[] {
  const prefsDir = path.join(userPrefsDir, 'preferences');
  if (!fs.existsSync(prefsDir)) return [];
  return fs.readdirSync(prefsDir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .map((f) => path.join(prefsDir, f))
    .sort((a, b) => a.localeCompare(b));
}

export function scanMemoryFreshness(root: string, userPrefsDir: string, defaultProjectDays = 30, defaultPrefDays = 90) {
  const stale: FreshnessResult[] = [];
  for (const n of collectProjectMemoryFiles(root)) {
    const f = checkFreshness(n, defaultProjectDays);
    if (f.stale) stale.push(f);
  }
  for (const p of collectPreferenceFiles(userPrefsDir)) {
    const f = checkFreshness(p, defaultPrefDays);
    if (f.stale) stale.push(f);
  }
  return stale;
}
