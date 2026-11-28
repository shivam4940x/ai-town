#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  getRootDir,
  loadLocalConfig,
  normalizePathForCompare,
  parseEnvFile,
} from './common.mjs';

const ROOT = getRootDir(import.meta.url);
const CORE_CLIS = [
  { name: 'node', required: true },
  { name: 'git', required: true },
  { name: 'npx', required: true },
  { name: 'hc', required: true },
];
const AGENTS = [
  { name: 'agy', required: true },
  { name: 'opencode', required: true },
  { name: 'kilo', required: false },
  { name: 'pi', required: false },
  { name: 'hermes', required: false },
  { name: 'claude', required: false },
];

function resolveCommand(cmd) {
  const locator = process.platform === 'win32' ? 'where.exe' : 'which';
  const res = spawnSync(locator, [cmd], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout) return null;
  const firstLine = res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine || null;
}

function checkCommandList(specs) {
  const results = {};
  for (const { name, required } of specs) {
    const resolvedPath = resolveCommand(name);
    const tier = required ? 'required' : 'optional';
    results[name] = {
      status: resolvedPath ? 'OK' : 'MISSING',
      required,
      path: resolvedPath,
      detail: resolvedPath ? `${resolvedPath} (${tier})` : `not found in PATH (${tier})`,
    };
  }
  return results;
}

function checkDotEnv(dotEnv) {
  if (!dotEnv.exists) {
    return { status: 'MISSING', detail: '.env not found (run node scripts/bootstrap.mjs)' };
  }
  const envVal = dotEnv.values.AI_TOWN_ROOT;
  if (!envVal) {
    return { status: 'MISSING', detail: 'AI_TOWN_ROOT not set in .env' };
  }
  if (normalizePathForCompare(envVal) !== normalizePathForCompare(ROOT)) {
    return { status: 'DRIFT', detail: `AI_TOWN_ROOT in .env is ${envVal} (expected ${ROOT})` };
  }
  return { status: 'OK', detail: `AI_TOWN_ROOT=${envVal} (.env)` };
}

function checkLocalConfig(localCfg) {
  if (!localCfg.exists) {
    return { status: 'MISSING', detail: 'local.config.json not found' };
  }
  if (!localCfg.valid) {
    return { status: 'DRIFT', detail: 'invalid JSON or missing projectsRoot' };
  }
  return { status: 'OK', detail: `projectsRoot=${localCfg.projectsRoot}` };
}

function checkRolesConfig(localCfg) {
  const entries = Object.entries(localCfg.roles || {}).filter(
    ([, role]) => typeof role === 'string' && role.trim().length > 0,
  );
  if (entries.length === 0) {
    return {
      status: 'MISSING',
      detail: 'no roles assigned yet — configure roles & personalizations via agy',
    };
  }
  const summary = entries.map(([agent, role]) => `${agent}=${role}`).join(', ');
  return { status: 'OK', detail: summary };
}

function checkSkillsJunction() {
  const linkPath = path.join(ROOT, '.agents', 'skills');
  const targetPath = path.join(ROOT, 'skills');
  try {
    const stat = fs.lstatSync(linkPath);
    if (!stat.isSymbolicLink()) {
      return { status: 'DRIFT', detail: `${linkPath} is not a junction/symlink` };
    }
    const resolved = fs.realpathSync(linkPath);
    if (normalizePathForCompare(resolved) !== normalizePathForCompare(targetPath)) {
      return { status: 'DRIFT', detail: `points to ${resolved} (expected ${targetPath})` };
    }
    return { status: 'OK', detail: `${linkPath} -> ${targetPath}` };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { status: 'MISSING', detail: `${linkPath} not found` };
    }
    return { status: 'DRIFT', detail: `broken junction at ${linkPath}` };
  }
}

function checkSyncConfigs() {
  const scriptPath = path.join(ROOT, 'scripts', 'sync-configs.mjs');
  const res = spawnSync(process.execPath, [scriptPath, '--check'], { encoding: 'utf8' });
  if (res.status === 0) {
    return { status: 'OK', detail: 'all installed harness configs in sync' };
  }
  const issues = (res.stderr || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    status: 'DRIFT',
    detail: issues.length ? issues.join('; ') : 'config drift detected',
  };
}

function checkMemoryDb() {
  const dbPath = path.join(ROOT, 'memory', 'agent-memory-db');
  if (!fs.existsSync(dbPath)) {
    return { status: 'MISSING', detail: `${dbPath} not found` };
  }
  return { status: 'OK', detail: dbPath };
}

function printSection(title, entries) {
  console.log(`\n${title}`);
  for (const [name, info] of Object.entries(entries)) {
    const badge = `[${info.status}]`.padEnd(10);
    const label = name.padEnd(24);
    console.log(`  ${badge} ${label} ${info.detail}`);
  }
}

const dotEnv = parseEnvFile(ROOT);
const localCfg = loadLocalConfig(ROOT);
const coreClis = checkCommandList(CORE_CLIS);
const agents = checkCommandList(AGENTS);
const setup = {
  '.env (AI_TOWN_ROOT)': checkDotEnv(dotEnv),
  'local.config.json': checkLocalConfig(localCfg),
  'roles & personalization': checkRolesConfig(localCfg),
  '.agents/skills junction': checkSkillsJunction(),
  'sync-configs --check': checkSyncConfigs(),
  'memory/agent-memory-db': checkMemoryDb(),
};

console.log(`AI Town Doctor — ${ROOT}`);
printSection('Core CLIs', coreClis);
printSection('Agents', agents);
printSection('Setup', setup);

const availableAgents = Object.entries(agents)
  .filter(([, info]) => info.status === 'OK')
  .map(([name]) => name);
const unavailableAgents = Object.entries(agents)
  .filter(([, info]) => info.status !== 'OK')
  .map(([name]) => name);
const missingRequired = [...Object.entries(coreClis), ...Object.entries(agents)]
  .filter(([, info]) => info.required && info.status !== 'OK')
  .map(([name]) => name);
const rolesConfigured = setup['roles & personalization'].status === 'OK';

const statusPayload = {
  checkedAt: new Date().toISOString(),
  hostname: os.hostname(),
  platform: process.platform,
  aiTownRoot: ROOT,
  projectsRoot: localCfg.projectsRoot,
  requiredTools: ['hc', 'agy', 'opencode'],
  optionalAgents: ['kilo', 'pi', 'hermes', 'claude'],
  requiredReady: missingRequired.length === 0,
  missingRequired,
  rolesConfigured,
  roles: localCfg.roles,
  personalization: localCfg.personalization,
  coreClis: Object.fromEntries(
    Object.entries(coreClis).map(([k, v]) => [
      k,
      { status: v.status, required: v.required, path: v.path },
    ]),
  ),
  agents: Object.fromEntries(
    Object.entries(agents).map(([k, v]) => [
      k,
      { status: v.status, required: v.required, path: v.path },
    ]),
  ),
  availableAgents,
  unavailableAgents,
  setup,
};

const statusPath = path.join(ROOT, 'temp', 'device-status.json');
fs.mkdirSync(path.dirname(statusPath), { recursive: true });
fs.writeFileSync(statusPath, `${JSON.stringify(statusPayload, null, 2)}\n`, 'utf8');
console.log(`\nWrote device status to ${statusPath}`);
