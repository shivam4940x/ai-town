#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  findMasterAgent,
  getRootDir,
  loadLocalConfig,
  normalizePathForCompare,
  parseEnvFile,
  resolveCommand,
  SUPPORTED_HARNESSES,
} from './common.mjs';

const ROOT = getRootDir(import.meta.url);
const CORE_CLIS = ['node', 'git', 'npx', 'hc'];

function checkCoreClis(names) {
  const results = {};
  for (const name of names) {
    const resolvedPath = resolveCommand(name);
    results[name] = {
      status: resolvedPath ? 'OK' : 'MISSING',
      path: resolvedPath,
      detail: resolvedPath ? `${resolvedPath} (required)` : 'not found in PATH (required)',
    };
  }
  return results;
}

function checkHarnesses(names, roles) {
  const results = {};
  for (const name of names) {
    const resolvedPath = resolveCommand(name);
    const assignedRole =
      typeof roles[name] === 'string' && roles[name].trim() ? roles[name].trim() : null;
    const roleTag = assignedRole ? `role=${assignedRole}` : 'unassigned';
    results[name] = {
      status: resolvedPath ? 'OK' : 'MISSING',
      path: resolvedPath,
      role: assignedRole,
      detail: resolvedPath ? `${resolvedPath} (${roleTag})` : `not found in PATH (${roleTag})`,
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

function checkInstalledHarnesses(availableAgents) {
  if (availableAgents.length === 0) {
    return {
      status: 'MISSING',
      detail: `no supported harness found in PATH (need >= 1 of: ${SUPPORTED_HARNESSES.join(', ')})`,
    };
  }
  return {
    status: 'OK',
    detail: `${availableAgents.length} available: ${availableAgents.join(', ')}`,
  };
}

function checkRolesConfig(localCfg, harnesses) {
  const entries = Object.entries(localCfg.roles || {}).filter(
    ([, role]) => typeof role === 'string' && role.trim().length > 0,
  );
  if (entries.length === 0) {
    return {
      status: 'MISSING',
      detail:
        'no roles assigned — open any installed harness or run bootstrap --master <harness>',
    };
  }
  const masterAgent = findMasterAgent(localCfg.roles);
  if (!masterAgent) {
    return {
      status: 'DRIFT',
      detail: 'roles configured, but no harness is assigned "master"',
    };
  }
  if (harnesses[masterAgent] && harnesses[masterAgent].status !== 'OK') {
    return {
      status: 'DRIFT',
      detail: `assigned master "${masterAgent}" is not installed on this machine`,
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
const coreClis = checkCoreClis(CORE_CLIS);
const harnesses = checkHarnesses(SUPPORTED_HARNESSES, localCfg.roles);

const availableAgents = Object.entries(harnesses)
  .filter(([, info]) => info.status === 'OK')
  .map(([name]) => name);
const unavailableAgents = Object.entries(harnesses)
  .filter(([, info]) => info.status !== 'OK')
  .map(([name]) => name);

const setup = {
  '.env (AI_TOWN_ROOT)': checkDotEnv(dotEnv),
  'local.config.json': checkLocalConfig(localCfg),
  'installed harnesses': checkInstalledHarnesses(availableAgents),
  'master & roles': checkRolesConfig(localCfg, harnesses),
  '.agents/skills junction': checkSkillsJunction(),
  'sync-configs --check': checkSyncConfigs(),
  'memory/agent-memory-db': checkMemoryDb(),
};

console.log(`AI Town Doctor — ${ROOT}`);
printSection('Core CLIs (Required)', coreClis);
printSection('Supported Harnesses (Pick Master + Optional Workers)', harnesses);
printSection('Setup', setup);

const missingCoreClis = Object.entries(coreClis)
  .filter(([, info]) => info.status !== 'OK')
  .map(([name]) => name);
const masterAgent = findMasterAgent(localCfg.roles);
const rolesConfigured = setup['master & roles'].status === 'OK';

const statusPayload = {
  checkedAt: new Date().toISOString(),
  hostname: os.hostname(),
  platform: process.platform,
  aiTownRoot: ROOT,
  projectsRoot: localCfg.projectsRoot,
  requiredClis: CORE_CLIS,
  supportedHarnesses: SUPPORTED_HARNESSES,
  requiredReady: missingCoreClis.length === 0 && availableAgents.length > 0,
  missingRequiredClis: missingCoreClis,
  masterAgent,
  rolesConfigured,
  roles: localCfg.roles,
  personalization: localCfg.personalization,
  coreClis: Object.fromEntries(
    Object.entries(coreClis).map(([k, v]) => [k, { status: v.status, path: v.path }]),
  ),
  agents: Object.fromEntries(
    Object.entries(harnesses).map(([k, v]) => [
      k,
      { status: v.status, role: v.role, path: v.path },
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
