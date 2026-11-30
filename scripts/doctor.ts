#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  findMasterAgent,
  getRootDir,
  loadLocalConfig,
  normalizeDoctor,
  normalizePathForCompare,
  parseEnvFile,
  resolveCommand,
  SUPPORTED_HARNESSES,
} from './common.js';
import { createRuntimeAdapter } from './adapters/runtime-adapter.js';
import { createContextProvider } from './adapters/context-provider.js';

const ROOT = getRootDir(import.meta.url);

// Core CLIs: only bun + git are strictly required.
const CORE_CLIS = ['bun', 'git'];
// Optional / harness-dependent.
const OPTIONAL_CLIS = ['node', 'npx'];

// ── CLI argument parsing ──────────────────────────────────────────────────────

const args = process.argv.slice(2);
const declineIdx = args.indexOf('--decline');
const undeclineIdx = args.indexOf('--undecline');

if (declineIdx !== -1 || undeclineIdx !== -1) {
  await runDeclineCommand({ args, declineIdx, undeclineIdx });
  process.exit(0);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function checkCoreClis(names: any) {
  const results: Record<string, any> = {};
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

function checkOptionalClis(names: any, declined: any) {
  const results: Record<string, any> = {};
  for (const name of names) {
    if (declined.includes(name)) {
      results[name] = { status: 'DECLINED', path: null, detail: `${name} check declined by user` };
      continue;
    }
    const resolvedPath = resolveCommand(name);
    results[name] = {
      status: resolvedPath ? 'OK' : 'MISSING',
      path: resolvedPath,
      detail: resolvedPath
        ? `${resolvedPath} (optional / harness-dependent)`
        : `${name} not found in PATH (optional — required if opencode or npm-based MCPs are enabled)`,
    };
  }
  return results;
}

function checkHarnesses(names: any, roles: any, declined: any) {
  const results: Record<string, any> = {};
  for (const name of names) {
    if (declined.includes(name)) {
      results[name] = {
        status: 'DECLINED',
        path: null,
        role: null,
        detail: `${name} check declined by user`,
      };
      continue;
    }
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

function checkDotEnv(dotEnv: any) {
  if (!dotEnv.exists) {
    return { status: 'MISSING', detail: '.env not found (run bun scripts/bootstrap.ts)' };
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

function checkLocalConfig(localCfg: any) {
  if (!localCfg.exists) {
    return { status: 'MISSING', detail: 'local.config.json not found' };
  }
  if (!localCfg.valid) {
    return { status: 'DRIFT', detail: 'invalid JSON or missing projectsRoot' };
  }
  return { status: 'OK', detail: `projectsRoot=${localCfg.projectsRoot}` };
}

function checkInstalledHarnesses(availableAgents: any) {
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

function checkRolesConfig(localCfg: any, harnesses: any) {
  const entries = Object.entries(localCfg.roles || {}).filter(
    ([, role]: any) => typeof role === 'string' && role.trim().length > 0,
  );
  if (entries.length === 0) {
    return {
      status: 'MISSING',
      detail: 'no roles assigned — open any installed harness or run bootstrap --master <harness>',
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
  const summary = entries.map(([agent, role]: any) => `${agent}=${role}`).join(', ');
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
    if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { status: 'MISSING', detail: `${linkPath} not found` };
    }
    return { status: 'DRIFT', detail: `broken junction at ${linkPath}` };
  }
}

function checkSyncConfigs() {
  const scriptPath = path.join(ROOT, 'scripts', 'sync-configs.ts');
  const res = spawnSync(process.execPath, [scriptPath, '--check'], { encoding: 'utf8' });
  if (res.status === 0) {
    return { status: 'OK', detail: 'all installed harness configs in sync' };
  }
  const issues = (res.stderr || '')
    .split(/\r?\n/)
    .map((line: any) => line.trim())
    .filter(Boolean);
  return {
    status: 'DRIFT',
    detail: issues.length ? issues.join('; ') : 'config drift detected',
  };
}

function checkMemoryDb() {
  const canonical = path.join(ROOT, 'memory', 'agent-memory-db');
  if (!fs.existsSync(canonical)) {
    return { status: 'MISSING', detail: `${canonical} not found` };
  }

  const harnessConfigs = [
    path.join(os.homedir(), '.config', 'opencode', 'opencode.json'),
    path.join(os.homedir(), '.config', 'kilo', 'kilo.jsonc'),
    path.join(os.homedir(), '.pi', 'agent', 'mcp.json'),
    path.join(os.homedir(), '.hermes', 'mcp.json'),
    path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json'),
  ];
  const drifts = [];
  for (const cfg of harnessConfigs) {
    if (!fs.existsSync(cfg)) continue;
    const match = fs.readFileSync(cfg, 'utf8').match(/"MEMORY_DB_PATH"\s*:\s*"([^"]+)"/);
    if (!match?.[1]) continue;
    const configured = match[1].replace(/\\\\/g, '\\');
    if (normalizePathForCompare(configured) !== normalizePathForCompare(canonical)) {
      drifts.push(`${cfg} -> ${configured}`);
    }
  }
  if (drifts.length) {
    return { status: 'DRIFT', detail: `harness memory DB drift: ${drifts.join('; ')}` };
  }
  return { status: 'OK', detail: canonical };
}

function printSection(title: any, entries: any) {
  console.log(`\n${title}`);
  for (const [name, info] of Object.entries(entries) as Array<[string, any]>) {
    const badge = `[${info.status}]`.padEnd(10);
    const label = name.padEnd(24);
    console.log(`  ${badge} ${label} ${info.detail}`);
  }
}

// ── Decline / Undecline command ───────────────────────────────────────────────

export async function runDeclineCommand(opts: {
  args: string[];
  declineIdx: number;
  undeclineIdx: number;
  root?: string;
}) {
  const { args, declineIdx, undeclineIdx, root = ROOT } = opts;
  const localCfg = loadLocalConfig(root);
  const configPath = localCfg.configPath;

  // Load raw JSON (create minimal if missing)
  let raw;
  if (fs.existsSync(configPath)) {
    try {
      raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch {
      raw = {};
    }
  } else {
    raw = {};
  }

  if (!raw.doctor || typeof raw.doctor !== 'object') raw.doctor = { declined: [] };
  if (!Array.isArray(raw.doctor.declined)) raw.doctor.declined = [];

  if (declineIdx !== -1) {
    const names = args.slice(declineIdx + 1).filter((a: any) => !a.startsWith('--'));
    for (const name of names) {
      if (!raw.doctor.declined.includes(name)) raw.doctor.declined.push(name);
    }
    console.log(`[doctor] Declined: ${names.join(', ')}`);
  }

  if (undeclineIdx !== -1) {
    const names = args.slice(undeclineIdx + 1).filter((a: any) => !a.startsWith('--'));
    raw.doctor.declined = raw.doctor.declined.filter((d: any) => !names.includes(d));
    console.log(`[doctor] Un-declined: ${names.join(', ')}`);
  }

  fs.writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  console.log(`[doctor] Wrote updated config to ${configPath}`);
}

// ── Main doctor run ───────────────────────────────────────────────────────────

const dotEnv = parseEnvFile(ROOT);
const localCfg = loadLocalConfig(ROOT);
const declined = localCfg.doctor?.declined ?? [];

// Core CLIs: bun + git (required)
const coreClis = checkCoreClis(CORE_CLIS);

// Optional CLIs: node, npx
const optionalClis = checkOptionalClis(OPTIONAL_CLIS, declined);

// Harnesses
const harnesses = checkHarnesses(SUPPORTED_HARNESSES, localCfg.roles, declined);
const availableAgents = Object.entries(harnesses)
  .filter(([, info]: any) => info.status === 'OK')
  .map(([name]: any) => name);
const unavailableAgents = Object.entries(harnesses)
  .filter(([, info]: any) => info.status !== 'OK')
  .map(([name]: any) => name);

// hc (HERDR) — via RuntimeAdapter probe
const herdrAdapter = createRuntimeAdapter({ integrations: localCfg.integrations });
const herdrProbe = await herdrAdapter.probe();

// Context provider — detect personal preferences
const contextProvider = createContextProvider({ root: ROOT });
const prefsDetect: any = contextProvider.detect ? contextProvider.detect() : { rootPath: null, provider: 'native', filesFound: [] };

const setup = {
  '.env (AI_TOWN_ROOT)': checkDotEnv(dotEnv),
  'local.config.json': checkLocalConfig(localCfg),
  'installed harnesses': checkInstalledHarnesses(availableAgents),
  'master & roles': checkRolesConfig(localCfg, harnesses),
  '.agents/skills junction': checkSkillsJunction(),
  'sync-configs --check': checkSyncConfigs(),
  'memory/agent-memory-db': checkMemoryDb(),
};

const hcStatus = {
  status: herdrProbe.state,
  runtime: herdrProbe.runtime,
  detail: herdrProbe.reason
    ? `hc ${herdrProbe.state}: ${herdrProbe.reason} (falling back to manual/shell mode)`
    : herdrProbe.state === 'READY'
      ? `hc READY (${herdrProbe.runtime})`
      : `hc ${herdrProbe.state} — falling back to manual/shell mode`,
};

// ── Print ─────────────────────────────────────────────────────────────────────

console.log(`AI Town Doctor — ${ROOT}`);
printSection('Core CLIs (Required: bun, git)', coreClis);
printSection('Optional CLIs (node, npx — required only for opencode or npm-based MCPs)', optionalClis);
printSection('Supported Harnesses (Pick Master + Optional Workers)', harnesses);
console.log('\nHERDR (hc) — Recommended Optional Runtime');
console.log(`  [${hcStatus.status.padEnd(8)}] ${'hc'.padEnd(24)} ${hcStatus.detail}`);
printSection('Setup', setup);

if (declined.length > 0) {
  console.log(`\nDeclined checks: ${declined.join(', ')} (run "bun scripts/doctor.ts --undecline <name>" to restore)`);
}

// ── requiredReady: only bun + git + >= 1 harness required ────────────────────

const missingCoreClis = Object.entries(coreClis)
  .filter(([, info]: any) => info.status !== 'OK')
  .map(([name]: any) => name);
const masterAgent = findMasterAgent(localCfg.roles);
const rolesConfigured = setup['master & roles'].status === 'OK';
const requiredReady = missingCoreClis.length === 0 && availableAgents.length > 0;

// ── Write device-status.json ──────────────────────────────────────────────────

const statusPayload = {
  checkedAt: new Date().toISOString(),
  hostname: os.hostname(),
  platform: process.platform,
  aiTownRoot: ROOT,
  projectsRoot: localCfg.projectsRoot,
  requiredClis: CORE_CLIS,
  supportedHarnesses: SUPPORTED_HARNESSES,
  requiredReady,
  missingRequiredClis: missingCoreClis,
  masterAgent,
  rolesConfigured,
  roles: localCfg.roles,
  personalization: localCfg.personalization,
  declined,
  runtime: {
    state: herdrProbe.state,
    runtime: herdrProbe.runtime,
    available: herdrProbe.available,
    healthy: herdrProbe.healthy,
    reason: herdrProbe.reason ?? null,
  },
  preferences: {
    dir: prefsDetect.prefsDir ?? prefsDetect.rootPath ?? null,
    provider: prefsDetect.provider ?? 'native',
    filesFound: prefsDetect.filesFound ?? [],
  },
  coreClis: Object.fromEntries(
    Object.entries(coreClis).map(([k, v]: any) => [k, { status: v.status, path: v.path }]),
  ),
  optionalClis: Object.fromEntries(
    Object.entries(optionalClis).map(([k, v]: any) => [k, { status: v.status, path: v.path }]),
  ),
  agents: Object.fromEntries(
    Object.entries(harnesses).map(([k, v]: any) => [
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
