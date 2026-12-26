import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as GuardrailsCore from '../scripts/lib/guardrails-core.js';

// Rendered by scripts/cli/sync-configs.ts when synced to ~/.config/opencode/plugins/.
// Unrendered placeholders stay inert during direct unit testing.
const DEFAULT_AI_TOWN_ROOT = '{{AI_TOWN_ROOT}}';
const DEFAULT_USER_PREFS_DIR = '{{AI_TOWN_USER_DIR}}';
const DEFAULT_OPENCODE_ROLE = '{{OPENCODE_ROLE}}';

const CORE_RELATIVE = ['scripts', 'lib', 'guardrails-core.ts'];

function untemplated(val: any) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || (trimmed.startsWith('{{') && trimmed.endsWith('}}'))) return '';
  return trimmed;
}

/** Read the master role from the local config file when AI_TOWN_ROLE env is unset. */
function resolveRoleFromConfig(rootDir: string): string {
  if (!rootDir) return '';
  const candidates = [
    path.join(rootDir, '.user', 'config.json'),
    path.join(rootDir, '.personal', 'local.config.json'),
    path.join(rootDir, 'local.config.json'),
  ];
  const memoryWriteRoles = new Set(['master', 'coordinator', 'lead', 'ops']);
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      const roles = parsed?.roles;
      if (!roles || typeof roles !== 'object') continue;
      for (const roleVal of Object.values(roles)) {
        const raw = Array.isArray(roleVal) ? roleVal : typeof roleVal === 'string' ? [roleVal] : [];
        for (const item of raw) {
          if (typeof item !== 'string') continue;
          for (const part of item.split(',')) {
            const normalized = part.trim().toLowerCase();
            if (normalized && memoryWriteRoles.has(normalized)) {
              return normalized;
            }
          }
        }
      }
    } catch {
      // Ignore missing or malformed config files.
    }
  }
  return '';
}

/**
 * The synced plugin is transpiled into `~/.config/opencode/plugins/` without a
 * bundler, so the shared core is loaded from the repo root at runtime. The
 * rendered root wins; the relative path keeps in-repo imports (tests) working
 * when the placeholder is unrendered.
 */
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
export const redactSecrets = core.redactSecrets;
export const containsSecrets = core.containsSecrets;
export const extractToolPaths = core.extractToolPaths;
export const isWorktreeRequired = core.isWorktreeRequired;
export const isTownSessionContext = core.isTownSessionContext;
export const applyToolExecuteAfter = core.applyToolExecuteAfter;
export const applyCompactionContext = core.applyCompactionContext;
export const readTownBootLines = core.readTownBootLines;

interface GuardrailSettings {
  env: NodeJS.ProcessEnv;
  homeDir: string;
  rootDir: string;
  userPrefsDir: string;
  role: string;
  cwd: string;
}

/** Resolve guardrail settings from explicit options, environment, and plugin context. */
function resolveGuardrailOptions(ctx: any = {}, opts: any = {}): GuardrailSettings {
  const homeDir = opts.homeDir ?? os.homedir();
  const env = opts.env ?? process.env;
  const cwd = String(opts.cwd ?? ctx.location?.directory ?? ctx.directory ?? ctx.project?.path ?? '').trim();
  const rootDir =
    opts.rootDir ??
    (untemplated(DEFAULT_AI_TOWN_ROOT) || env.AI_TOWN_ROOT || ctx.location?.directory || ctx.directory || '');
  const userPrefsDir =
    opts.userPrefsDir ??
    (untemplated(DEFAULT_USER_PREFS_DIR) || env.AI_TOWN_USER_DIR || path.join(homeDir, '.ai-town'));
  const role = opts.role ?? env.AI_TOWN_ROLE ?? resolveRoleFromConfig(rootDir) ?? untemplated(DEFAULT_OPENCODE_ROLE);
  return { env, homeDir, rootDir, userPrefsDir, role: String(role || '').trim().toLowerCase(), cwd };
}

/** Register guardrails on an OpenCode v2 plugin context. */
export async function setupGuardrails(ctx: any = {}, opts: any = {}) {
  const settings = resolveGuardrailOptions(ctx, opts);
  const state = {
    modifiedFiles: new Set<string>(),
    taskBriefs: new Set<string>(),
    rootDir: settings.rootDir,
  };
  const inTown = () =>
    isTownSessionContext({
      cwd: settings.cwd,
      rootDir: settings.rootDir,
      pane: settings.env.HC_TERMINAL_ID,
      env: settings.env,
    });

  await ctx.tool.hook('execute.before', async (event: any = {}) => {
    checkToolExecuteBefore({
      tool: event.tool,
      args: event.input ?? {},
      ...settings,
    });
  });

  await ctx.tool.hook('execute.after', async (event: any = {}) => {
    if (!inTown()) return;
    applyToolExecuteAfter(event, state);
  });

  await ctx.session.hook('created', async (event: any = {}) => {
    if (!inTown()) return event;
    const lines = readTownBootLines(settings.rootDir, settings.role);
    if (!lines.length) return event;
    if (!Array.isArray(event.system)) event.system = [];
    event.system.push({ type: 'text', text: lines.join('\n') });
    return event;
  });

  await ctx.session.hook('compaction', async (event: any = {}) => {
    if (!inTown()) return;
    applyCompactionContext(event, state);
  });
}

/** OpenCode v2 plugin definition. */
export default {
  id: 'ai-town.guardrails',
  setup: setupGuardrails,
};
