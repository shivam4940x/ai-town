import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkFreshnessFromFrontmatter, parseSimpleFrontmatter, type FreshnessResult } from './memory.js';
import { hasStateHome, resolveStateReadPath, resolveStateWriteTarget } from './common.js';

/** Default cap for the rendered Markdown projection. */
export const DEFAULT_PROJECT_CONTEXT_MAX_CHARS = 6000;
/** Default freshness limit for project memory files when frontmatter omits it. */
export const DEFAULT_PROJECT_STALE_AFTER_DAYS = 30;

const PROJECT_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MEMORY_FILES = ['README.md', 'notes.md'] as const;
const MAX_FILE_BYTES = 256 * 1024;

export type ProjectContextErrorCode = 'invalid-project-name' | 'path-escape';

export class ProjectContextError extends Error {
  readonly code: ProjectContextErrorCode;

  constructor(code: ProjectContextErrorCode, message: string) {
    super(message);
    this.name = 'ProjectContextError';
    this.code = code;
  }
}

export type ProjectWarningCode = 'stale' | 'missing-freshness' | 'invalid-freshness';

export interface ProjectContextWarning {
  code: ProjectWarningCode;
  file: string;
  message: string;
}

export interface ProjectContextFile {
  name: (typeof MEMORY_FILES)[number];
  path: string;
  exists: boolean;
  content: string | null;
  truncated: boolean;
  freshness: FreshnessResult | null;
  /** True when strict freshness withheld this existing file's content. */
  omitted: boolean;
}

export interface ProjectContextProject {
  project: string;
  exists: boolean;
  dir: string;
  canonicalMemoryDbPath: string;
  memoryTags: string[];
  hasIsolatedDb: boolean;
  files: ProjectContextFile[];
  warnings: ProjectContextWarning[];
}

export interface ProjectContextOptions {
  staleAfterDays?: number;
  /** Withhold content for files with stale, invalid, or missing freshness metadata. */
  strictFreshness?: boolean;
}

export interface FormatProjectContextOptions {
  maxChars?: number;
  /** Optional map of `fileName -> sha256` already seen; matching files emit a compact stub. */
  seenHashes?: Record<string, string>;
  /** Populated with current `fileName -> sha256` hashes for non-omitted files. */
  nextHashes?: Record<string, string>;
}

/** Reject names that are not a single safe path segment inside `memory/projects/`. */
export function validateProjectName(project: unknown): string {
  if (typeof project !== 'string' || !PROJECT_NAME_RE.test(project)) {
    throw new ProjectContextError('invalid-project-name', `Invalid project name: ${JSON.stringify(project)}`);
  }
  if (WINDOWS_RESERVED_NAME_RE.test(project)) {
    throw new ProjectContextError('invalid-project-name', `Invalid project name: ${JSON.stringify(project)}`);
  }
  // Windows strips trailing dots during path normalization, so the key would diverge from the directory read.
  if (project.endsWith('.')) {
    throw new ProjectContextError('invalid-project-name', `Invalid project name: ${JSON.stringify(project)}`);
  }
  return project;
}

function isContained(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function assertContained(parentReal: string, targetReal: string, label: string): void {
  if (!isContained(parentReal, targetReal)) {
    throw new ProjectContextError(
      'path-escape',
      `${label} resolves outside its project memory directory (${targetReal})`,
    );
  }
}

function readTextBounded(filePath: string): { text: string; truncated: boolean } {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const truncated = bytesRead > MAX_FILE_BYTES;
    return {
      text: buffer.subarray(0, Math.min(bytesRead, MAX_FILE_BYTES)).toString('utf8'),
      truncated,
    };
  } finally {
    fs.closeSync(fd);
  }
}

function inspectFile(
  filePath: string,
  name: ProjectContextFile['name'],
  projectDirReal: string,
  staleAfterDays: number,
): { file: ProjectContextFile; warning: ProjectContextWarning | null } {
  const missing: ProjectContextFile = {
    name,
    path: filePath,
    exists: false,
    content: null,
    truncated: false,
    freshness: null,
    omitted: false,
  };

  try {
    fs.lstatSync(filePath);
  } catch (err: any) {
    if (err?.code === 'ENOENT') return { file: missing, warning: null };
    throw err;
  }

  // Fail closed on symlinks/junctions that resolve outside the project directory.
  let fileReal: string;
  try {
    fileReal = fs.realpathSync.native(filePath);
  } catch {
    throw new ProjectContextError('path-escape', `${name} could not be resolved safely`);
  }
  assertContained(projectDirReal, fileReal, `${name}`);

  let realStat: fs.Stats;
  try {
    realStat = fs.statSync(fileReal);
  } catch (err: any) {
    if (err?.code === 'ENOENT') return { file: missing, warning: null };
    throw err;
  }
  if (!realStat.isFile()) return { file: missing, warning: null };

  const { text, truncated } = readTextBounded(fileReal);
  const freshness = checkFreshnessFromFrontmatter(fileReal, parseSimpleFrontmatter(text), staleAfterDays);

  let warning: ProjectContextWarning | null = null;
  if (freshness.stale) {
    warning = {
      code: 'stale',
      file: name,
      message: `${name} is stale (updated ${freshness.updated}, ${freshness.daysSinceUpdate}d old, limit ${freshness.staleAfterDays}d); review before relying on it.`,
    };
  } else if (freshness.error) {
    warning = {
      code: 'invalid-freshness',
      file: name,
      message: `${name} has invalid freshness metadata (${freshness.error}); treat its contents as unverified.`,
    };
  } else if (!freshness.updated) {
    warning = {
      code: 'missing-freshness',
      file: name,
      message: `${name} has no 'updated:' freshness metadata; treat its contents as unverified.`,
    };
  }

  return {
    file: { name, path: filePath, exists: true, content: text, truncated, freshness, omitted: false },
    warning,
  };
}

/**
 * Read only `memory/projects/<name>/README.md` and `notes.md`.
 * Invalid names and path escapes throw; a missing project returns `exists: false`.
 */
export function readProjectContext(
  root: string,
  project: unknown,
  opts: ProjectContextOptions = {},
): ProjectContextProject {
  const projectName = validateProjectName(project);
  const rootDir = path.resolve(root);
  const projectsRoot = resolveStateReadPath(rootDir, 'memory/projects', 'memory/projects');
  const dir = path.join(projectsRoot, projectName);
  const canonicalMemoryDbPath = resolveStateWriteTarget(rootDir, 'memory/agent-memory-db', 'memory/agent-memory-db');
  const staleAfterDays =
    typeof opts.staleAfterDays === 'number' && Number.isFinite(opts.staleAfterDays)
      ? opts.staleAfterDays
      : DEFAULT_PROJECT_STALE_AFTER_DAYS;

  const missingProject: ProjectContextProject = {
    project: projectName,
    exists: false,
    dir,
    canonicalMemoryDbPath,
    memoryTags: [`project:${projectName}`],
    hasIsolatedDb: false,
    files: [],
    warnings: [],
  };

  if (!fs.existsSync(projectsRoot)) return missingProject;
  let projectsRootReal: string;
  let rootReal: string;
  try {
    projectsRootReal = fs.realpathSync.native(projectsRoot);
    rootReal = fs.realpathSync.native(rootDir);
  } catch {
    throw new ProjectContextError('path-escape', 'memory/projects could not be resolved safely');
  }
  // Fail closed if memory/projects itself is redirected outside AI Town.
  assertContained(rootReal, projectsRootReal, 'memory/projects');

  let projectStat: fs.Stats;
  try {
    projectStat = fs.lstatSync(dir);
  } catch (err: any) {
    if (err?.code === 'ENOENT') return missingProject;
    throw err;
  }
  if (!projectStat.isDirectory() && !projectStat.isSymbolicLink()) return missingProject;

  let projectDirReal: string;
  try {
    projectDirReal = fs.realpathSync.native(dir);
  } catch {
    throw new ProjectContextError('path-escape', `Project directory "${projectName}" could not be resolved safely`);
  }
  assertContained(projectsRootReal, projectDirReal, `Project directory "${projectName}"`);

  const files: ProjectContextFile[] = [];
  const warnings: ProjectContextWarning[] = [];
  for (const name of MEMORY_FILES) {
    const { file, warning } = inspectFile(path.join(dir, name), name, projectDirReal, staleAfterDays);
    files.push(
      opts.strictFreshness && warning && file.exists
        ? { ...file, content: null, truncated: false, omitted: true }
        : file,
    );
    if (warning) warnings.push(warning);
  }

  return {
    project: projectName,
    exists: true,
    dir,
    canonicalMemoryDbPath,
    memoryTags: [`project:${projectName}`],
    hasIsolatedDb: fs.existsSync(path.join(dir, 'agent-memory-db')),
    files,
    warnings,
  };
}

function computeSha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function truncateBounded(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const suffix = '\n\n...[truncated]';
  // Never exceed maxChars, even when the budget is smaller than the suffix itself.
  if (maxChars <= suffix.length) return text.slice(0, maxChars).trimEnd();
  const budget = maxChars - suffix.length;
  return `${text.slice(0, budget).trimEnd()}${suffix}`;
}

/**
 * Trim overflowing Markdown by dropping or trimming trailing `## ` sections
 * before falling back to character slicing, keeping headers and warnings intact.
 */
function truncateSectionAware(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const parts = text.split(/\n(?=## )/);
  if (parts.length <= 1) return truncateBounded(text, maxChars);

  const suffix = '\n\n...[truncated]';
  if (maxChars <= suffix.length + 40) return truncateBounded(text, maxChars);

  // If the preamble itself is oversized, fall back to character slicing.
  if (parts[0]!.length > maxChars - suffix.length) return truncateBounded(text, maxChars);

  // Keep preamble + Memory Lookup + Freshness intact when possible; drop content
  // sections from the tail. A section that does not fit is dropped whole (never
  // sliced) and the truncation marker is appended.
  const kept: string[] = [];
  let used = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const sep = i === 0 ? '' : '\n';
    const nextLen = used + sep.length + part.length;
    if (nextLen + suffix.length <= maxChars) {
      kept.push(`${sep}${part}`);
      used = nextLen;
      continue;
    }
    return `${kept.join('')}${suffix}`;
  }
  return truncateBounded(text, maxChars);
}

function finalizeBounded(text: string, maxChars: number): string {
  const body = truncateSectionAware(text, maxChars);
  return body.length < maxChars ? `${body}\n` : body;
}

/** Render a bounded, project-only Markdown projection for task briefs. */
export function formatProjectContextMarkdown(
  context: ProjectContextProject,
  opts: FormatProjectContextOptions = {},
): string {
  const maxChars =
    typeof opts.maxChars === 'number' && opts.maxChars > 0
      ? opts.maxChars
      : DEFAULT_PROJECT_CONTEXT_MAX_CHARS;
  const tag = `project:${context.project}`;

  if (!context.exists) {
    return finalizeBounded(
      `# Project Context: ${context.project}\n\n> No memory found at \`memory/projects/${context.project}/\`. Create that directory (README.md, notes.md) before relying on project memory.\n> Project memory is facts-only; lessons and improvements live in \`memory/town/LEARNINGS.md\` under \`## project:${context.project}\`.\n> Query Tier 3 only with tags: \`["project:${context.project}"]\`.\n`,
      maxChars,
    );
  }

  const lines = [
    `# Project Context: ${context.project}`,
    '',
    `> Read-only projection of \`memory/projects/${context.project}/{README.md,notes.md}\`.`,
    '> This contains no personal preferences and no other project folders.',
    `> Project memory is facts-only. Lessons, gotchas, and improvements live in \`memory/town/LEARNINGS.md\` under \`## project:${context.project}\`.`,
    '',
    '## Memory Lookup',
    `- Town lessons: \`memory/town/LEARNINGS.md\` section \`## project:${context.project}\` (read-only projection; all agents may read it).`,
    '- Shared DB: `memory/agent-memory-db` (LanceDB via `agent-memory-mcp`).',
    `- Query/recall only with tags: \`["${tag}"]\`.`,
    '- Never query shared memory without this project tag.',
    '- Only master/ops may store memory; workers propose evidence-backed learnings in their reports.',
    '',
    '## Freshness',
  ];

  if (context.warnings.length === 0) {
    lines.push('- No freshness warnings.');
  } else {
    for (const warning of context.warnings) {
      lines.push(`- WARNING: ${warning.message}`);
    }
  }

  for (const file of context.files) {
    lines.push('', `## ${file.name}`);
    if (!file.exists) {
      lines.push('_Not found._');
      continue;
    }
    if (file.omitted) {
      lines.push('_Omitted in strict mode: freshness is stale, invalid, or missing. Do not rely on this file; see the WARNING above._');
      continue;
    }
    const trimmed = file.content?.trim() ? file.content.trim() : '';
    if (trimmed) {
      const sha = computeSha256(trimmed);
      if (opts.nextHashes) opts.nextHashes[file.name] = sha;
      if (opts.seenHashes?.[file.name] === sha) {
        lines.push(`_Unchanged since previous injection (sha256:${sha.slice(0, 8)})._`);
        continue;
      }
      lines.push(trimmed);
    } else {
      lines.push('_Empty file._');
    }
    if (file.truncated) lines.push('', '_[File truncated at the read limit.]_');
  }

  return finalizeBounded(lines.join('\n'), maxChars);
}
