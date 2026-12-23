import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type AnyRecord = Record<string, any>;

export interface EnvParseResult {
  exists: boolean;
  envPath: string;
  values: Record<string, string>;
}

export interface LocalConfigResult {
  exists: boolean;
  valid: boolean;
  configPath: string;
  userPrefsDir: string;
  projectsRoot: string;
  extraAllowedPaths: string[];
  roles: AnyRecord;
  personalization: AnyRecord;
  agents: { supported: string[]; enabled: string[] };
  integrations: ReturnType<typeof normalizeIntegrations>;
  doctor: { declined: string[] };
  raw: AnyRecord | null;
}

interface LoadLocalConfigOptions {
  userPrefsDir?: string;
  dotEnv?: EnvParseResult | null;
  env?: NodeJS.ProcessEnv;
}

export const REQUIRED_DIRS = [
  '.personal',
  '.personal/preferences',
  '.personal/context',
  'work',
  'temp/ai-town',
  'temp/responses',
  'sessions/pi',
  'memory/agent-memory-db',
];

export const SUPPORTED_HARNESSES = ['agy', 'opencode', 'kilo', 'pi', 'hermes', 'claude', 'kiro', 'cline', 'codewhale', 'codex'];
export const MASTER_ROLE_ALIASES = new Set(['master', 'coordinator', 'lead']);
export const WORKER_ROLES = ['builder', 'scout', 'ops', 'co-lead'];

export const DEFAULT_PERSONALIZATION = {
  ownerName: '',
  defaultBranch: 'main',
  commitStyle: 'conventional',
  preferredSkills: ['graphify'],
  notes: '',
};

export const PREFERENCE_FILES = [
  'IDENTITY.md',
  'DA_IDENTITY.md',
  'PRINCIPAL_IDENTITY.md',
  'OPERATIONAL_PREFERENCES.md',
  'AI_WRITING_PATTERNS.md',
  'TELOS.md',
  'PROJECTS.md',
];

export const DEFAULT_AGENTS = {
  supported: [...SUPPORTED_HARNESSES],
  enabled: [],
};

export const DEFAULT_INTEGRATIONS = {
  preferences: {
    enabled: true,
    userDir: '',
  },
  herdr: {
    enabled: true,
    fallback: 'shell',
  },
  rtk: {
    enabled: true,
  },
};

const isPlainObject = (val: unknown): val is AnyRecord =>
  val !== null && typeof val === 'object' && !Array.isArray(val);

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

/** Resolve a CLI executable path in PATH without spawning a subprocess. */
export function resolveCommand(cmd: string): string | null {
  const trimmed = cmd.trim();
  if (!trimmed) return null;

  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return isExecutableFile(trimmed) ? path.resolve(trimmed) : null;
  }

  const pathEnv = process.env.PATH || process.env.Path || '';
  if (!pathEnv) return null;
  const dirs = pathEnv
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean);

  if (process.platform === 'win32') {
    const pathextRaw = process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC';
    const exts = pathextRaw.split(';').map((e) => e.trim()).filter(Boolean);
    const hasExt = path.extname(trimmed).length > 0;
    for (const dir of dirs) {
      const base = path.join(dir, trimmed);
      if (hasExt && isExecutableFile(base)) return base;
      for (const ext of exts) {
        const candidate = `${base}${ext}`;
        if (isExecutableFile(candidate)) return candidate;
      }
    }
    return null;
  }

  for (const dir of dirs) {
    const candidate = path.join(dir, trimmed);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

/** Resolve a harness executable path in PATH, with Windows LocalAppData fallback for Kiro CLI. */
export function resolveHarnessCommand(name: string): string | null {
  if (name !== 'kiro') return resolveCommand(name);
  const inPath = resolveCommand('kiro') ?? resolveCommand('kiro-cli');
  if (inPath) return inPath;
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const fallback = path.join(localAppData, 'Kiro-Cli', 'kiro-cli.exe');
    if (fs.existsSync(fallback)) return fallback;
  }
  return null;
}

/** Normalize a role config value (string, comma-separated string, or string[]) into unique lowercase role names. */
export function normalizeRoles(value: unknown): string[] {
  const rawItems = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawItems) {
    if (typeof item !== 'string') continue;
    for (const part of item.split(',')) {
      const normalized = part.trim().toLowerCase();
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    }
  }
  return out;
}

/** Backwards-compatible alias for `normalizeRoles`. */
export const parseRoles = normalizeRoles;

/** Return true if `value` includes `role` (case-insensitive, master-alias-aware). */
export function hasRole(value: unknown, role: string): boolean {
  const target = role.trim().toLowerCase();
  if (!target) return false;
  const roles = normalizeRoles(value);
  if (MASTER_ROLE_ALIASES.has(target)) {
    return roles.some((r) => MASTER_ROLE_ALIASES.has(r));
  }
  return roles.includes(target);
}

/** Normalize a list of roles into a compact config value (single string, string[], or null if empty). */
export function normalizeRoleValue(roles: unknown): string | string[] | null {
  const parsed = normalizeRoles(roles);
  if (parsed.length === 0) return null;
  return parsed.length === 1 ? parsed[0]! : parsed;
}

/** Return true if a role value includes the town Master / Coordinator role. */
export function isMasterRole(role: unknown): boolean {
  return normalizeRoles(role).some((r) => MASTER_ROLE_ALIASES.has(r));
}

/** Find all harness names assigned to the Master role. */
export function findMasterAgents(roles: unknown): string[] {
  if (!isPlainObject(roles)) return [];
  return Object.entries(roles)
    .filter(([, role]) => isMasterRole(role))
    .map(([agent]) => agent);
}

/** Find the primary harness name assigned to the Master role, or null if unassigned. */
export function findMasterAgent(roles: unknown): string | null {
  return findMasterAgents(roles)[0] ?? null;
}

/**
 * Apply an explicit Master selection: the listed harnesses gain the Master role, and every
 * other harness loses it while keeping its remaining roles. Empty `masters` changes nothing.
 */
export function applyMasterSelection(
  roles: unknown,
  masters: string[],
): Record<string, string | string[]> {
  const selected = new Set(normalizeRoles(masters));
  const source = isPlainObject(roles) ? roles : {};
  if (selected.size === 0) return { ...source } as Record<string, string | string[]>;
  const next: Record<string, string | string[]> = {};
  for (const [agent, value] of Object.entries(source)) {
    if (selected.has(agent.toLowerCase())) {
      next[agent] = normalizeRoleValue(['master', ...normalizeRoles(value)]) ?? 'master';
      continue;
    }
    const preserved = normalizeRoleValue(normalizeRoles(value).filter((r) => !isMasterRole(r)));
    if (preserved) next[agent] = preserved;
  }
  for (const master of selected) {
    if (!(master in next)) next[master] = 'master';
  }
  return next;
}

/** Resolve the repository root from any script inside `scripts/`. */
export function getRootDir(metaUrl: string = import.meta.url): string {
  return path.resolve(path.dirname(fileURLToPath(metaUrl)), '..', '..');
}

/** Expand leading `~` to the current user's home directory and resolve to an absolute path. */
export function resolveUserPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.resolve(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

/** Normalize paths for comparison (case-insensitive on Windows). */
export function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Parse a `.env` file into `{ exists, envPath, values }` without mutating `process.env`. */
export function parseEnvFile(root: string): EnvParseResult {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) {
    return { exists: false, envPath, values: {} };
  }

  const values: Record<string, string> = {};
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    values[key] = val;
  }

  return { exists: true, envPath, values };
}

/** Create or update keys in `.env` while preserving existing comments and other variables. */
export function upsertEnvFile(root: string, updates: Record<string, string>): { envPath: string; created: boolean } {
  const envPath = path.join(root, '.env');
  const pending: Record<string, string> = { ...updates };
  const existed = fs.existsSync(envPath);
  const existingLines = existed ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];

  if (existingLines.length && existingLines[existingLines.length - 1] === '') {
    existingLines.pop();
  }

  const updatedLines = existingLines.map((line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    const key = match?.[1];
    if (key && Object.prototype.hasOwnProperty.call(pending, key)) {
      const val = pending[key]!;
      delete pending[key];
      return `${key}=${val}`;
    }
    return line;
  });

  if (!existed) {
    updatedLines.push('# Auto-generated by scripts/cli/bootstrap.ts');
  }
  for (const [key, val] of Object.entries(pending)) {
    updatedLines.push(`${key}=${val}`);
  }

  atomicWriteText(envPath, `${updatedLines.join('\n')}\n`);
  return { envPath, created: !existed };
}

/** Resolve personal preferences root (`AI_TOWN_USER_DIR` in env/`.env`, else `<root>/.personal`). */
export function getUserPrefsDir(
  root: string = getRootDir(),
  dotEnv: EnvParseResult | null = null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const fromEnv = typeof env?.AI_TOWN_USER_DIR === 'string' ? env.AI_TOWN_USER_DIR.trim() : '';
  if (fromEnv) return resolveUserPath(fromEnv);
  const parsedEnv = dotEnv ?? parseEnvFile(root);
  const fromDotEnv =
    typeof parsedEnv?.values?.AI_TOWN_USER_DIR === 'string'
      ? parsedEnv.values.AI_TOWN_USER_DIR.trim()
      : '';
  if (fromDotEnv) return resolveUserPath(fromDotEnv);
  return path.join(root, '.personal');
}

function normalizeIntegrations(rawIntegrations: unknown) {
  const raw: AnyRecord = isPlainObject(rawIntegrations) ? rawIntegrations : {};
  const rawPrefs: AnyRecord = isPlainObject(raw.preferences) ? raw.preferences : {};
  const rawHerdr: AnyRecord = isPlainObject(raw.herdr) ? raw.herdr : {};
  const rawRtk: AnyRecord = isPlainObject(raw.rtk) ? raw.rtk : {};
  const rawUserDir = typeof rawPrefs.userDir === 'string' ? rawPrefs.userDir.trim() : '';

  return {
    preferences: {
      enabled:
        typeof rawPrefs.enabled === 'boolean'
          ? rawPrefs.enabled
          : DEFAULT_INTEGRATIONS.preferences.enabled,
      userDir: rawUserDir ? resolveUserPath(rawUserDir) : DEFAULT_INTEGRATIONS.preferences.userDir,
    },
    herdr: {
      enabled:
        typeof rawHerdr.enabled === 'boolean'
          ? rawHerdr.enabled
          : DEFAULT_INTEGRATIONS.herdr.enabled,
      fallback:
        typeof rawHerdr.fallback === 'string' && rawHerdr.fallback.trim()
          ? rawHerdr.fallback.trim().toLowerCase()
          : DEFAULT_INTEGRATIONS.herdr.fallback,
    },
    rtk: {
      enabled:
        typeof rawRtk.enabled === 'boolean' ? rawRtk.enabled : DEFAULT_INTEGRATIONS.rtk.enabled,
    },
  };
}

/** Load local config from AI_TOWN_HOME/config.json first, then legacy locations. */
export function loadLocalConfig(root: string, opts: LoadLocalConfigOptions = {}): LocalConfigResult {
  const homeDir = getHomeDir(root);
  const userPrefsDir = opts.userPrefsDir
    ? resolveUserPath(opts.userPrefsDir)
    : (fs.existsSync(path.join(homeDir, 'profile.md')) || fs.existsSync(path.join(homeDir, 'config.json')) ? homeDir : getUserPrefsDir(root, opts.dotEnv, opts.env));
  const homeConfigPath = path.join(homeDir, 'config.json');
  const userConfigPath = path.join(userPrefsDir, 'local.config.json');
  const personalConfigPath = path.join(root, '.personal', 'local.config.json');
  const legacyRepoConfigPath = path.join(root, 'local.config.json');
  const candidates = [homeConfigPath, userConfigPath, personalConfigPath, legacyRepoConfigPath];
  const configPath = candidates.find((candidate) => fs.existsSync(candidate)) ?? (fs.existsSync(homeDir) || process.env.AI_TOWN_HOME ? homeConfigPath : userConfigPath);
  const defaultProjectsRoot = path.dirname(root);

  if (!fs.existsSync(configPath)) {
    return {
      exists: false,
      valid: false,
      configPath,
      userPrefsDir,
      projectsRoot: defaultProjectsRoot,
      extraAllowedPaths: [],
      roles: {},
      personalization: { ...DEFAULT_PERSONALIZATION },
      agents: { ...DEFAULT_AGENTS },
      integrations: normalizeIntegrations(null),
      doctor: normalizeDoctor(null),
      raw: null,
    };
  }

  try {
    const parsed: AnyRecord = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const hasProjectsRoot =
      typeof parsed.projectsRoot === 'string' && parsed.projectsRoot.trim().length > 0;
    const projectsRoot = hasProjectsRoot
      ? resolveUserPath(parsed.projectsRoot)
      : defaultProjectsRoot;
    const extraAllowedPaths = Array.isArray(parsed.extraAllowedPaths)
      ? parsed.extraAllowedPaths
          .filter(
            (entry: unknown): entry is string => typeof entry === 'string' && Boolean(entry.trim()),
          )
          .map((entry: string) => resolveUserPath(entry))
      : [];
    const roles: AnyRecord = isPlainObject(parsed.roles) ? { ...parsed.roles } : {};
    const personalization: AnyRecord = isPlainObject(parsed.personalization)
      ? { ...DEFAULT_PERSONALIZATION, ...parsed.personalization }
      : { ...DEFAULT_PERSONALIZATION };
    const enabledAgents = Array.isArray(parsed.agents?.enabled)
      ? parsed.agents.enabled.filter(
          (entry: unknown): entry is string => typeof entry === 'string' && Boolean(entry.trim()),
        )
      : [];
    const supportedAgents = Array.isArray(parsed.agents?.supported)
      ? parsed.agents.supported.filter(
          (entry: unknown): entry is string => typeof entry === 'string' && Boolean(entry.trim()),
        )
      : [...SUPPORTED_HARNESSES];

    return {
      exists: true,
      valid: hasProjectsRoot,
      configPath,
      userPrefsDir,
      projectsRoot,
      extraAllowedPaths,
      roles,
      personalization,
      agents: { supported: supportedAgents, enabled: enabledAgents },
      integrations: normalizeIntegrations(parsed.integrations),
      doctor: normalizeDoctor(parsed.doctor),
      raw: parsed,
    };
  } catch {
    return {
      exists: true,
      valid: false,
      configPath,
      userPrefsDir,
      projectsRoot: defaultProjectsRoot,
      extraAllowedPaths: [],
      roles: {},
      personalization: { ...DEFAULT_PERSONALIZATION },
      agents: { ...DEFAULT_AGENTS },
      integrations: normalizeIntegrations(null),
      doctor: normalizeDoctor(null),
      raw: null,
    };
  }
}

/** Normalize the `doctor` config key, ensuring `declined` is always a string array. */
export function normalizeDoctor(rawDoctor: unknown): { declined: string[] } {
  if (!isPlainObject(rawDoctor)) return { declined: [] };
  const declined = Array.isArray(rawDoctor.declined)
    ? rawDoctor.declined.filter(
        (entry: unknown): entry is string => typeof entry === 'string' && Boolean(entry.trim()),
      )
    : [];
  return { declined };
}

/** OS user home directory. */
export function getOsHomeDir(): string {
  return os.homedir();
}

/** AI Town state home (AI_TOWN_HOME env, else <root>/.user). */
export function getHomeDir(root: string = getRootDir()): string {
  const fromEnv = typeof process.env?.AI_TOWN_HOME === 'string' ? process.env.AI_TOWN_HOME.trim() : '';
  if (fromEnv) return resolveUserPath(fromEnv);
  return path.join(root, '.user');
}

function homeHasConfig(homeDir: string): boolean {
  return fs.existsSync(path.join(homeDir, 'config.json'));
}

/** Resolve a state path: prefer AI_TOWN_HOME when configured/present, else legacy root path. */
export function resolveStatePath(root: string, homeRelative: string, legacyRelative: string): string {
  const homeDir = getHomeDir(root);
  const envSet = typeof process.env?.AI_TOWN_HOME === 'string' && process.env.AI_TOWN_HOME.trim().length > 0;
  const homePath = path.join(homeDir, homeRelative);
  const legacyPath = path.join(root, legacyRelative);
  if (envSet || homeHasConfig(homeDir)) return homePath;
  if (fs.existsSync(homeDir)) return fs.existsSync(homePath) ? homePath : (fs.existsSync(legacyPath) ? legacyPath : homePath);
  return legacyPath;
}

/** Resolve where to write state: always the AI_TOWN_HOME target. */
export function resolveStateWritePath(root: string, homeRelative: string): string {
  return path.join(getHomeDir(root), homeRelative);
}

/** True when AI_TOWN_HOME is configured or <root>/.user exists. */
export function hasStateHome(root: string = getRootDir()): boolean {
  const envSet = typeof process.env?.AI_TOWN_HOME === 'string' && process.env.AI_TOWN_HOME.trim().length > 0;
  return envSet || fs.existsSync(getHomeDir(root));
}

/** Resolve a state read path: home target when active with legacy read fallback, else legacy path. */
export function resolveStateReadPath(root: string, homeRelative: string, legacyRelative: string): string {
  if (!hasStateHome(root)) return path.join(root, legacyRelative);
  const homePath = path.join(getHomeDir(root), homeRelative);
  if (fs.existsSync(homePath)) return homePath;
  const legacyPath = path.join(root, legacyRelative);
  return fs.existsSync(legacyPath) ? legacyPath : homePath;
}

/** Resolve a state write path: home target when active, else legacy path. */
export function resolveStateWriteTarget(root: string, homeRelative: string, legacyRelative: string): string {
  return hasStateHome(root) ? resolveStateWritePath(root, homeRelative) : path.join(root, legacyRelative);
}


const RENAME_WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

function renameWithRetry(tmp: string, filePath: string): void {
  const maxAttempts = process.platform === 'win32' ? 6 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err: any) {
      const code = err?.code;
      const retryable = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (!retryable || attempt === maxAttempts - 1) throw err;
      Atomics.wait(RENAME_WAIT_BUF, 0, 0, 10 * (attempt + 1));
    }
  }
}

/** Atomic text write: write temp sibling then rename. Preserves existing mode unless explicit. */
export function atomicWriteText(filePath: string, content: string, mode?: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let effective = mode;
  if (effective === undefined) {
    try {
      effective = fs.statSync(filePath).mode & 0o777;
    } catch {
      // New file: keep default umask behavior.
    }
  }
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}-${Math.random().toString(16).slice(2)}`;
  try {
    fs.writeFileSync(
      tmp,
      content,
      effective === undefined ? { encoding: 'utf8' } : { encoding: 'utf8', mode: effective },
    );
    renameWithRetry(tmp, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    throw err;
  }
}

/** Atomic JSON write with trailing newline. */
export function atomicWriteJson(filePath: string, data: unknown, mode?: number): void {
  atomicWriteText(filePath, `${JSON.stringify(data, null, 2)}\n`, mode);
}

/** Strip // and block comments from JSONC-like text before parsing. */
export function stripJsonComments(raw: string): string {
  return raw.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Read a JSON/JSONC file safely. Returns { ok, data } or { ok:false, error }. */
export function readJsonSafe(filePath: string): { ok: true; data: any } | { ok: false; error: string } {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return { ok: true, data: JSON.parse(stripJsonComments(raw)) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
