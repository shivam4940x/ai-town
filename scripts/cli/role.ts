#!/usr/bin/env bun
import { getRootDir } from '../lib/common.js';
import {
  resolveSessionId,
  resolveSessionRole,
  writeSessionRole,
  TOWN_ROLES,
} from '../lib/guardrails-core.js';

function readOption(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function main(argv: string[]): void {
  const command = String(argv[0] ?? 'show').trim().toLowerCase();
  const rootDir = readOption(argv, '--root') || process.env.AI_TOWN_ROOT || getRootDir();
  const sessionId = resolveSessionId(process.env, readOption(argv, '--session') ?? '');
  if (!sessionId) {
    console.error('Cannot determine session ID. Pass --session <id>.');
    process.exit(1);
  }

  if (command === 'set') {
    const role = String(argv[1] ?? '').trim().toLowerCase();
    if (!role) {
      console.error(`Usage: role.ts set <${TOWN_ROLES.join('|')}> [--session <id>] [--root <dir>]`);
      process.exit(1);
    }
    try {
      const applied = writeSessionRole(rootDir, sessionId, role, 'cli');
      console.log(`Role set: ${applied} (session ${sessionId})`);
    } catch (err: any) {
      console.error(String(err?.message ?? err));
      process.exit(1);
    }
    return;
  }

  if (command === 'clear') {
    writeSessionRole(rootDir, sessionId, '');
    console.log(`Role cleared (session ${sessionId})`);
    return;
  }

  if (command === 'show') {
    const role = resolveSessionRole({ rootDir, sessionId });
    console.log(`${role || 'unbound'} (session ${sessionId})`);
    return;
  }

  console.error(`Unknown command "${command}". Use set|clear|show.`);
  process.exit(1);
}

main(process.argv.slice(2));
