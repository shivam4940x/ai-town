import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as GuardrailsCore from '../scripts/lib/guardrails-core.js';

const DEFAULT_AI_TOWN_ROOT = '{{AI_TOWN_ROOT}}';
const DEFAULT_USER_PREFS_DIR = '{{AI_TOWN_USER_DIR}}';
const DEFAULT_KILO_ROLE = '{{KILO_ROLE}}';
const CORE_RELATIVE = ['scripts', 'lib', 'guardrails-core.ts'];

function untemplated(val: any) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || (trimmed.startsWith('{{') && trimmed.endsWith('}}'))) return '';
  return trimmed;
}

function resolveCoreModuleUrl() {
  const candidates: string[] = [];
  const configuredRoot = untemplated(DEFAULT_AI_TOWN_ROOT);
  if (configuredRoot) candidates.push(path.join(configuredRoot, ...CORE_RELATIVE));
  candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', ...CORE_RELATIVE));
  if (process.env.AI_TOWN_ROOT) {
    candidates.push(path.join(process.env.AI_TOWN_ROOT, ...CORE_RELATIVE));
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return pathToFileURL(candidates[0] ?? CORE_RELATIVE.join(path.sep)).href;
}

const core = (await import(resolveCoreModuleUrl())) as typeof GuardrailsCore;

export const resolveRealPath = core.resolveRealPath;
export const isSecretTargetPath = core.isSecretTargetPath;
export const detectGitCheckoutKind = core.detectGitCheckoutKind;
export const checkToolExecuteBefore = core.checkToolExecuteBefore;
export const isTownSessionContext = core.isTownSessionContext;
export const redactSecrets = core.redactSecrets;
export const applyToolExecuteAfter = core.applyToolExecuteAfter;
export const readTownBootLines = core.readTownBootLines;

/**
 * Kilo v1 plugin adapter (`tool.execute.before` / `tool.execute.after`).
 * Shares all policy with OpenCode and Claude Code via `scripts/lib/guardrails-core.ts`.
 */
export const AiTownGuardrailsPlugin = async (ctx: any = {}) => {
  const sessionDir = String(ctx.location?.directory ?? ctx.directory ?? ctx.project?.path ?? '').trim();
  const rootDir =
    untemplated(DEFAULT_AI_TOWN_ROOT) ||
    process.env.AI_TOWN_ROOT ||
    ctx.directory ||
    ctx.project?.path ||
    '';
  const userPrefsDir =
    untemplated(DEFAULT_USER_PREFS_DIR) ||
    process.env.AI_TOWN_USER_DIR ||
    path.join(os.homedir(), '.ai-town');
  const role = String(
    process.env.AI_TOWN_ROLE || untemplated(DEFAULT_KILO_ROLE) || '',
  )
    .trim()
    .toLowerCase();

  const state = {
    modifiedFiles: new Set<string>(),
    taskBriefs: new Set<string>(),
    rootDir,
  };

  let bootInjected = false;
  const inTown = () =>
    isTownSessionContext({
      cwd: sessionDir,
      rootDir,
      pane: process.env.HC_TERMINAL_ID,
      env: process.env,
    });

  return {
    'experimental.chat.system.transform': async (_input: any = {}, output: any = {}) => {
      if (bootInjected || !inTown()) return;
      const lines = readTownBootLines(rootDir, role);
      if (!lines.length) return;
      if (!output || typeof output !== 'object') return;
      if (!Array.isArray(output.system)) output.system = [];
      output.system.push(lines.join('\n'));
      bootInjected = true;
    },
    'tool.execute.before': async (input: any = {}, output: any = {}) => {
      checkToolExecuteBefore({
        tool: input.tool,
        args: output.args ?? input.args ?? {},
        env: process.env,
        homeDir: os.homedir(),
        rootDir,
        cwd: sessionDir,
        userPrefsDir,
        role,
      });
    },
    'tool.execute.after': async (input: any = {}, output: any = {}) => {
      if (!inTown()) return;
      applyToolExecuteAfter(
        {
          tool: input.tool,
          status: output.status ?? 'completed',
          input: output.args ?? input.args ?? {},
          result: output.result ?? output,
        },
        state,
      );
    },
  };
};

export default AiTownGuardrailsPlugin;
