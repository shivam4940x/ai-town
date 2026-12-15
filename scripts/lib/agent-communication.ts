import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteText } from './common.js';

export const HELP_DIR = 'temp/help';

function safeToken(value: string, fallback = 'item'): string {
  const token = String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return token || fallback;
}

function stamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Write only under <root>/temp, creating parent directories atomically. */
export function writeTempFile(
  root: string,
  opts: { path: string; content: string; mode?: number },
): string {
  const tempRoot = path.resolve(root, 'temp');
  const full = path.resolve(root, opts.path);
  if (!isInside(tempRoot, full)) {
    throw new Error('write-temp path must be inside temp/');
  }
  atomicWriteText(full, opts.content, opts.mode);
  return full;
}

export interface HelpRequestInput {
  task: string;
  target: string;
  error: string;
  tried: string[];
  need: string;
  fallback?: string;
  scope?: string;
  owner?: string;
  type?: string;
  requester?: string;
}

export function writeHelpRequest(root: string, req: HelpRequestInput): {
  filePath: string;
  content: string;
} {
  const file = path.join(
    root,
    HELP_DIR,
    `${stamp()}-${safeToken(req.task, 'task')}-${safeToken(req.target, 'target')}.md`,
  );
  const tried = req.tried.length
    ? req.tried.map((entry) => `- ${entry}`).join('\n')
    : '- (none recorded)';
  const content = [
    `# Assistance Request — ${req.task}`,
    '',
    `- **Type:** ${req.type ?? 'BLOCKER'}`,
    `- **Target:** ${req.target}`,
    `- **Scope:** ${req.scope ?? 'unspecified'}`,
    `- **Requester pane:** ${req.requester ?? 'unknown'}`,
    `- **Created:** ${new Date().toISOString()}`,
    `- **Owner:** ${req.owner ?? req.target}`,
    '',
    '## Exact error',
    '```',
    req.error,
    '```',
    '',
    '## Tried',
    tried,
    '',
    '## Needed',
    req.need,
    '',
    '## Fallback',
    req.fallback ?? 'Continue with the safest fallback or re-scope; do not retry blindly.',
    '',
  ].join('\n');

  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWriteText(file, content);
  return { filePath: file, content };
}