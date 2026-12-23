import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fail } from './shared.js';
import {
  readMarkdownDoc,
  readFacts,
  TaskFrontmatter,
} from '../task-model.js';
import { analyzeTaskDrift } from './drift.js';

export function tierMaxChars(tier: string | undefined): number {
  switch (tier) {
    case 'fast': return 8000;
    case 'high': return 40000;
    default: return 20000;
  }
}

export function glossaryTerms(root: string, body: string): string[] {
  const p = path.join(root, 'town', 'glossary.md');
  if (!fs.existsSync(p)) return [];
  let text: string;
  try { text = fs.readFileSync(p, 'utf8'); } catch { return []; }
  const lowerBody = body.toLowerCase();
  return text.split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*]\s*/, '').replace(/\*\*/g, '').trim())
    .filter((t) => t.length >= 3 && lowerBody.includes(t.toLowerCase()));
}

/** WP-3.4: `stack:` / `domain:` from memory/projects/<p>/README.md front-matter, with generic fallbacks. */
export function readProjectProfile(root: string, project: string): { stack: string; domain: string } {
  const profile = { stack: "the target repo's stack", domain: "the target repo's domain" };
  if (!project || /[\\/]|\.\./.test(project)) return profile;
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'memory', 'projects', project, 'README.md'), 'utf8'); } catch { return profile; }
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  for (const line of fmMatch?.[1]?.split(/\r?\n/) ?? []) {
    const m = line.match(/^(stack|domain):\s*["']?(.+?)["']?\s*$/);
    if (m?.[1] && m[2]) profile[m[1] as 'stack' | 'domain'] = m[2];
  }
  return profile;
}

/** WP-3.4: the role card's Identity section with {{PROJECT_STACK}} / {{PROJECT_DOMAIN}} rendered. */
export function renderRoleIdentity(root: string, role: string, project: string): string {
  let card = '';
  try { card = fs.readFileSync(path.join(root, 'town', 'roles', `${role}.md`), 'utf8'); } catch { return ''; }
  const identity = card.match(/^## Identity\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim() ?? '';
  const { stack, domain } = readProjectProfile(root, project);
  return identity.replace(/\{\{PROJECT_STACK\}\}/g, stack).replace(/\{\{PROJECT_DOMAIN\}\}/g, domain);
}

/** WP-1.7: write work/<id>/context.md on claim — role identity -> project context -> facts -> glossary. */
export function writeTaskContext(root: string, id: string, fm: TaskFrontmatter, body: string): void {
  const project = typeof fm.project === 'string' ? fm.project : '';
  const maxChars = tierMaxChars((fm.budget as unknown as Record<string, unknown> | undefined)?.tier as string | undefined);
  const dir = path.join(root, 'work', id);

  let contextMd = '';
  let unverified = false;
  try {
    const res = spawnSync(process.execPath, [
      path.join(root, 'scripts', 'cli', 'project-context.ts'),
      '--project', project,
      '--strict-freshness',
      '--max-chars', String(maxChars),
      '--dedupe-task', id,
      '--json',
    ], { cwd: root, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NO_COLOR: '1' } });
    if (res.status === 2) unverified = true;
    let parsed: { markdown?: string } = {};
    try { parsed = res.stdout ? JSON.parse(res.stdout) : {}; } catch {}
    contextMd = typeof parsed.markdown === 'string' ? parsed.markdown : '';
  } catch {
    contextMd = `# Project Context: ${project}\n\n> Project context unavailable.\n`;
    unverified = true;
  }

  const facts = readFacts(root, id);
  const factsMd = facts.length
    ? facts.map((f) => `- ${f.id} ${f.kind} ${f.conf} ${f.at}  ${f.claim}`).join('\n')
    : '_No facts._';

  const terms = glossaryTerms(root, body);
  const glossaryMd = terms.length
    ? terms.map((t) => `- ${t}`).join('\n')
    : '_No glossary terms matched._';

  const unverifiedBanner = unverified
    ? '\n## Unverified\n> Some project context files failed strict freshness; treat as unverified.\n'
    : '';

  const handoffPath = path.join(dir, 'handoff.md');
  const handoffSection = fs.existsSync(handoffPath)
    ? ['## Handoff', '', fs.readFileSync(handoffPath, 'utf8').trim(), '']
    : [];

  const identity = renderRoleIdentity(root, String(fm.role ?? ''), project);
  const content = [
    '# Task Context',
    '',
    ...(identity ? [`Role (${fm.role}): ${identity}`, ''] : []),
    ...handoffSection,
    '## Project Context',
    '',
    contextMd,
    '',
    '## Facts',
    '',
    factsMd,
    '',
    '## Glossary',
    '',
    glossaryMd,
    unverifiedBanner,
  ].join('\n');

  fs.writeFileSync(path.join(dir, 'context.md'), content, 'utf8');
}

/** WP-2.5: print verify-pack bundle (excludes report.md body). */
export function verifyPack(root: string, id: string): void {
  const dir = path.join(root, 'work', id);
  const taskPath = path.join(dir, 'task.md');
  const planPath = path.join(dir, 'plan.md');
  const reportPath = path.join(dir, 'report.md');
  const verifyPath = path.join(dir, 'verify.md');
  const out: Record<string, unknown> = { id, task: null, plan: null, report_frontmatter: null, verify: null };
  if (fs.existsSync(taskPath)) out.task = fs.readFileSync(taskPath, 'utf8');
  if (fs.existsSync(planPath)) out.plan = fs.readFileSync(planPath, 'utf8');
  if (fs.existsSync(reportPath)) {
    const rf = readMarkdownDoc(reportPath);
    out.report_frontmatter = rf.frontmatter;
  }
  if (fs.existsSync(verifyPath)) out.verify = fs.readFileSync(verifyPath, 'utf8');
  const diffStat = spawnSync('git', ['diff', '--stat'], { cwd: root, encoding: 'utf8' });
  const diff = spawnSync('git', ['diff'], { cwd: root, encoding: 'utf8' });
  out.diff_stat = diffStat.stdout;
  out.diff = diff.stdout;
  try {
    out.drift = analyzeTaskDrift(root, id);
  } catch {
    out.drift = null;
  }
  console.log(JSON.stringify(out, null, 2));
}
