#!/usr/bin/env bun
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getRootDir } from '../lib/common.js';
import { writeHelpRequest, type HelpRequestInput } from '../lib/agent-communication.js';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function has(name: string): boolean {
  return process.argv.includes(name);
}

const root = getRootDir();
const target = arg('--to') ?? '';
const task = arg('--task') ?? 'unspecified';
const error = arg('--error') ?? '';

if (!target || !error) {
  console.error('Usage: bun scripts/cli/ask-help.ts --to <pane> --task <id> --error "<exact>"');
  console.error('  [--tried "attempt 1|attempt 2"] [--need "<what you need>"]');
  console.error('  [--fallback "<safe next step>"] [--scope "..."] [--owner "..."]');
  console.error('  [--type BLOCKER|MISSING_DIR|PERMISSION|TOOL|MCP|SPEC] [--pane <requester>] [--no-send]');
  process.exit(64);
}

const tried = (arg('--tried') ?? '').split('|').map((entry) => entry.trim()).filter(Boolean);
const need = arg('--need') ?? 'Guidance to unblock.';
const fallback = arg('--fallback') ?? 'Continue with the safest fallback or re-scope; do not retry blindly.';
const scope = arg('--scope');
const owner = arg('--owner');
const type = arg('--type');
const request: HelpRequestInput = {
  task,
  target,
  error,
  tried,
  need,
  fallback,
  requester: process.env.HC_TERMINAL_ID ?? 'unknown',
};
if (scope !== undefined) request.scope = scope;
if (owner !== undefined) request.owner = owner;
if (type !== undefined) request.type = type;
const result = writeHelpRequest(root, request);

const relative = path.relative(root, result.filePath);
const oneLine = (value: string, max = 300) => value.replace(/\s+/g, ' ').slice(0, max);
const message = `ASSIST ${task}: ${oneLine(error)} | help: ${relative} | tried: ${oneLine(tried.join(' | ') || 'none')} | need: ${oneLine(need)}`;

console.log(`HELP_FILE ${result.filePath}`);

if (has('--no-send')) {
  console.log('SEND skipped (--no-send)');
  process.exit(0);
}

const sent = spawnSync('hc', ['send', target, message], { encoding: 'utf8' });
if (sent.error) {
  console.error(`SEND_FAILED ${sent.error.message}`);
  console.error(`DURABLE_HELP ${result.filePath}`);
  process.exit(1);
}
if (sent.status !== 0) {
  console.error(`SEND_FAILED ${sent.stderr?.trim() || sent.status}`);
  console.error(`DURABLE_HELP ${result.filePath}`);
  process.exit(1);
}
console.log(`SENT ${target}`);