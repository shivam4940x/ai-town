#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { getRootDir } from '../lib/common.js';
import { writeTempFile } from '../lib/agent-communication.js';
import { redactText } from '../lib/redact.js';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function has(name: string): boolean {
  return process.argv.includes(name);
}

const root = process.env.TOWN_ROOT ? path.resolve(process.env.TOWN_ROOT) : getRootDir();
const response = has('--response');
const project = arg('--project');
const title = arg('--title') ?? 'response';
let filePath = arg('--path');

if (response) {
  if (filePath) {
    console.error('Use either --path or --response, not both.');
    process.exit(64);
  }
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const safeTitle = title.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'response';
  if (project) {
    filePath = path.join('temp', project, 'responses', date, `${time}-${safeTitle}.md`);
  } else {
    console.error('DEPRECATED: write-temp --response without --project writes to temp/responses/ (v1 compat). Use --project <name> for a project-scoped path temp/<project>/responses/.');
    filePath = path.join('temp', 'responses', date, `${time}-${safeTitle}.md`);
  }
}

if (!filePath) {
  console.error('Usage: bun scripts/cli/write-temp.ts --path <temp-relative-path> [--content "..."]');
  console.error('   or: bun scripts/cli/write-temp.ts --response --title "<title>" [--project <name>] [--content "..."]');
  process.exit(64);
}

const contentFlag = arg('--content');
let content = contentFlag !== undefined ? contentFlag : fs.readFileSync(0, 'utf8');
content = redactText(content).text;

try {
  const written = writeTempFile(root, { path: filePath, content });
  console.log(`WROTE ${written}`);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`WRITE_FAILED ${message}`);
  console.error(
    `ASK: bun scripts/cli/ask-help.ts --to <pane> --task write-temp --error "${message.replace(/"/g, '\\"')}"`,
  );
  process.exit(2);
}