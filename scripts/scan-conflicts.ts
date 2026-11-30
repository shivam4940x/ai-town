#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  getHomeDir,
  getRootDir,
  loadLocalConfig,
  normalizePathForCompare,
} from './common.js';
import { checkManifest } from './manifest.js';
import { checkFreshness, collectPreferenceFiles, collectProjectNotes, findStrayAgentMemoryDbs } from './lib/memory.js';

type ConflictType =
  | 'config-parse-error'
  | 'memory-db-drift'
  | 'memory-db-stray'
  | 'memory-freshness-stale'
  | 'skill-junction-drift'
  | 'skill-case-collision'
  | 'managed-target-drift'
  | 'managed-manifest-drift'
  | 'missing-required-dir';

export interface Conflict {
  type: ConflictType;
  target: string;
  message: string;
  detail?: unknown;
}

export interface ScanReport {
  ok: boolean;
  checkedAt: string;
  aiTownRoot: string;
  conflicts: Conflict[];
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

function readJsonSafe(filePath: string): { ok: boolean; error?: string } {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const stripped = raw.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    JSON.parse(stripped);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function scanConfigParse(conflicts: Conflict[], checks: ScanReport['checks'], home: string) {
  const targets = [
    path.join(home, '.config', 'opencode', 'opencode.json'),
    path.join(home, '.config', 'kilo', 'kilo.jsonc'),
    path.join(home, '.pi', 'agent', 'settings.json'),
    path.join(home, '.pi', 'agent', 'mcp.json'),
    path.join(home, '.hermes', 'config.yaml'), // yaml not parsed here; skip parse
    path.join(home, '.gemini', 'config', 'mcp_config.json'),
  ];
  let bad = 0;
  for (const t of targets) {
    if (!fs.existsSync(t)) continue;
    if (t.endsWith('.yaml') || t.endsWith('.yml')) continue;
    const r = readJsonSafe(t);
    if (!r.ok) {
      bad++;
      conflicts.push({ type: 'config-parse-error', target: t, message: `Config parse error: ${t}`, detail: r.error });
    }
  }
  checks.push({ name: 'config-parse', ok: bad === 0, detail: bad === 0 ? 'installed JSON configs parse cleanly' : `${bad} config parse error(s)` });
}

function scanMemoryDb(conflicts: Conflict[], checks: ScanReport['checks'], root: string, home: string) {
  const canonical = path.join(root, 'memory', 'agent-memory-db');
  const harnessConfigs = [
    path.join(home, '.config', 'opencode', 'opencode.json'),
    path.join(home, '.config', 'kilo', 'kilo.jsonc'),
    path.join(home, '.pi', 'agent', 'mcp.json'),
    path.join(home, '.hermes', 'mcp.json'),
    path.join(home, '.gemini', 'config', 'mcp_config.json'),
  ];
  const drifts: string[] = [];
  for (const cfg of harnessConfigs) {
    if (!fs.existsSync(cfg)) continue;
    const raw = fs.readFileSync(cfg, 'utf8');
    const match = raw.match(/"MEMORY_DB_PATH"\s*:\s*"([^"]+)"/);
    if (!match?.[1]) continue;
    const configured = match[1].replace(/\\\\/g, '\\');
    if (normalizePathForCompare(configured) !== normalizePathForCompare(canonical)) {
      drifts.push(`${cfg} -> ${configured}`);
      conflicts.push({
        type: 'memory-db-drift',
        target: cfg,
        message: `Memory DB drift: ${cfg} points to ${configured}`,
        detail: { canonical, configured },
      });
    }
  }

  const stray = findStrayAgentMemoryDbs(root);
  for (const s of stray) {
    conflicts.push({
      type: 'memory-db-stray',
      target: s.path,
      message: `Stray agent-memory-db: ${s.path}`,
      detail: s,
    });
  }

  const ok = drifts.length === 0 && stray.length === 0;
  const detailParts = [`canonical ${canonical}`];
  if (drifts.length) detailParts.push(`${drifts.length} drift(s)`);
  if (stray.length) detailParts.push(`${stray.length} stray db(s)`);
  checks.push({ name: 'memory-db', ok, detail: detailParts.join('; ') });
}

function scanSkillsJunction(conflicts: Conflict[], checks: ScanReport['checks'], root: string) {
  const linkPath = path.join(root, '.agents', 'skills');
  const targetPath = path.join(root, 'skills');
  try {
    if (!fs.existsSync(linkPath)) {
      conflicts.push({ type: 'skill-junction-drift', target: linkPath, message: `Missing skills junction: ${linkPath}` });
      checks.push({ name: 'skills-junction', ok: false, detail: 'missing' });
      return;
    }
    const stat = fs.lstatSync(linkPath);
    if (!stat.isSymbolicLink()) {
      conflicts.push({ type: 'skill-junction-drift', target: linkPath, message: `.agents/skills is not a junction/symlink` });
      checks.push({ name: 'skills-junction', ok: false, detail: 'not a junction/symlink' });
      return;
    }
    const resolved = fs.realpathSync(linkPath);
    if (normalizePathForCompare(resolved) !== normalizePathForCompare(targetPath)) {
      conflicts.push({ type: 'skill-junction-drift', target: linkPath, message: `Skills junction points to ${resolved}, expected ${targetPath}` });
      checks.push({ name: 'skills-junction', ok: false, detail: `points to ${resolved}` });
      return;
    }
    checks.push({ name: 'skills-junction', ok: true, detail: `${linkPath} -> ${targetPath}` });
  } catch (err: any) {
    conflicts.push({ type: 'skill-junction-drift', target: linkPath, message: `Skills junction check failed: ${err?.message || err}` });
    checks.push({ name: 'skills-junction', ok: false, detail: 'check failed' });
  }
}

function scanSkillCaseCollisions(conflicts: Conflict[], checks: ScanReport['checks'], root: string) {
  const skillsDir = path.join(root, 'skills');
  if (!fs.existsSync(skillsDir)) {
    checks.push({ name: 'skill-case-collisions', ok: true, detail: 'skills dir missing (skipped)' });
    return;
  }
  const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  const seen = new Map<string, string>();
  let collisions = 0;
  for (const e of entries) {
    const key = e.name.toLowerCase();
    const prev = seen.get(key);
    if (prev && prev !== e.name) {
      collisions++;
      conflicts.push({
        type: 'skill-case-collision',
        target: path.join(skillsDir, e.name),
        message: `Skill name case collision: "${prev}" vs "${e.name}"`,
        detail: { a: prev, b: e.name },
      });
    } else {
      seen.set(key, e.name);
    }
  }
  checks.push({ name: 'skill-case-collisions', ok: collisions === 0, detail: collisions === 0 ? 'no case collisions' : `${collisions} collision(s)` });
}

function scanManagedTargetDrift(conflicts: Conflict[], checks: ScanReport['checks'], root: string) {
  const scriptPath = path.join(root, 'scripts', 'sync-configs.ts');
  if (!fs.existsSync(scriptPath)) {
    checks.push({ name: 'managed-target-drift', ok: true, detail: 'sync-configs.ts missing (skipped)' });
    return;
  }
  const res = spawnSync(process.execPath, [scriptPath, '--check'], { encoding: 'utf8', cwd: root });
  if (res.status === 0) {
    checks.push({ name: 'managed-target-drift', ok: true, detail: 'sync-configs --check reports no drift' });
    return;
  }
  const lines = `${res.stderr || ''}\n${res.stdout || ''}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const driftLines = lines.filter((l) => l.startsWith('DRIFT:') || l.startsWith('MISSING DIR:'));
  for (const line of driftLines) {
    const target = line.replace(/^(DRIFT:|MISSING DIR:)\s*/, '');
    conflicts.push({
      type: line.startsWith('MISSING DIR:') ? 'missing-required-dir' : 'managed-target-drift',
      target,
      message: line,
    });
  }
  if (driftLines.length === 0) {
    conflicts.push({ type: 'managed-target-drift', target: scriptPath, message: `sync-configs --check failed: ${lines.slice(-1)[0] || 'unknown error'}` });
  }
  checks.push({ name: 'managed-target-drift', ok: false, detail: `${driftLines.length || 1} drift/conflict signal(s) from sync-configs --check` });
}

function scanMemoryFreshness(conflicts: Conflict[], checks: ScanReport['checks'], root: string) {
  const localCfg = loadLocalConfig(root);
  const stale: string[] = [];
  const notes = collectProjectNotes(root);
  for (const n of notes) {
    const r = checkFreshness(n, 30);
    if (r.stale) {
      stale.push(n);
      conflicts.push({
        type: 'memory-freshness-stale',
        target: n,
        message: `Stale project memory: ${n} (${r.daysSinceUpdate}d old, limit ${r.staleAfterDays}d)`,
        detail: r,
      });
    }
  }
  const prefs = collectPreferenceFiles(localCfg.userPrefsDir);
  for (const p of prefs) {
    const r = checkFreshness(p, 90);
    if (r.stale) {
      stale.push(p);
      conflicts.push({
        type: 'memory-freshness-stale',
        target: p,
        message: `Stale preference memory: ${p} (${r.daysSinceUpdate}d old, limit ${r.staleAfterDays}d)`,
        detail: r,
      });
    }
  }
  checks.push({
    name: 'memory-freshness',
    ok: stale.length === 0,
    detail: stale.length === 0 ? `checked ${notes.length} project note(s), ${prefs.length} preference file(s)` : `${stale.length} stale memory file(s)`,
  });
}

function scanManagedManifest(conflicts: Conflict[], checks: ScanReport['checks'], root: string) {
  const manifestPath = path.join(root, 'temp', 'manifest.system.json');
  const report = checkManifest(root, manifestPath);
  if (!report.manifestFound) {
    checks.push({ name: 'managed-manifest', ok: true, detail: `no manifest at ${manifestPath} (not-run/warn in doctor; run manifest --write to enable attestation)` });
    return;
  }
  if (report.ok) {
    checks.push({ name: 'managed-manifest', ok: true, detail: `${report.summary.manifestFiles} managed files match manifest` });
    return;
  }
  for (const d of report.drifts.slice(0, 50)) {
    conflicts.push({
      type: 'managed-manifest-drift',
      target: d.path,
      message: `Manifest drift (${d.type}): ${d.path}`,
      detail: d,
    });
  }
  if (report.drifts.length > 50) {
    conflicts.push({ type: 'managed-manifest-drift', target: manifestPath, message: `Manifest drift: ${report.drifts.length - 50} more drift(s)` });
  }
  checks.push({ name: 'managed-manifest', ok: false, detail: `${report.drifts.length} manifest drift(s)` });
}

export function scanConflicts(opts: { root?: string; homeDir?: string } = {}): ScanReport {
  const root = opts.root ? path.resolve(opts.root) : getRootDir(import.meta.url);
  const home = opts.homeDir ? path.resolve(opts.homeDir) : getHomeDir();
  const conflicts: Conflict[] = [];
  const checks: ScanReport['checks'] = [];

  scanConfigParse(conflicts, checks, home);
  scanMemoryDb(conflicts, checks, root, home);
  scanMemoryFreshness(conflicts, checks, root);
  scanSkillsJunction(conflicts, checks, root);
  scanSkillCaseCollisions(conflicts, checks, root);
  scanManagedTargetDrift(conflicts, checks, root);
  scanManagedManifest(conflicts, checks, root);

  return {
    ok: conflicts.length === 0,
    checkedAt: new Date().toISOString(),
    aiTownRoot: root,
    conflicts,
    checks,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const json = process.argv.includes('--json');
  const report = scanConflicts();
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`AI Town Conflict Scan - ${report.aiTownRoot}`);
    for (const c of report.checks) {
      console.log(`  [${c.ok ? 'OK' : 'CONFLICT'}] ${c.name.padEnd(24)} ${c.detail}`);
    }
    if (report.conflicts.length) {
      console.log('\nConflicts:');
      for (const c of report.conflicts) console.log(`  - [${c.type}] ${c.message}`);
    } else {
      console.log('\nNo conflicts detected.');
    }
  }
  process.exit(report.ok ? 0 : 1);
}
