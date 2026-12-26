#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  atomicWriteJson,
  atomicWriteText,
  findMasterAgents,
  getHomeDir,
  getOsHomeDir,
  getRootDir,
  isMasterRole,
  loadLocalConfig,
  normalizePathForCompare,
  normalizeRoles,
  normalizeRoleValue,
  parseEnvFile,
  parseRoles,
  REQUIRED_DIRS,
  resolveStatePath,
  stripJsonComments,
} from '../lib/common.js';
import { createContextProvider } from '../adapters/context-provider.js';
import { buildClaudeHooks, mergeClaudeSettings } from '../lib/harness-hooks.js';

export const MARKER_START = '<!-- ai-town:start -->';
export const MARKER_END = '<!-- ai-town:end -->';

const escapeJsonValue = (val: any) => JSON.stringify(val).slice(1, -1);

const renderTemplate = (raw: any, vars: any, { jsonEscape = false }: { jsonEscape?: boolean } = {}) =>
  raw
    .replace(/\{\{EXE_EXT\}\}/g, vars.EXE_EXT)
    .replace(/\{\{(AI_TOWN_ROOT|AI_TOWN_HOME|HOME|PROJECTS_ROOT|CLINE_ROLE|AGY_ROLE|PI_ROLE)\}\}([^\s"'`]*(?<!\\))/g, (_: any, key: any, suffix: any) => {
      const normalizedSuffix = suffix.replace(/[\\/]/g, path.sep);
      const rendered = `${vars[key]}${normalizedSuffix}`;
      return jsonEscape ? escapeJsonValue(rendered) : rendered;
    });

const readJsonTemplate = (filePath: any, vars: any) => {
  const rendered = renderTemplate(fs.readFileSync(filePath, 'utf8'), vars, { jsonEscape: true });
  return JSON.parse(stripJsonComments(rendered));
};

function readPermissionsTemplate(filePath: any, vars: any): Record<string, any> {
  try {
    const rendered = renderTemplate(fs.readFileSync(filePath, 'utf8'), vars, { jsonEscape: true });
    return JSON.parse(stripJsonComments(rendered));
  } catch {
    return {};
  }
}

function mergePermissions(base: Record<string, any>, override: Record<string, any>): Record<string, any> {
  const merged: Record<string, any> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(merged[key])) {
      merged[key] = mergePermissions(merged[key], value);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

function applyPermissionsToConfig(cfg: any, permissions: Record<string, any>) {
  if (!permissions) return;
  if (!cfg.permission) cfg.permission = {};
  for (const [key, value] of Object.entries(permissions)) {
    if (key === 'description') continue;
    if (isPlainObject(value) && isPlainObject(cfg.permission[key])) {
      cfg.permission[key] = { ...cfg.permission[key], ...value };
    } else if (key !== 'edit' && key !== 'bash' && key !== 'external_directory' && key !== 'read') {
      cfg.permission[key] = value;
    }
  }
}

function readBootChecklist(root: string): string {
  const templatePath = path.join(root, 'configs', 'templates', 'boot-checklist.md');
  if (!fs.existsSync(templatePath)) {
    return '';
  }
  return fs.readFileSync(templatePath, 'utf8').trimEnd();
}

function readToolingWorkflow(root: string): string {
  const templatePath = path.join(root, 'configs', 'templates', 'tooling-workflow.md');
  if (!fs.existsSync(templatePath)) {
    return '';
  }
  return fs.readFileSync(templatePath, 'utf8').trimEnd();
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

/** Wrap a managed section in idempotent ai-town markers. */
export function buildMarkerBlock(body: any) {
  return `${MARKER_START}\n${String(body ?? '').trimEnd()}\n${MARKER_END}`;
}

/** Extract the marker-bounded ai-town block from an existing file, or null if absent. */
export function extractMarkerBlock(content: any) {
  if (typeof content !== 'string') return null;
  const startIdx = content.indexOf(MARKER_START);
  if (startIdx < 0) return null;
  const endIdx = content.indexOf(MARKER_END, startIdx + MARKER_START.length);
  if (endIdx < 0) return null;
  return content.slice(startIdx, endIdx + MARKER_END.length);
}

/** Merge a marker-bounded block into existing file content without clobbering user text. */
export function mergeMarkerContent(existing: any, body: any) {
  const block = buildMarkerBlock(body);
  if (existing === null || existing === undefined) {
    return `${block}\n`;
  }
  const startIdx = existing.indexOf(MARKER_START);
  const endIdx =
    startIdx >= 0 ? existing.indexOf(MARKER_END, startIdx + MARKER_START.length) : -1;
  if (startIdx >= 0 && endIdx >= 0) {
    return `${existing.slice(0, startIdx)}${block}${existing.slice(endIdx + MARKER_END.length)}`;
  }
  if (!existing.trim()) {
    return `${block}\n`;
  }
  const sep = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  return `${existing}${sep}${block}\n`;
}

/** Remove the marker-bounded ai-town block from an existing global file while keeping user text intact. */
export function stripMarkerBlock(existing: any): string | null {
  if (typeof existing !== 'string') return null;
  const startIdx = existing.indexOf(MARKER_START);
  if (startIdx < 0) return null;
  const endIdx = existing.indexOf(MARKER_END, startIdx + MARKER_START.length);
  if (endIdx < 0) return null;
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const before = existing.slice(0, startIdx).replace(/[\r\n]+$/, '');
  const after = existing.slice(endIdx + MARKER_END.length).replace(/^[\r\n]+/, '');
  if (!before && !after) return '';
  if (!before) return `${after}${eol}`;
  if (!after) return `${before}${eol}`;
  return `${before}${eol}${eol}${after}${eol}`;
}

function ensureBackupOnce(targetPath: any) {
  const backupPath = `${targetPath}.ai-town.bak`;
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(targetPath, backupPath);
  }
}

export function normalizeMcpServersForPlatform(
  mcpServers: Record<string, any>,
  platform: NodeJS.Platform = process.platform,
): Record<string, any> {
  if (platform === 'win32') return mcpServers;
  const normalized: Record<string, any> = {};
  for (const [name, def] of Object.entries(mcpServers || {})) {
    if (
      def &&
      typeof def === 'object' &&
      !def.url &&
      typeof def.command === 'string' &&
      def.command.toLowerCase() === 'cmd.exe' &&
      Array.isArray(def.args) &&
      def.args.length >= 2 &&
      String(def.args[0]).toLowerCase() === '/c'
    ) {
      const [, nextCmd, ...restArgs] = def.args;
      normalized[name] = {
        ...def,
        command: String(nextCmd).replace(/\\/g, '/'),
        args: restArgs,
      };
    } else {
      normalized[name] = def;
    }
  }
  return normalized;
}

const toMcpMap = (mcpServers: any, envKey: any) => {
  const result: Record<string, any> = {};
  for (const [name, def] of Object.entries(mcpServers) as Array<[string, any]>) {
    result[name] = def.url
      ? { type: 'remote', url: def.url }
      : {
          type: 'local',
          command: [def.command, ...(def.args ?? [])],
          ...(def.env ? { [envKey]: def.env } : {}),
        };
  }
  return result;
};

const renderHermesMcpServers = (mcpServers: Record<string, any>) => {
  const lines = ['mcp_servers:'];
  for (const [name, def] of Object.entries(mcpServers) as Array<[string, any]>) {
    lines.push(`  ${name}:`);
    if (def.url) {
      lines.push(`    url: ${JSON.stringify(def.url)}`);
    } else {
      lines.push(`    command: ${JSON.stringify(def.command)}`);
      if (Array.isArray(def.args) && def.args.length > 0) {
        lines.push(`    args: ${JSON.stringify(def.args)}`);
      }
      if (def.env && Object.keys(def.env).length > 0) {
        lines.push('    env:');
        for (const [k, v] of Object.entries(def.env)) {
          lines.push(`      ${k}: ${JSON.stringify(v)}`);
        }
      }
    }
  }
  return `${lines.join('\n')}\n`;
};

const addOpenCodeExtraPaths = (cfg: any, paths: any) => {
  if (!paths.length || !cfg.permission) return;
  cfg.permission.edit ??= {};
  cfg.permission.external_directory ??= {};
  for (const p of paths) {
    const resource = path.join(p, '**');
    cfg.permission.edit[resource] = 'allow';
    cfg.permission.external_directory[resource] = 'allow';
  }
};

/** Keep wildcard "*" rule last in Kilo permission maps (Kilo evaluates first-match). */
const setKiloPermissionRule = (map: Record<string, any>, pattern: string, action: string) => {
  const wildcard = map['*'];
  if (wildcard !== undefined) delete map['*'];
  map[pattern] = action;
  if (wildcard !== undefined && pattern !== '*') map['*'] = wildcard;
};

const addKiloExtraPaths = (cfg: any, paths: any) => {
  if (!paths.length || !cfg.permission) return;
  cfg.permission.external_directory ??= {};
  cfg.permission.bash ??= {};
  for (const p of paths) {
    setKiloPermissionRule(cfg.permission.external_directory, path.join(p, '**'), 'allow');
    for (const cmd of ['Test-Path', 'Get-Content', 'Get-ChildItem', 'ls', 'cat', 'test -e', 'rg *']) {
      setKiloPermissionRule(cfg.permission.bash, `${cmd} ${p}*`, 'allow');
    }
  }
};

export const applyOpenCodeRole = (cfg: any, role: any, rootDir: any, projectsDir: any) => {
  const roles = parseRoles(role);
  if (roles.length === 0 || !cfg.permission) return;
  cfg.permission.edit ??= {};
  cfg.permission.bash ??= {};
  const hasMaster = roles.some((r) => isMasterRole(r));
  const hasOps = roles.includes('ops');
  const hasWriter = hasMaster || roles.includes('builder') || roles.includes('co-lead');
  const hasScout = roles.includes('scout') || roles.includes('reviewer');

  if (hasMaster || hasOps) {
    delete cfg.permission.edit[path.join(rootDir, 'memory', '**')];
  }
  if (hasMaster) {
    cfg.permission.edit[path.join(rootDir, '**')] = 'allow';
    cfg.permission.bash['*'] = 'allow';
  } else if (hasOps) {
    cfg.permission.edit[path.join(rootDir, 'memory', '**')] = 'allow';
    cfg.permission.edit[path.join(rootDir, 'skills', '**')] = 'allow';
  }
  if (hasScout) {
    const projResource = path.join(projectsDir, '**');
    if (!hasWriter) {
      cfg.permission.edit[projResource] = 'deny';
    }
    cfg.permission.edit[path.join(projectsDir, '**', 'graphify-out', '**')] = 'allow';
  }
};

export const applyKiloRole = (cfg: any, role: any, rootDir: any, projectsDir: any) => {
  const roles = parseRoles(role);
  if (roles.length === 0 || !cfg.permission) return;
  if (roles.some((r) => isMasterRole(r))) {
    cfg.permission.edit ??= {};
    setKiloPermissionRule(cfg.permission.edit, path.join(rootDir, '**'), 'allow');
    setKiloPermissionRule(cfg.permission.edit, path.join(projectsDir, '**'), 'allow');
    cfg.permission.bash = { '*': 'allow' };
  }
  if (roles.includes('ops')) {
    cfg.permission.edit ??= {};
    setKiloPermissionRule(cfg.permission.edit, path.join(rootDir, 'memory', '**'), 'allow');
    setKiloPermissionRule(cfg.permission.edit, path.join(rootDir, 'skills', '**'), 'allow');
  }
  if (roles.includes('builder') || roles.includes('co-lead')) {
    cfg.permission.edit ??= {};
    setKiloPermissionRule(cfg.permission.edit, path.join(projectsDir, '**'), 'allow');
    cfg.permission.bash ??= {};
    for (const cmd of ['pnpm *', 'node *', 'git *', 'bun *']) {
      setKiloPermissionRule(cfg.permission.bash, cmd, 'allow');
    }
  }
  if (roles.includes('scout') || roles.includes('reviewer')) {
    cfg.permission.edit ??= {};
    setKiloPermissionRule(cfg.permission.edit, path.join(projectsDir, '**', 'graphify-out', '**'), 'allow');
  }
};

export function getRtkConfigTarget(home: string) {
  if (process.platform === 'win32') {
    return path.join(home, 'AppData', 'Roaming', 'rtk', 'config.toml');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'rtk', 'config.toml');
  }
  return path.join(home, '.config', 'rtk', 'config.toml');
}

function resolveTemplateCommand(
  roles: Record<string, any>,
  enabledAgents: string[],
  targetRoles: string[],
  preferredOrder: string[],
  cmdMap: Record<string, string>,
  fallbackCmd: string,
) {
  const active = new Set(enabledAgents.length ? enabledAgents : Object.keys(roles));
  const want = new Set(targetRoles);
  for (const harness of preferredOrder) {
    const harnessRoles = parseRoles(roles[harness]);
    if (active.has(harness) && harnessRoles.some((r) => want.has(r)) && cmdMap[harness]) {
      return cmdMap[harness];
    }
  }
  for (const harness of preferredOrder) {
    const harnessRoles = parseRoles(roles[harness]);
    if (active.has(harness) && !isMasterRole(harnessRoles) && cmdMap[harness]) {
      return cmdMap[harness];
    }
  }
  return fallbackCmd;
}

export function getHerdrTemplatesDir(home: string) {
  if (process.platform === 'win32') {
    return path.join(home, 'AppData', 'Roaming', 'herdr-core', 'templates');
  }
  return path.join(home, '.config', 'herdr-core', 'templates');
}

interface SyncTarget {
  target: string;
  content: string;
  guardDir?: string;
  guardFile?: string;
  label?: string;
  markerBounded?: boolean;
  backupOnce?: boolean;
  ensureDir?: boolean;
  executable?: boolean;
}

/** Ensure Hermes discovers ai-town skills. Returns whether a check-only sync found drift. */
export function ensureHermesSkillsJunction(homeDir: string, rootDir: string, checkOnly = false): boolean {
  const hermesDir = path.join(homeDir, '.hermes');
  if (!fs.existsSync(hermesDir)) return false;

  const linkPath = path.join(hermesDir, 'skills');
  const targetPath = path.resolve(rootDir, 'skills');
  const targetForCompare = (() => {
    try {
      return fs.realpathSync(targetPath);
    } catch {
      return targetPath;
    }
  })();
  const pointsToTarget = () => {
    try {
      return normalizePathForCompare(fs.realpathSync(linkPath)) === normalizePathForCompare(targetForCompare);
    } catch {
      return false;
    }
  };

  if (pointsToTarget()) return false;
  if (checkOnly) return true;

  let stat: fs.Stats | null = null;
  try {
    stat = fs.lstatSync(linkPath);
  } catch {
    stat = null;
  }

  if (stat?.isSymbolicLink()) {
    // On Windows, junctions report as symbolic links. Use unlinkSync (works for both junctions and symlinks).
    // rmdirSync throws EPERM on junctions. Fall back to rmSync with force for any edge cases.
    try {
      fs.unlinkSync(linkPath);
    } catch {
      fs.rmSync(linkPath, { recursive: true, force: true });
    }
  } else if (stat?.isDirectory()) {
    if (fs.readdirSync(linkPath).length > 0) {
      throw new Error(`Cannot replace non-empty directory at ${linkPath} with junction; move or remove it manually.`);
    }
    fs.rmdirSync(linkPath);
  } else if (stat) {
    fs.unlinkSync(linkPath);
  }

  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.mkdirSync(targetPath, { recursive: true });
  fs.symlinkSync(targetPath, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  return false;
}

/** WP-3.4: render one role card body  */
function readRoleCardBody(root: string, templateName: string): string {
  const name = path.basename(templateName, '.md');
  const role = name === 'graph-refresh' ? 'scout' : name;
  let raw = '';
  try { raw = fs.readFileSync(path.join(root, 'town', 'roles', `${role}.md`), 'utf8'); } catch { return ''; }
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

export function buildHerdrTemplateTargets(root: string, home: string, localCfg: any, vars: any): SyncTarget[] {
  if (localCfg.integrations?.herdr?.enabled === false) return [];
  const srcDir = path.join(root, 'configs', 'herdr-core', 'templates');
  if (!fs.existsSync(srcDir)) return [];

  const roles = localCfg.roles || {};
  const enabled = Array.isArray(localCfg.agents?.enabled) ? localCfg.agents.enabled : [];
  const readOnlyCmds: Record<string, string> = {
    pi: 'pi --tools read,bash,grep,find,ls',
    kilo: 'kilo --auto',
    opencode: 'opencode --auto',
    claude: 'claude --exclude-dynamic-system-prompt-sections',
  };
  const writeCmds: Record<string, string> = {
    opencode: 'opencode --auto',
    claude: 'claude',
    kilo: 'kilo --auto',
    kiro: 'kiro-cli chat',
    pi: 'pi',
  };
  const opsCmds: Record<string, string> = {
    hermes: 'hermes chat --accept-hooks --yolo',
    opencode: 'opencode --auto',
    claude: 'claude',
    pi: 'pi',
  };

  const templateVars: Record<string, string> = {
    SCOUT_CMD: resolveTemplateCommand(roles, enabled, ['scout', 'reviewer'], ['pi', 'kilo', 'opencode', 'claude'], readOnlyCmds, 'pi --tools read,bash,grep,find,ls'),
    REVIEWER_CMD: resolveTemplateCommand(roles, enabled, ['scout', 'reviewer'], ['pi', 'kilo', 'opencode', 'claude'], readOnlyCmds, 'pi --tools read,bash,grep,find,ls'),
    BUILDER_CMD: resolveTemplateCommand(roles, enabled, ['builder', 'co-lead'], ['opencode', 'claude', 'kilo', 'kiro', 'pi'], writeCmds, 'opencode --auto'),
    OPS_CMD: resolveTemplateCommand(roles, enabled, ['ops'], ['hermes', 'opencode', 'claude', 'pi'], opsCmds, 'hermes chat --accept-hooks --yolo'),
    GRAPH_REFRESH_CMD: resolveTemplateCommand(roles, enabled, ['scout', 'reviewer'], ['pi', 'kilo', 'opencode', 'claude'], { pi: 'pi', kilo: 'kilo --auto', opencode: 'opencode --auto', claude: 'claude' }, 'pi'),
    TOOLING_WORKFLOW: readToolingWorkflow(root),
    BOOT_CHECKLIST: readBootChecklist(root),
  };

  const outDir = getHerdrTemplatesDir(home);
  return fs
    .readdirSync(srcDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => {
      let rendered = renderTemplate(fs.readFileSync(path.join(srcDir, entry.name), 'utf8'), vars);
      for (const [k, v] of Object.entries(templateVars)) {
        rendered = rendered.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v);
      }
      rendered = rendered.replace('{{ROLE_CARD}}', readRoleCardBody(root, entry.name));
      return {
        target: path.join(outDir, entry.name),
        content: rendered,
        label: 'Herdr Template',
        backupOnce: true,
      };
    });
}

/** Render and sync harness configs, personal context, and marker-bounded CLAUDE.md. */
/** WP-3.6: build the generated capability registry  */
export function buildAgentsRegistry(root: string, localCfg: any): string {
  const basePath = path.join(root, 'town', 'agents.base.json');
  const registryPath = path.join(root, 'town', 'agents.json');
  let base: Record<string, any> = {};
  let existing: any = null;
  try { base = JSON.parse(fs.readFileSync(basePath, 'utf8')); } catch {}
  try { existing = JSON.parse(fs.readFileSync(registryPath, 'utf8')); } catch {}
  const roles = isPlainObject(localCfg?.roles) ? localCfg.roles : {};
  const agents: Record<string, any> = {};
  for (const [name, cfg] of Object.entries(base)) {
    const prev = existing?.agents?.[name];
    const passRate = { build: null, recon: null, review: null, ...(isPlainObject(prev?.pass_rate) ? prev.pass_rate : {}) };
    agents[name] = {
      roles: normalizeRoles(roles[name]),
      tier: cfg.tier,
      strengths: cfg.strengths,
      tools: cfg.tools,
      hooks: cfg.hooks,
      pass_rate: passRate,
    };
  }
  return `${JSON.stringify({ generated: existing?.generated ?? new Date().toISOString(), agents }, null, 2)}\n`;
}

export function syncConfigs(opts: any = {}) {
  const repoRoot = opts.root ? path.resolve(opts.root) : getRootDir();
  const dotEnv = parseEnvFile(repoRoot);
  const root = opts.root
    ? repoRoot
    : dotEnv.values.AI_TOWN_ROOT
      ? path.resolve(dotEnv.values.AI_TOWN_ROOT)
      : repoRoot;
  const home = opts.homeDir ? path.resolve(opts.homeDir) : getOsHomeDir();
  const checkOnly = opts.checkOnly ?? false;
  const log = opts.log ?? console.log;
  const error = opts.error ?? console.error;

  const localCfg = loadLocalConfig(root, { userPrefsDir: opts.userPrefsDir, dotEnv });
  const { projectsRoot, extraAllowedPaths, roles } = localCfg;

  const vars = {
    AI_TOWN_ROOT: root,
    AI_TOWN_HOME: getHomeDir(root),
    HOME: home,
    PROJECTS_ROOT: projectsRoot,
    EXE_EXT: process.platform === 'win32' ? '.exe' : '',
    CLINE_ROLE: parseRoles(roles.cline).join(','),
    AGY_ROLE: parseRoles(roles.agy).join(','),
    PI_ROLE: parseRoles(roles.pi).join(','),
  };

  let drifted = false;
  const synced = [];
  const driftedTargets = [];
  const skipped = [];

  for (const relDir of REQUIRED_DIRS) {
    const dirPath = path.join(root, relDir);
    if (!fs.existsSync(dirPath)) {
      if (checkOnly) {
        error(`MISSING DIR: ${dirPath}`);
        drifted = true;
        driftedTargets.push(dirPath);
      } else {
        fs.mkdirSync(dirPath, { recursive: true });
        log(`CREATED DIR: ${dirPath}`);
      }
    }
  }

  // Project personal context into .personal/context/personal-context.md before wiring OpenCode.
  const contextProvider = createContextProvider({
    root,
    config: localCfg,
    userPrefsDir: opts.userPrefsDir,
  });
  const personalContextPath = path.join(root, '.personal', 'context', 'personal-context.md');
  const personalContextMd = contextProvider.formatPersonalContextMarkdown();
  const currentPersonalContext = fs.existsSync(personalContextPath)
    ? fs.readFileSync(personalContextPath, 'utf8')
    : null;
  if (currentPersonalContext !== personalContextMd) {
    if (checkOnly) {
      error(`DRIFT: ${personalContextPath}`);
      drifted = true;
      driftedTargets.push(personalContextPath);
    } else {
      atomicWriteText(personalContextPath, personalContextMd);
      log(`SYNCED: ${personalContextPath}`);
      synced.push(personalContextPath);
    }
  }

  const rawCanonicalMcp = readJsonTemplate(path.join(root, 'mcp', 'mcp.json'), vars);
  // One-release legacy fallback: un-migrated repos keep the canonical legacy DB path.
  if (rawCanonicalMcp?.mcpServers?.['agent-memory']?.env) {
    rawCanonicalMcp.mcpServers['agent-memory'].env.MEMORY_DB_PATH = resolveStatePath(
      root,
      'memory/db',
      'memory/agent-memory-db',
    );
  }
  const canonicalMcp = {
    ...rawCanonicalMcp,
    mcpServers: normalizeMcpServersForPlatform(rawCanonicalMcp.mcpServers ?? {}),
  };

  // Load base permissions + harness-specific overrides
  const basePermissions = readPermissionsTemplate(path.join(root, 'configs', 'permissions', 'base.json'), vars);
  const openCodePermissions = readPermissionsTemplate(path.join(root, 'configs', 'permissions', 'opencode.json'), vars);
  const kiloPermissions = readPermissionsTemplate(path.join(root, 'configs', 'permissions', 'kilo.json'), vars);
  const piPermissions = readPermissionsTemplate(path.join(root, 'configs', 'permissions', 'pi.json'), vars);
  const hermesPermissions = readPermissionsTemplate(path.join(root, 'configs', 'permissions', 'hermes.json'), vars);
  const claudePermissions = readPermissionsTemplate(path.join(root, 'configs', 'permissions', 'claude-code.json'), vars);

  const openCodeCfg = readJsonTemplate(path.join(root, 'configs', 'opencode', 'opencode.json'), vars);
  const kiloCfg = readJsonTemplate(path.join(root, 'configs', 'kilo', 'kilo.jsonc'), vars);
  const piCfg = readJsonTemplate(path.join(root, 'configs', 'pi', 'settings.json'), vars);

  // Global configs stay free of ai-town instructions, skills, and permissions (global MCPs remain).
  const rootNorm = normalizePathForCompare(path.resolve(root));
  const isTownOwnedPath = (entry: unknown) => {
    if (typeof entry !== 'string') return false;
    const norm = normalizePathForCompare(entry);
    return norm === rootNorm || norm.startsWith(`${rootNorm}/`) || norm.startsWith(`${rootNorm}\\`);
  };
  const globalOpenCodeCfg: Record<string, any> = {
    ...(openCodeCfg.$schema ? { $schema: openCodeCfg.$schema } : {}),
    ...(Array.isArray(openCodeCfg.instructions)
      ? (() => {
          const kept = openCodeCfg.instructions.filter((p: unknown) => !isTownOwnedPath(p));
          return kept.length ? { instructions: kept } : {};
        })()
      : {}),
    ...(openCodeCfg.snapshot !== undefined ? { snapshot: openCodeCfg.snapshot } : {}),
    ...(openCodeCfg.compaction ? { compaction: openCodeCfg.compaction } : {}),
    ...(Array.isArray(openCodeCfg.plugins) ? { plugins: openCodeCfg.plugins } : {}),
  };
  const globalKiloCfg: Record<string, any> = {
    ...(kiloCfg.$schema ? { $schema: kiloCfg.$schema } : {}),
    ...(Array.isArray(kiloCfg.plugin) ? { plugin: kiloCfg.plugin } : {}),
    ...(kiloCfg.snapshot !== undefined ? { snapshot: kiloCfg.snapshot } : {}),
    ...(kiloCfg.compaction ? { compaction: kiloCfg.compaction } : {}),
  };
  const globalPiCfg: Record<string, any> = {
    ...(piCfg.lastChangelogVersion ? { lastChangelogVersion: piCfg.lastChangelogVersion } : {}),
    ...(piCfg.defaultProvider ? { defaultProvider: piCfg.defaultProvider } : {}),
    ...(piCfg.defaultModel ? { defaultModel: piCfg.defaultModel } : {}),
    mcp: { config: path.join(home, '.pi', 'agent', 'mcp.json') },
  };

  // Merge town permissions into repo-local harness configs only
  applyPermissionsToConfig(openCodeCfg, mergePermissions(basePermissions, openCodePermissions));
  applyPermissionsToConfig(kiloCfg, mergePermissions(basePermissions, kiloPermissions));
  applyPermissionsToConfig(piCfg, mergePermissions(basePermissions, piPermissions));

  const herdrSettingsPath = path.join(root, 'configs', 'herdr', 'settings.json');
  const herdrKeysPath = path.join(root, 'configs', 'herdr', 'keys.json');
  const hermesCfgPath = path.join(root, 'configs', 'hermes', 'config.yaml');
  const claudeMdPath = path.join(root, 'configs', 'claude-code', 'CLAUDE.md');
  const kiroMdPath = path.join(root, 'configs', 'kiro', 'KIRO.md');
  const rtkCfgPath = path.join(root, 'configs', 'rtk', 'config.toml');
  const rtkEnabled = localCfg.integrations?.rtk?.enabled !== false;
  const rtkCfgRendered =
    rtkEnabled && fs.existsSync(rtkCfgPath)
      ? renderTemplate(fs.readFileSync(rtkCfgPath, 'utf8'), vars)
      : null;

  const openCodeTargetPath = path.join(home, '.config', 'opencode', 'opencode.json');
  const openCodeShadowPath = path.join(home, '.config', 'opencode', 'opencode.jsonc');
  if (fs.existsSync(openCodeShadowPath)) {
    try {
      const shadowCfg = JSON.parse(stripJsonComments(fs.readFileSync(openCodeShadowPath, 'utf8')));
      if (isPlainObject(shadowCfg?.provider) && !openCodeCfg.provider) {
        openCodeCfg.provider = shadowCfg.provider;
      }
    } catch {
      // Ignore malformed shadow config; still back it up and retire it below.
    }
    if (checkOnly) {
      error(`DRIFT: ${openCodeShadowPath} (shadows opencode.json)`);
      drifted = true;
      driftedTargets.push(openCodeShadowPath);
    } else {
      ensureBackupOnce(openCodeShadowPath);
      fs.rmSync(openCodeShadowPath);
      log(`RETIRED SHADOW: ${openCodeShadowPath}`);
    }
  } else if (!openCodeCfg.provider && fs.existsSync(openCodeTargetPath)) {
    try {
      const existingOpenCode = JSON.parse(stripJsonComments(fs.readFileSync(openCodeTargetPath, 'utf8')));
      if (isPlainObject(existingOpenCode?.provider)) {
        openCodeCfg.provider = existingOpenCode.provider;
      }
    } catch {
      // Ignore malformed existing config.
    }
  }
  if (isPlainObject(openCodeCfg.provider)) {
    globalOpenCodeCfg.provider = openCodeCfg.provider;
  }

  const globalMcpMap = toMcpMap(canonicalMcp.mcpServers, 'environment');
  globalOpenCodeCfg.mcp = globalMcpMap;
  openCodeCfg.mcp = globalMcpMap;
  if (fs.existsSync(personalContextPath) && Array.isArray(openCodeCfg.instructions)) {
    if (!openCodeCfg.instructions.includes(personalContextPath)) {
      openCodeCfg.instructions.push(personalContextPath);
    }
  }
  addOpenCodeExtraPaths(openCodeCfg, extraAllowedPaths);
  applyOpenCodeRole(openCodeCfg, roles.opencode, root, projectsRoot);

  globalKiloCfg.mcp = globalMcpMap;
  kiloCfg.mcp = globalMcpMap;
  if (fs.existsSync(personalContextPath) && Array.isArray(kiloCfg.instructions)) {
    if (!kiloCfg.instructions.includes(personalContextPath)) {
      kiloCfg.instructions.push(personalContextPath);
    }
  }
  addKiloExtraPaths(kiloCfg, extraAllowedPaths);
  applyKiloRole(kiloCfg, roles.kilo, root, projectsRoot);

  const normalizedPiRole = normalizeRoleValue(roles.pi);
  if (normalizedPiRole) {
    piCfg.role = normalizedPiRole;
  }
  const masterAgents = findMasterAgents(roles);
  if (masterAgents.length > 0) {
    piCfg.master = masterAgents[0];
    if (masterAgents.length > 1) {
      piCfg.masters = masterAgents;
    }
  }
  // Apply merged permissions to pi and hermes configs
  applyPermissionsToConfig(piCfg, mergePermissions(basePermissions, piPermissions));

  const hermesRole = parseRoles(roles.hermes).join(',');
  let hermesBaseRendered = renderTemplate(fs.readFileSync(hermesCfgPath, 'utf8'), vars).trimEnd();
  if (hermesRole) {
    hermesBaseRendered = hermesBaseRendered.replace(/--format hermes/g, `--format hermes --role "${hermesRole}"`);
  }
  const hermesCfgRendered = `${hermesBaseRendered}\n${renderHermesMcpServers(canonicalMcp.mcpServers)}`;

  // Apply merged permissions to hermes config (for reference, Hermes uses guard.ts hooks)
  applyPermissionsToConfig({ permission: {} }, mergePermissions(basePermissions, hermesPermissions));
  const templateVars = {
    TOOLING_WORKFLOW: readToolingWorkflow(root),
    BOOT_CHECKLIST: readBootChecklist(root),
  };
  let claudeMdRendered = renderTemplate(fs.readFileSync(claudeMdPath, 'utf8'), vars);
  for (const [k, v] of Object.entries(templateVars)) {
    claudeMdRendered = claudeMdRendered.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v);
  }
  let kiroMdRendered = fs.existsSync(kiroMdPath)
    ? renderTemplate(fs.readFileSync(kiroMdPath, 'utf8'), vars)
    : null;
  if (kiroMdRendered) {
    for (const [k, v] of Object.entries(templateVars)) {
      kiroMdRendered = kiroMdRendered.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v);
    }
  }
  const agyMdPath = path.join(root, 'configs', 'antigravity', 'GEMINI.md');
  let agyMdRendered = fs.existsSync(agyMdPath)
    ? renderTemplate(fs.readFileSync(agyMdPath, 'utf8'), vars)
    : null;
  if (agyMdRendered) {
    for (const [k, v] of Object.entries(templateVars)) {
      agyMdRendered = agyMdRendered.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v);
    }
  }
  const guardrailsSrc = path.join(root, 'plugins', 'ai-town-guardrails.ts');
  const configuredUserPrefsDir =
    localCfg.integrations?.preferences?.userDir || localCfg.userPrefsDir;
  const guardrailsSource = fs.existsSync(guardrailsSrc)
    ? fs
        .readFileSync(guardrailsSrc, 'utf8')
        .replace(/\{\{AI_TOWN_ROOT\}\}/g, escapeJsonValue(root))
        .replace(/\{\{AI_TOWN_USER_DIR\}\}/g, escapeJsonValue(configuredUserPrefsDir))
        .replace(/\{\{OPENCODE_ROLE\}\}/g, escapeJsonValue(parseRoles(roles.opencode).join(',')))
    : null;
  const guardrailsRendered =
    guardrailsSource === null
      ? null
      : new Bun.Transpiler({ loader: 'ts', target: 'node' }).transformSync(guardrailsSource);

  const kiloGuardrailsSrc = path.join(root, 'plugins', 'ai-town-kilo-guardrails.ts');
  const kiloGuardrailsSource = fs.existsSync(kiloGuardrailsSrc)
    ? fs
        .readFileSync(kiloGuardrailsSrc, 'utf8')
        .replace(/\{\{AI_TOWN_ROOT\}\}/g, escapeJsonValue(root))
        .replace(/\{\{AI_TOWN_USER_DIR\}\}/g, escapeJsonValue(configuredUserPrefsDir))
        .replace(/\{\{KILO_ROLE\}\}/g, escapeJsonValue(parseRoles(roles.kilo).join(',')))
    : null;
  const kiloGuardrailsRendered =
    kiloGuardrailsSource === null
      ? null
      : new Bun.Transpiler({ loader: 'ts', target: 'node' }).transformSync(kiloGuardrailsSource);

  const clineRulesSrc = path.join(root, 'configs', 'cline', 'CLINE.md');
  const clineRulesRendered = fs.existsSync(clineRulesSrc)
    ? renderTemplate(fs.readFileSync(clineRulesSrc, 'utf8'), vars)
        .replace(/\{\{TOOLING_WORKFLOW\}\}/g, readToolingWorkflow(root))
        .replace(/\{\{BOOT_CHECKLIST\}\}/g, readBootChecklist(root))
    : null;
  const clineHookSrc = path.join(root, 'configs', 'cline', 'hooks', 'PreToolUse');
  const clineHookRendered = fs.existsSync(clineHookSrc)
    ? renderTemplate(fs.readFileSync(clineHookSrc, 'utf8'), vars)
    : null;
  const agyHooksSrc = path.join(root, 'configs', 'antigravity', 'hooks.json');
  const agyHooksRendered = fs.existsSync(agyHooksSrc) ? readJsonTemplate(agyHooksSrc, vars) : null;
  const piGuardSrc = path.join(root, 'town', 'templates', 'pi', 'ai-town-pi-guard.ts.template');
  const piGuardSource = fs.existsSync(piGuardSrc) ? fs.readFileSync(piGuardSrc, 'utf8') : null;
  const piGuardRendered =
    piGuardSource === null
      ? null
      : piGuardSource
          .replace(/\{\{AI_TOWN_ROOT\}\}/g, escapeJsonValue(root))
          .replace(/\{\{PI_ROLE\}\}/g, escapeJsonValue(parseRoles(roles.pi).join(',')));

  const claudeDir = path.join(home, '.claude');
  const claudeSettingsPath = path.join(claudeDir, 'settings.json');
  let claudeSettingsMerged: string | null = null;
  if (fs.existsSync(claudeDir)) {
    // Seed only a missing settings file. Existing files are merged in place,
    // preserving unrelated keys while applying required ai-town settings.
    let seed: any = {};
    const seedPath = path.join(root, 'configs', 'claude-code', 'settings.json');
    if (fs.existsSync(seedPath)) {
      try {
        seed = readJsonTemplate(seedPath, vars);
      } catch {
        // Leave malformed template untouched; fall back to an empty object.
        seed = {};
      }
    }
    const claudeSettingsExisted = fs.existsSync(claudeSettingsPath);
    let existing: Record<string, any> = {};
    let claudeMalformed = false;
    if (claudeSettingsExisted) {
      try {
        const parsed = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
        if (isPlainObject(parsed)) {
          existing = parsed;
        } else {
          // Leave non-object user settings untouched; do not merge or write.
          claudeMalformed = true;
        }
      } catch {
        // Leave malformed user settings untouched; do not merge or write.
        claudeMalformed = true;
      }
    }
    if (!claudeMalformed) {
      const base = claudeSettingsExisted ? existing : seed;
      const claudeRole = parseRoles(roles.claude).join(',');
      const merged = mergeClaudeSettings(base, buildClaudeHooks(root, claudeRole ? { role: claudeRole } : undefined));
      claudeSettingsMerged = `${JSON.stringify(merged, null, 2)}\n`;
    }
  }

  const mergeMcpServersJson = (filePath: string, createIfEmpty = false): string | null => {
    const exists = fs.existsSync(filePath);
    if (!exists && !createIfEmpty) return null;
    let parsed: Record<string, any> = {};
    if (exists) {
      const raw = fs.readFileSync(filePath, 'utf8');
      if (raw.trim() !== '') {
        try {
          const obj = JSON.parse(raw);
          if (!isPlainObject(obj)) return null;
          parsed = obj;
        } catch {
          return null;
        }
      } else if (!createIfEmpty) {
        return null;
      }
    }
    const mergedMcp = {
      ...(isPlainObject(parsed.mcpServers) ? parsed.mcpServers : {}),
      ...(isPlainObject(canonicalMcp.mcpServers) ? canonicalMcp.mcpServers : {}),
    };
    // Harness-owned files (e.g. ~/.claude.json) get rewritten by the app; only mcpServers is ours.
    if (exists && JSON.stringify(parsed.mcpServers) === JSON.stringify(mergedMcp)) return null;
    return `${JSON.stringify({ ...parsed, mcpServers: mergedMcp }, null, 2)}\n`;
  };

  const claudeJsonPath = path.join(home, '.claude.json');
  const claudeJsonMerged = fs.existsSync(claudeDir) ? mergeMcpServersJson(claudeJsonPath, false) : null;

  const geminiDir = path.join(home, '.gemini');
  const geminiMcpPath = path.join(geminiDir, 'config', 'mcp_config.json');
  const geminiMcpMerged = fs.existsSync(geminiDir) ? mergeMcpServersJson(geminiMcpPath, true) : null;

  if (ensureHermesSkillsJunction(home, root, checkOnly)) {
    const linkPath = path.join(home, '.hermes', 'skills');
    error(`DRIFT: ${linkPath} (Hermes skills junction)`);
    drifted = true;
    driftedTargets.push(linkPath);
  }

  const syncTargets: SyncTarget[] = [
    {
      target: path.join(home, '.config', 'opencode', 'opencode.json'),
      content: `${JSON.stringify(globalOpenCodeCfg, null, 2)}\n`,
      backupOnce: true,
    },
    {
      target: path.join(root, 'opencode.json'),
      content: `${JSON.stringify(openCodeCfg, null, 2)}\n`,
    },
    ...(guardrailsRendered !== null
      ? [
          {
            target: path.join(home, '.config', 'opencode', 'plugins', 'ai-town-guardrails.js'),
            content: guardrailsRendered,
            backupOnce: true,
          },
        ]
      : []),
    {
      target: path.join(home, '.config', 'kilo', 'kilo.jsonc'),
      content: `${JSON.stringify(globalKiloCfg, null, 2)}\n`,
      backupOnce: true,
    },
    {
      target: path.join(root, 'kilo.jsonc'),
      content: `${JSON.stringify(kiloCfg, null, 2)}\n`,
    },
    ...(kiloGuardrailsRendered !== null
      ? [
          {
            target: path.join(home, '.config', 'kilo', 'plugin', 'ai-town-guardrails.js'),
            content: kiloGuardrailsRendered,
            backupOnce: true,
          },
        ]
      : []),
    ...(clineRulesRendered !== null
      ? [
          {
            target: path.join(root, '.cline', 'rules', 'ai-town.md'),
            content: clineRulesRendered,
            markerBounded: true,
            ensureDir: true,
          },
        ]
      : []),
    ...(clineHookRendered !== null
      ? [
          {
            target: path.join(home, '.cline', 'hooks', 'PreToolUse'),
            content: clineHookRendered,
            guardDir: path.join(home, '.cline'),
            label: 'Cline',
            executable: true,
            ensureDir: true,
          },
        ]
      : []),
    ...(geminiMcpMerged !== null
      ? [
          {
            target: geminiMcpPath,
            content: geminiMcpMerged,
            guardDir: geminiDir,
            label: 'Antigravity MCP',
            backupOnce: true,
            ensureDir: true,
          },
        ]
      : []),
    ...(agyHooksRendered !== null
      ? [
          {
            target: path.join(home, '.gemini', 'config', 'hooks.json'),
            content: `${JSON.stringify(agyHooksRendered, null, 2)}\n`,
            guardDir: path.join(home, '.gemini'),
            label: 'Antigravity',
            backupOnce: true,
            ensureDir: true,
          },
        ]
      : []),
    ...(piGuardRendered !== null
      ? [
          {
            target: path.join(home, '.pi', 'agent', 'extensions', 'ai-town-guard.ts'),
            content: piGuardRendered,
            guardDir: path.join(home, '.pi', 'agent'),
            label: 'Pi',
            backupOnce: true,
            ensureDir: true,
          },
        ]
      : []),
    {
      target: path.join(home, '.pi', 'agent', 'settings.json'),
      content: `${JSON.stringify(globalPiCfg, null, 2)}\n`,
      backupOnce: true,
    },
    {
      target: path.join(root, '.pi', 'settings.json'),
      content: `${JSON.stringify(piCfg, null, 2)}\n`,
      ensureDir: true,
    },
    {
      target: path.join(home, '.pi', 'agent', 'mcp.json'),
      content: `${JSON.stringify(canonicalMcp, null, 2)}\n`,
      backupOnce: true,
    },
    {
      target: path.join(home, '.config', 'herdr-app', 'settings.json'),
      content: fs.readFileSync(herdrSettingsPath, 'utf8'),
      guardDir: path.join(home, '.config', 'herdr-app'),
      label: 'Herdr',
      backupOnce: true,
    },
    {
      target: path.join(home, '.hermes', 'config.yaml'),
      content: hermesCfgRendered,
      guardDir: path.join(home, '.hermes'),
      label: 'Hermes',
      backupOnce: true,
    },
    {
      target: path.join(home, '.hermes', 'mcp.json'),
      content: `${JSON.stringify(canonicalMcp, null, 2)}\n`,
      guardDir: path.join(home, '.hermes'),
      label: 'Hermes',
      backupOnce: true,
    },
    {
      target: path.join(root, '.claude', 'CLAUDE.md'),
      content: claudeMdRendered,
      markerBounded: true,
      ensureDir: true,
    },
    ...(kiroMdRendered !== null
      ? [
          {
            target: path.join(root, '.kiro', 'steering', 'ai-town.md'),
            content: kiroMdRendered,
            ensureDir: true,
          },
        ]
      : []),
    ...(agyMdRendered !== null
      ? [
          {
            target: path.join(root, '.gemini', 'GEMINI.md'),
            content: agyMdRendered,
            markerBounded: true,
            ensureDir: true,
          },
        ]
      : []),
    {
      target: path.join(home, '.kiro', 'settings', 'mcp.json'),
      content: `${JSON.stringify(canonicalMcp, null, 2)}\n`,
      guardDir: path.join(home, '.kiro'),
      label: 'Kiro',
      backupOnce: true,
    },
    ...(claudeSettingsMerged !== null
      ? [
          {
            target: claudeSettingsPath,
            content: claudeSettingsMerged,
            guardDir: path.join(home, '.claude'),
            label: 'Claude Code',
            backupOnce: true,
          },
        ]
      : []),
    ...(claudeJsonMerged !== null
      ? [
          {
            target: claudeJsonPath,
            content: claudeJsonMerged,
            guardDir: path.join(home, '.claude'),
            label: 'Claude Code MCP',
            backupOnce: true,
          },
        ]
      : []),
    ...(rtkCfgRendered !== null
      ? [
          {
            target: getRtkConfigTarget(home),
            content: rtkCfgRendered,
            label: 'RTK',
            backupOnce: true,
          },
        ]
      : []),
    {
      target: path.join(root, 'town', 'agents.json'),
      content: buildAgentsRegistry(root, localCfg),
      label: 'Agent registry',
      backupOnce: true,
    },
    ...buildHerdrTemplateTargets(root, home, localCfg, vars),
  ];

  for (const { target, content, guardDir, guardFile, label, markerBounded, backupOnce, ensureDir, executable } of syncTargets) {
    if (guardDir && !fs.existsSync(guardDir)) {
      log(`SKIP (${label} not installed): ${target}`);
      skipped.push(target);
      continue;
    }
    if (guardFile && !fs.existsSync(guardFile)) {
      log(`SKIP (${label} not active): ${target}`);
      skipped.push(target);
      continue;
    }
    if (ensureDir && !fs.existsSync(path.dirname(target))) {
      if (checkOnly) {
        error(`DRIFT: ${target} (missing directory)`);
        drifted = true;
        driftedTargets.push(target);
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
    }

    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    if (markerBounded) {
      const expectedBlock = buildMarkerBlock(content);
      const currentBlock = extractMarkerBlock(current);
      if (currentBlock !== expectedBlock) {
        if (checkOnly) {
          error(`DRIFT: ${target}`);
          drifted = true;
          driftedTargets.push(target);
        } else {
          if (current !== null && backupOnce) ensureBackupOnce(target);
          atomicWriteText(target, mergeMarkerContent(current, content));
          log(`SYNCED: ${target}`);
          synced.push(target);
        }
      }
      continue;
    }

    if (current !== content) {
      if (checkOnly) {
        error(`DRIFT: ${target}`);
        drifted = true;
        driftedTargets.push(target);
      } else {
        if (current !== null && backupOnce) ensureBackupOnce(target);
        atomicWriteText(target, content);
        log(`SYNCED: ${target}`);
        synced.push(target);
      }
    }

    if (executable && !checkOnly && fs.existsSync(target)) {
      fs.chmodSync(target, 0o755);
    }
  }

  // Strip legacy ai-town instruction blocks/files from global home directories so external sessions stay unbounded.
  const globalInstructionCleanup: Array<{ target: string; mode: 'strip-markers' | 'remove-file' }> = [
    { target: path.join(home, '.claude', 'CLAUDE.md'), mode: 'strip-markers' },
    { target: path.join(home, '.gemini', 'GEMINI.md'), mode: 'strip-markers' },
    { target: path.join(home, '.cline', 'rules', 'ai-town.md'), mode: 'strip-markers' },
    { target: path.join(home, '.kiro', 'steering', 'ai-town.md'), mode: 'remove-file' },
  ];
  for (const item of globalInstructionCleanup) {
    if (!fs.existsSync(item.target)) continue;
    if (item.mode === 'remove-file') {
      if (checkOnly) {
        error(`DRIFT: ${item.target} (global ai-town instructions should be repo-local)`);
        drifted = true;
        driftedTargets.push(item.target);
      } else {
        fs.rmSync(item.target);
        log(`REMOVED GLOBAL: ${item.target}`);
        synced.push(item.target);
      }
      continue;
    }
    const existing = fs.readFileSync(item.target, 'utf8');
    const stripped = stripMarkerBlock(existing);
    if (stripped !== null) {
      if (checkOnly) {
        error(`DRIFT: ${item.target} (global ai-town markers should be repo-local)`);
        drifted = true;
        driftedTargets.push(item.target);
      } else {
        if (stripped === '' && item.target.endsWith('ai-town.md')) {
          fs.rmSync(item.target);
          log(`REMOVED GLOBAL: ${item.target}`);
        } else {
          atomicWriteText(item.target, stripped);
          log(`CLEANED GLOBAL: ${item.target}`);
        }
        synced.push(item.target);
      }
    }
  }

  log(checkOnly ? (drifted ? 'DRIFT DETECTED' : 'OK: all configs in sync') : 'OK: sync complete');
  return { ok: !drifted, drifted, synced, driftedTargets, skipped, personalContextPath };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const checkOnly = process.argv.includes('--check');
  const res = syncConfigs({ checkOnly });
  if (checkOnly && res.drifted) {
    process.exit(1);
  }
}
