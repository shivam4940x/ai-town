#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  findMasterAgent,
  getHomeDir,
  getRootDir,
  isMasterRole,
  loadLocalConfig,
  parseEnvFile,
  REQUIRED_DIRS,
} from './common.mjs';

const REPO_ROOT = getRootDir(import.meta.url);
const DOT_ENV = parseEnvFile(REPO_ROOT);
const ROOT = DOT_ENV.values.AI_TOWN_ROOT ? path.resolve(DOT_ENV.values.AI_TOWN_ROOT) : REPO_ROOT;
const HOME = getHomeDir();
const CHECK_ONLY = process.argv.includes('--check');
const { projectsRoot: PROJECTS_ROOT, extraAllowedPaths, roles } = loadLocalConfig(ROOT);

const escapeJsonValue = (val) => JSON.stringify(val).slice(1, -1);

const stripJsonComments = (raw) =>
  raw.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

const renderTemplate = (raw, vars, { jsonEscape = false } = {}) =>
  raw
    .replace(/\{\{EXE_EXT\}\}/g, vars.EXE_EXT)
    .replace(/\{\{(AI_TOWN_ROOT|HOME|PROJECTS_ROOT)\}\}([^\s"'`,]*)/g, (_, key, suffix) => {
      const normalizedSuffix = suffix.replace(/[\\/]/g, path.sep);
      const rendered = `${vars[key]}${normalizedSuffix}`;
      return jsonEscape ? escapeJsonValue(rendered) : rendered;
    });

const readJsonTemplate = (filePath, vars) => {
  const rendered = renderTemplate(fs.readFileSync(filePath, 'utf8'), vars, { jsonEscape: true });
  return JSON.parse(stripJsonComments(rendered));
};

const toMcpMap = (mcpServers, envKey) => {
  const result = {};
  for (const [name, def] of Object.entries(mcpServers)) {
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

const addOpenCodeExtraPaths = (cfg, paths) => {
  if (!paths.length || !Array.isArray(cfg.permissions)) return;
  for (const p of paths) {
    const resource = path.join(p, '**');
    for (const action of ['edit', 'external_directory']) {
      const exists = cfg.permissions.some(
        (rule) => rule.action === action && rule.resource === resource && rule.effect === 'allow',
      );
      if (!exists) {
        cfg.permissions.push({ action, resource, effect: 'allow' });
      }
    }
  }
};

const addKiloExtraPaths = (cfg, paths) => {
  if (!paths.length || !cfg.permission) return;
  cfg.permission.external_directory ??= {};
  cfg.permission.bash ??= {};
  for (const p of paths) {
    cfg.permission.external_directory[path.join(p, '**')] = 'allow';
    for (const cmd of ['Test-Path', 'Get-Content', 'Get-ChildItem', 'ls', 'cat', 'test -e', 'rg *']) {
      cfg.permission.bash[`${cmd} ${p}*`] = 'allow';
    }
  }
};

const applyOpenCodeRole = (cfg, role, rootDir, projectsDir) => {
  if (!role || !Array.isArray(cfg.permissions)) return;
  const normalized = role.trim().toLowerCase();
  if (isMasterRole(normalized)) {
    const memoryResource = path.join(rootDir, 'memory', '**');
    cfg.permissions = cfg.permissions.filter(
      (rule) => !(rule.action === 'edit' && rule.resource === memoryResource && rule.effect === 'deny'),
    );
    cfg.permissions.push(
      { action: 'edit', resource: path.join(rootDir, '**'), effect: 'allow' },
      { action: 'shell', resource: '*', effect: 'allow' },
    );
  } else if (normalized === 'scout' || normalized === 'reviewer') {
    const projResource = path.join(projectsDir, '**');
    cfg.permissions = cfg.permissions.map((rule) =>
      rule.action === 'edit' && rule.resource === projResource
        ? { ...rule, effect: 'deny' }
        : rule,
    );
  }
};

const applyKiloRole = (cfg, role, rootDir, projectsDir) => {
  if (!role || !cfg.permission) return;
  const normalized = role.trim().toLowerCase();
  if (isMasterRole(normalized)) {
    cfg.permission.edit ??= {};
    cfg.permission.edit[path.join(rootDir, '**')] = 'allow';
    cfg.permission.edit[path.join(projectsDir, '**')] = 'allow';
    cfg.permission.bash = { '*': 'allow' };
  } else if (normalized === 'builder') {
    cfg.permission.edit ??= {};
    cfg.permission.edit[path.join(projectsDir, '**')] = 'allow';
    cfg.permission.bash ??= {};
    for (const cmd of ['pnpm *', 'node *', 'git *']) {
      cfg.permission.bash[cmd] = 'allow';
    }
  }
};

const vars = {
  AI_TOWN_ROOT: ROOT,
  HOME,
  PROJECTS_ROOT,
  EXE_EXT: process.platform === 'win32' ? '.exe' : '',
};

const canonicalMcp = readJsonTemplate(path.join(ROOT, 'mcp', 'mcp.json'), vars);
const openCodeCfg = readJsonTemplate(path.join(ROOT, 'configs', 'opencode', 'opencode.json'), vars);
const kiloCfg = readJsonTemplate(path.join(ROOT, 'configs', 'kilo', 'kilo.jsonc'), vars);
const piCfg = readJsonTemplate(path.join(ROOT, 'configs', 'pi', 'settings.json'), vars);

const herdrSettingsPath = path.join(ROOT, 'configs', 'herdr', 'settings.json');
const herdrKeysPath = path.join(ROOT, 'configs', 'herdr', 'keys.json');
const hermesCfgPath = path.join(ROOT, 'configs', 'hermes', 'config.yaml');
const claudeMdPath = path.join(ROOT, 'configs', 'claude-code', 'CLAUDE.md');

openCodeCfg.mcp = { servers: toMcpMap(canonicalMcp.mcpServers, 'environment') };
addOpenCodeExtraPaths(openCodeCfg, extraAllowedPaths);
applyOpenCodeRole(openCodeCfg, roles.opencode, ROOT, PROJECTS_ROOT);

kiloCfg.mcp = toMcpMap(canonicalMcp.mcpServers, 'environment');
addKiloExtraPaths(kiloCfg, extraAllowedPaths);
applyKiloRole(kiloCfg, roles.kilo, ROOT, PROJECTS_ROOT);

if (typeof roles.pi === 'string' && roles.pi.trim()) {
  piCfg.role = roles.pi.trim();
}
const masterAgent = findMasterAgent(roles);
if (masterAgent) {
  piCfg.master = masterAgent;
}

// Validate Herdr JSON snapshots before syncing
JSON.parse(stripJsonComments(fs.readFileSync(herdrSettingsPath, 'utf8')));
JSON.parse(stripJsonComments(fs.readFileSync(herdrKeysPath, 'utf8')));

const hermesCfgRendered = renderTemplate(fs.readFileSync(hermesCfgPath, 'utf8'), vars);
const claudeMdRendered = renderTemplate(fs.readFileSync(claudeMdPath, 'utf8'), vars);

const syncTargets = [
  {
    target: path.join(HOME, '.config', 'opencode', 'opencode.json'),
    content: `${JSON.stringify(openCodeCfg, null, 2)}\n`,
  },
  {
    target: path.join(HOME, '.config', 'kilo', 'kilo.jsonc'),
    content: `${JSON.stringify(kiloCfg, null, 2)}\n`,
  },
  {
    target: path.join(HOME, '.pi', 'agent', 'settings.json'),
    content: `${JSON.stringify(piCfg, null, 2)}\n`,
  },
  {
    target: path.join(HOME, '.pi', 'agent', 'mcp.json'),
    content: `${JSON.stringify(canonicalMcp, null, 2)}\n`,
  },
  {
    target: path.join(HOME, '.config', 'herdr-app', 'settings.json'),
    content: fs.readFileSync(herdrSettingsPath, 'utf8'),
    guardDir: path.join(HOME, '.config', 'herdr-app'),
    label: 'Herdr',
  },
  {
    target: path.join(HOME, '.config', 'herdr-app', 'keys.json'),
    content: fs.readFileSync(herdrKeysPath, 'utf8'),
    guardDir: path.join(HOME, '.config', 'herdr-app'),
    label: 'Herdr',
  },
  {
    target: path.join(HOME, '.hermes', 'config.yaml'),
    content: hermesCfgRendered,
    guardDir: path.join(HOME, '.hermes'),
    label: 'Hermes',
  },
  {
    target: path.join(HOME, '.hermes', 'mcp.json'),
    content: `${JSON.stringify(canonicalMcp, null, 2)}\n`,
    guardDir: path.join(HOME, '.hermes'),
    label: 'Hermes',
  },
  {
    target: path.join(HOME, '.claude', 'CLAUDE.md'),
    content: claudeMdRendered,
    guardFile: path.join(HOME, '.claude', 'settings.json'),
    label: 'Claude Code',
  },
];

let drifted = false;

for (const relDir of REQUIRED_DIRS) {
  const dirPath = path.join(ROOT, relDir);
  if (!fs.existsSync(dirPath)) {
    if (CHECK_ONLY) {
      console.error(`MISSING DIR: ${dirPath}`);
      drifted = true;
    } else {
      fs.mkdirSync(dirPath, { recursive: true });
      console.log(`CREATED DIR: ${dirPath}`);
    }
  }
}

for (const { target, content, guardDir, guardFile, label } of syncTargets) {
  if (guardDir && !fs.existsSync(guardDir)) {
    console.log(`SKIP (${label} not installed): ${target}`);
    continue;
  }
  if (guardFile && !fs.existsSync(guardFile)) {
    console.log(`SKIP (${label} not active): ${target}`);
    continue;
  }

  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  if (current !== content) {
    if (CHECK_ONLY) {
      console.error(`DRIFT: ${target}`);
      drifted = true;
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      console.log(`SYNCED: ${target}`);
    }
  }
}

if (CHECK_ONLY && drifted) {
  process.exit(1);
}

console.log(CHECK_ONLY ? 'OK: all configs in sync' : 'OK: sync complete');
