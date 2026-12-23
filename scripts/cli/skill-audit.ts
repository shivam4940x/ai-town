#!/usr/bin/env bun
/**
 * Skill adoption audit + CLI caller inventory for ai-town.
 *
 * Default mode (no `cli-audit` arg): scans temp/tasks and temp/reports for the
 * Skills metadata section and counts mentions of every skill in the live catalog.
 *
 * `cli-audit [--json]` mode: inventories `scripts/cli/*.ts` callers across
 * `package.json`, `skills/`, `configs/`, `town/`, `tests/`, `scripts/`, and
 * reports zero-caller CLI files as delete candidates.
 *
 * Usage:
 *   bun scripts/cli/skill-audit.ts [--json] [--strict]
 *   bun scripts/cli/skill-audit.ts cli-audit [--json]
 *
 * Exit codes: 0 ok, 1 --strict with missing coverage, 2 scan error.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..', '..');
const CLI_DIR = path.join(ROOT, 'scripts', 'cli');

function kindDirs(kind: string): string[] {
  const temp = path.join(ROOT, 'temp');
  const dirs = [path.join(temp, kind)];
  if (!fs.existsSync(temp)) return dirs;
  for (const ent of fs.readdirSync(temp, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const p = path.join(temp, ent.name, kind);
    if (fs.existsSync(p)) dirs.push(p);
  }
  return dirs;
}

type SkillEntry = { name: string; source: string };

function listSkills(): SkillEntry[] {
  const entries: SkillEntry[] = [];
  const dirs = [
    path.join(ROOT, 'skills'),
    path.join(ROOT, 'plugins', 'egm', 'skills'),
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (fs.existsSync(path.join(dir, name, 'SKILL.md'))) entries.push({ name, source: dir });
    }
  }
  return entries;
}

function listMarkdown(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
    else if (entry.isDirectory() && /^\d{2}-\d{2}-\d{4}$/.test(entry.name)) {
      for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
        if (sub.isFile() && sub.name.endsWith('.md')) out.push(path.join(full, sub.name));
      }
    }
  }
  return out;
}

function readFileSafe(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

type TaskScan = { file: string; skills: string | null };
type ReportScan = { file: string; hasSection: boolean };

function scanTasks(): TaskScan[] {
  return kindDirs('tasks').flatMap(listMarkdown).map((filePath) => {
    const content = readFileSafe(filePath);
    const match = content.match(/^\s*-\s*\*\*Skills:\*\*\s*(.+?)\s*$/im);
    return { file: path.relative(ROOT, filePath), skills: match?.[1] ?? null };
  });
}

function scanReports(): ReportScan[] {
  return kindDirs('reports').flatMap(listMarkdown).map((filePath) => ({
    file: path.relative(ROOT, filePath),
    hasSection: /^##\s+Skills Used\b/im.test(readFileSafe(filePath)),
  }));
}

function countMentions(texts: Map<string, string>, skills: SkillEntry[]): Array<{ name: string; count: number }> {
  return skills
    .map((skill) => {
      const escaped = skill.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?<![a-z0-9-])${escaped}(?![a-z0-9-])`, 'gi');
      let count = 0;
      for (const text of texts.values()) {
        count += text.match(regex)?.length ?? 0;
      }
      return { name: skill.name, count };
    })
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const strict = args.includes('--strict');
const subcommand = args[0];

// ── cli-audit subcommand: inventory scripts/cli/*.ts callers ────────────────

function listCliFiles(): string[] {
  if (!fs.existsSync(CLI_DIR)) return [];
  return fs
    .readdirSync(CLI_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => e.name)
    .sort();
}

function scanDirForCliReferences(dir: string, cliName: string): string[] {
  const hits: string[] = [];
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        const name = ent.name;
        // Skip the CLI's own file and scripts/README.md (documentation only).
        if (full === path.join(CLI_DIR, `${cliName}.ts`)) continue;
        if (name === 'README.md' && d === path.join(ROOT, 'scripts')) continue;
        if (!name.endsWith('.ts') && !name.endsWith('.js') && !name.endsWith('.json') && !name.endsWith('.md')) continue;
        const content = readFileSafe(full);
        // Match scripts/cli/<name>.ts, scripts/cli/<name>.js, or bun scripts/cli/<name>.ts
        const re = new RegExp(`scripts/cli/${cliName}\\.(?:ts|js)`, 'g');
        if (re.test(content)) hits.push(path.relative(ROOT, full).replace(/\\/g, '/'));
      }
    }
  };
  walk(dir);
  return hits;
}

function cliAudit(): void {
  const cliFiles = listCliFiles();
  const scanRoots = [
    path.join(ROOT, 'package.json'),
    path.join(ROOT, 'skills'),
    path.join(ROOT, 'configs'),
    path.join(ROOT, 'town'),
    path.join(ROOT, 'tests'),
    path.join(ROOT, 'scripts'),
  ];
  const inventory: Array<{ file: string; callers: number; callerLocations: string[] }> = [];
  for (const file of cliFiles) {
    const cliName = file.replace(/\.ts$/, '');
    const locations: string[] = [];
    for (const root of scanRoots) {
      if (fs.statSync(root).isDirectory()) {
        locations.push(...scanDirForCliReferences(root, cliName));
      } else {
        // package.json is a file, not a directory
        const content = readFileSafe(root);
        const re = new RegExp(`scripts/cli/${cliName}\\.(?:ts|js)`, 'g');
        if (re.test(content)) locations.push('package.json');
      }
    }
    // Deduplicate while preserving order
    const seen = new Set<string>();
    const uniqueLocations = locations.filter((l) => {
      if (seen.has(l)) return false;
      seen.add(l);
      return true;
    });
    inventory.push({ file: `scripts/cli/${file}`, callers: uniqueLocations.length, callerLocations: uniqueLocations });
  }
  inventory.sort((a, b) => b.callers - a.callers || a.file.localeCompare(b.file));
  const deleteCandidates = inventory.filter((entry) => entry.callers === 0).map((entry) => entry.file);

  const result = {
    checkedAt: new Date().toISOString(),
    cliFiles: inventory.length,
    inventory,
    deleteCandidates,
  };

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('CLI AUDIT');
    console.log(`- CLI files: ${inventory.length}`);
    console.log(`- Delete candidates (0 callers): ${deleteCandidates.length}`);
    for (const entry of inventory) {
      const mark = entry.callers === 0 ? '  [DELETE CANDIDATE]' : '';
      console.log(`- ${entry.file}: ${entry.callers} caller(s)${mark}`);
      for (const loc of entry.callerLocations) {
        console.log(`    -> ${loc}`);
      }
    }
    if (deleteCandidates.length > 0) {
      console.log(`\nDelete candidates: ${deleteCandidates.join(', ')}`);
    }
  }
}

// ── default skill-audit mode ───────────────────────────────────────────────

if (subcommand === 'cli-audit') {
  cliAudit();
} else {
  const skills = listSkills();
  const tasks = scanTasks();
  const reports = scanReports();

  const taskTexts = new Map(tasks.map((task) => [task.file, readFileSafe(path.join(ROOT, task.file))]));
  const reportTexts = new Map(reports.map((report) => [report.file, readFileSafe(path.join(ROOT, report.file))]));

  const taskCoverage = tasks.filter((task) => task.skills !== null).length;
  const reportCoverage = reports.filter((report) => report.hasSection).length;
  const mentions = countMentions(new Map([...taskTexts, ...reportTexts]), skills);

  const result = {
    checkedAt: new Date().toISOString(),
    skills: skills.length,
    tasks: { total: tasks.length, withSkillsLine: taskCoverage, coveragePct: tasks.length ? ((taskCoverage / tasks.length) * 100).toFixed(1) : '0.0' },
    reports: { total: reports.length, withSkillsUsed: reportCoverage, coveragePct: reports.length ? ((reportCoverage / reports.length) * 100).toFixed(1) : '0.0' },
    topMentions: mentions.slice(0, 15),
  };

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('SKILL AUDIT');
    console.log(`- Catalog: ${skills.length} skills`);
    console.log(`- Tasks: ${taskCoverage}/${tasks.length} with **Skills:** (${result.tasks.coveragePct}%)`);
    console.log(`- Reports: ${reportCoverage}/${reports.length} with "## Skills Used" (${result.reports.coveragePct}%)`);
    console.log('- Top mentions: ' + (mentions.slice(0, 10).map((entry) => `${entry.name}=${entry.count}`).join(', ') || 'none'));
    if (tasks.length > 0) {
      const missing = tasks.filter((task) => task.skills === null).slice(0, 5);
      if (missing.length > 0) console.log(`- Tasks missing Skills line: ${missing.map((task) => task.file).join(', ')}${tasks.length - missing.length > 5 ? '; …' : ''}`);
    }
  }

  const taskRatio = tasks.length === 0 ? 1 : taskCoverage / tasks.length;
  const reportRatio = reports.length === 0 ? 1 : reportCoverage / reports.length;
  if (strict && (taskRatio < 1 || reportRatio < 1)) process.exit(1);
  if (kindDirs('tasks').every((d) => !fs.existsSync(d)) && kindDirs('reports').every((d) => !fs.existsSync(d))) process.exit(2);
}