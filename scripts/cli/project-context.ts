#!/usr/bin/env bun
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir } from '../lib/common.js';
import { readJsonQuarantine, writeJson } from '../lib/state-store.js';
import {
  formatProjectContextMarkdown,
  ProjectContextError,
  readProjectContext,
} from '../lib/project-context.js';

const USAGE = `Usage: bun scripts/cli/project-context.ts --project <name> [options]

Read-only project memory projection (memory/projects/<name>/{README.md,notes.md}).

Options:
  --project <name>         Project folder under memory/projects/ (required)
  --root <dir>             AI Town root (default: repository root)
  --max-chars <n>          Bound rendered Markdown output (positive integer, default 6000)
  --stale-after-days <n>   Freshness limit when frontmatter omits it (positive integer, default 30)
  --strict-freshness       Withhold stale/invalid/missing-freshness file content (exit 2 if omitted)
  --dedupe-task <id>       Dedupe unchanged file contents against temp/context-manifest.json
  --json                   Print the projection as JSON instead of Markdown
  -h, --help               Show this help`;

function readOption(argv: string[], name: string): string | null {
  const idx = argv.indexOf(name);
  if (idx === -1) return null;
  const value = argv[idx + 1];
  return typeof value === 'string' && !value.startsWith('--') ? value : null;
}

/** Returns undefined when absent, null when present but not a finite positive integer. */
function readPositiveIntOption(argv: string[], name: string): number | null | undefined {
  const idx = argv.indexOf(name);
  if (idx === -1) return undefined;
  const raw = argv[idx + 1];
  if (typeof raw !== 'string' || raw.startsWith('--')) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function main(argv: string[]): number {
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(USAGE);
    return 0;
  }

  const project = readOption(argv, '--project');
  if (!project) {
    console.error(USAGE);
    return 1;
  }

  const rootIdx = argv.indexOf('--root');
  let root: string;
  if (rootIdx === -1) {
    root = getRootDir(import.meta.url);
  } else {
    const rootValue = argv[rootIdx + 1];
    if (!rootValue || rootValue.startsWith('--')) {
      console.error('--root requires a value');
      return 1;
    }
    root = path.resolve(rootValue);
  }
  const maxChars = readPositiveIntOption(argv, '--max-chars');
  const staleAfterDays = readPositiveIntOption(argv, '--stale-after-days');
  const strictFreshness = argv.includes('--strict-freshness');
  const dedupeTask = readOption(argv, '--dedupe-task');
  if (maxChars === null) {
    console.error('--max-chars must be a positive integer');
    return 1;
  }
  if (staleAfterDays === null) {
    console.error('--stale-after-days must be a positive integer');
    return 1;
  }

  try {
    const context = readProjectContext(root, project, {
      ...(staleAfterDays !== undefined ? { staleAfterDays } : {}),
      ...(strictFreshness ? { strictFreshness: true } : {}),
    });

    const manifestPath = path.join(root, 'temp', 'context-manifest.json');
    let seenHashes: Record<string, string> | undefined;
    const nextHashes: Record<string, string> = {};
    if (dedupeTask) {
      const { data } = readJsonQuarantine<{ tasks?: Record<string, Record<string, string>> }>(manifestPath, {});
      seenHashes = data?.tasks?.[`${dedupeTask}:${project}`];
    }

    const markdown = formatProjectContextMarkdown(context, {
      ...(maxChars !== undefined ? { maxChars } : {}),
      ...(seenHashes ? { seenHashes } : {}),
      ...(dedupeTask ? { nextHashes } : {}),
    });

    if (dedupeTask && Object.keys(nextHashes).length > 0) {
      const { data } = readJsonQuarantine<{ tasks?: Record<string, Record<string, string>> }>(manifestPath, {});
      const tasks = { ...(data?.tasks ?? {}), [`${dedupeTask}:${project}`]: nextHashes };
      writeJson(manifestPath, { tasks });
    }
    if (argv.includes('--json')) {
      console.log(JSON.stringify({ ...context, markdown }, null, 2));
    } else {
      // Warnings live in the single stdout payload only; stderr is reserved for actual errors.
      // Write the already-bounded Markdown verbatim: console.log would append a newline past maxChars.
      process.stdout.write(markdown);
    }
    return context.files.some((file) => file.omitted) ? 2 : 0;
  } catch (err) {
    if (err instanceof ProjectContextError) {
      console.error(`${err.code}: ${err.message}`);
      return 1;
    }
    throw err;
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  process.exit(main(process.argv.slice(2)));
}
