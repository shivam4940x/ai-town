import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'bun:test';
import { getRootDir } from '../../scripts/lib/common.js';

export const REPO_ROOT = getRootDir();
export const tempDirs: string[] = [];
// Legacy guard tests assume an assigned role; runtime sessions start roleless.
process.env.AI_TOWN_ROLE = 'master';

export function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-m3-'));
  tempDirs.push(dir);
  return dir;
}

export function makeHookContext() {
  const hooks: Record<string, any> = {};
  return {
    hooks,
    ctx: {
      tool: { hook: async (name: any, cb: any) => { hooks[`tool.${name}`] = cb; } },
      session: { hook: async (name: any, cb: any) => { hooks[`session.${name}`] = cb; } },
    },
  };
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
