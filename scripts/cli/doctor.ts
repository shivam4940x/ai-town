#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  atomicWriteJson,
  findMasterAgents,
  getHomeDir,
  getRootDir,
  loadLocalConfig,
  resolveStateReadPath,
  normalizePathForCompare,
  normalizeRoles,
  parseEnvFile,
  resolveCommand,
  resolveHarnessCommand,
  SUPPORTED_HARNESSES,
} from '../lib/common.js';
import { readTownBootLines } from '../lib/guardrails-core.js';
import { createRuntimeAdapter } from '../adapters/runtime-adapter.js';
import { createContextProvider } from '../adapters/context-provider.js';
import { checkManifest, type ManifestCheckReport } from './manifest.js';
import { checkEventLog } from '../lib/event-log.js';
import { summarizeState } from './town-loop.js';
import { findStrayAgentMemoryDbs, scanMemoryFreshness, type FreshnessResult, type StrayDbFinding } from '../lib/memory.js';
import { syncConfigs } from './sync-configs.js';
import { scanConflicts } from './scan-conflicts.js';
import { runLeakCheck } from './leak-check.js';
import { findCapViolations, findRuleDuplicates } from '../lib/instruction-lint.js';
import { banner, card, DEFAULT_THEME, dim, emphasis, statusPill, table, type Tone } from '../lib/ascii-ui.js';

let ROOT = getRootDir(import.meta.url);

// Core CLIs: only bun + git are strictly required.
const CORE_CLIS = ['bun', 'git'];
// Optional / harness-dependent.
const OPTIONAL_CLIS = ['node', 'npx', 'agent-browser', 'specify'];

const REQUIRED_DECLINE_GUARD = new Set([
  'bun', 'git', 'installed harnesses', '.env (AI_TOWN_ROOT)', '.personal/local.config.json',
  'master & roles', 'sync-configs --check', '.agents/skills junction', 'memory/agent-memory-db',
]);

// Harnesses with repo templates/synced config or tool hooks. Enabled harnesses
// outside this set are prompt-only or unwired, so doctor surfaces them as warnings.
const SYNCED_HARNESSES = new Set(['opencode', 'kilo', 'pi', 'hermes', 'claude', 'agy', 'kiro', 'cline']);
const TOOL_HOOK_HARNESSES = new Set(['opencode', 'kilo', 'claude', 'hermes', 'cline', 'agy', 'pi']);

type CheckState = 'pass' | 'warn' | 'fail' | 'not-run';
interface Check {
  name: string;
  state: CheckState;
  detail: string;
  installHint?: string;
  [k: string]: unknown;
}

const INSTALL_HINTS: Record<string, { win32: string; posix: string }> = {
  bun: { win32: 'powershell -c "irm bun.sh/install.ps1 | iex"', posix: 'curl -fsSL https://bun.com/install | bash' },
  git: { win32: 'winget install Git.Git', posix: 'brew install git (or apt install git)' },
  node: { win32: 'winget install OpenJS.NodeJS.LTS', posix: 'brew install node (or nvm install --lts)' },
  npx: { win32: 'winget install OpenJS.NodeJS.LTS', posix: 'brew install node (includes npx)' },
  'agent-browser': { win32: 'npm install -g agent-browser; agent-browser install', posix: 'npm install -g agent-browser && agent-browser install' },
  hc: { win32: 'Install Herdr from https://herdr.dev', posix: 'Install Herdr from https://herdr.dev' },
  rtk: { win32: 'winget install rtk-ai.rtk', posix: 'brew install rtk' },
  claude: { win32: 'irm https://claude.ai/install.ps1 | iex', posix: 'curl -fsSL https://claude.ai/install.sh | bash' },
  opencode: { win32: 'npm i -g opencode-ai (or https://opencode.ai/docs)', posix: 'curl -fsSL https://opencode.ai/v2/install | bash' },
  pi: { win32: 'npm install -g @earendil-works/pi-coding-agent', posix: 'npm install -g @earendil-works/pi-coding-agent' },
  kilo: { win32: 'npm install -g @kilocode/cli', posix: 'npm install -g @kilocode/cli' },
  hermes: { win32: 'iex (irm https://hermes-agent.nousresearch.com/install.ps1)', posix: 'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash' },
  kiro: { win32: 'See https://kiro.dev/docs/getting-started/installation/', posix: 'See https://kiro.dev/docs/getting-started/installation/' },
  cline: { win32: 'npm install -g cline', posix: 'npm install -g cline' },
  codewhale: { win32: 'npm install -g --allow-scripts=codewhale codewhale', posix: 'npm install -g --allow-scripts=codewhale codewhale' },
  codex: { win32: 'npm install -g @openai/codex', posix: 'npm install -g @openai/codex' },
  agy: { win32: 'Install Google Antigravity desktop/CLI', posix: 'Install Google Antigravity desktop/CLI' },
  'nvidia-proxy': { win32: 'bun scripts/cli/nvidia-proxy-ctl.ts start', posix: 'bun scripts/cli/nvidia-proxy-ctl.ts start' },
  'specify': { win32: 'uv tool install specify-cli', posix: 'uv tool install specify-cli' },
};

function getInstallHint(name: string): string | undefined {
  const entry = INSTALL_HINTS[name];
  if (!entry) return undefined;
  return process.platform === 'win32' ? entry.win32 : entry.posix;
}

function legacyStatus(c: Check): string {
  if (c.state === 'pass') return 'OK';
  if (c.state === 'not-run') return 'DECLINED';
  if (c.state === 'fail') return /drift|broken|invalid|points to|parse|collision/i.test(c.detail) ? 'DRIFT' : 'MISSING';
  return 'WARN';
}

// ── CLI argument parsing ───────────────────────────────────────────────────

const args = process.argv.slice(2);
const declineIdx = args.indexOf('--decline');
const undeclineIdx = args.indexOf('--undecline');
const fixTempIdx = args.indexOf('--fix-temp');
const tempDryRun = args.includes('--dry-run');
const jsonOutput = args.includes('--json');
const strictMode = args.includes('--strict');
const rootArgIdx = args.indexOf('--root');
if (rootArgIdx !== -1 && args[rootArgIdx + 1]) ROOT = path.resolve(args[rootArgIdx + 1]!);
const subcommand = args.find((a, i) => !a.startsWith('--') && (i === 0 || args[i - 1] !== '--root')) ?? '';

if (declineIdx !== -1 || undeclineIdx !== -1) {
  await runDeclineCommand({ args, declineIdx, undeclineIdx, root: ROOT });
  process.exit(0);
}

if (fixTempIdx !== -1) {
  const result = fixTempDir(ROOT, tempDryRun);
  const msg = `fix-temp: deleted ${result.deleted}, kept ${result.kept}, scanned ${result.scanned}${tempDryRun ? ' (dry-run)' : ''}`;
  if (jsonOutput) console.log(JSON.stringify({ ...result, dryRun: tempDryRun }));
  else console.log(msg);
  process.exit(0);
}

if (subcommand === 'boot-tokens') {
  const localCfgForBoot = loadLocalConfig(ROOT);
  const roleNames = new Set<string>();
  for (const val of Object.values(localCfgForBoot.roles || {})) {
    for (const r of normalizeRoles(val as any)) roleNames.add(r);
  }
  if (roleNames.size === 0) roleNames.add('master');

  const files: Array<{ label: string; text: string }> = [];
  const addFile = (label: string, filePath: string) => {
    if (!fs.existsSync(filePath)) return;
    files.push({ label, text: fs.readFileSync(filePath, 'utf8') });
  };

  addFile('AGENTS.md', path.join(ROOT, 'AGENTS.md'));
  addFile('~/.claude/CLAUDE.md', path.join(os.homedir(), '.claude', 'CLAUDE.md'));
  addFile('town/BOOT.md', path.join(ROOT, 'town', 'BOOT.md'));
  for (const role of [...roleNames].sort()) {
    const lines = readTownBootLines(ROOT, role);
    files.push({ label: `boot-lines:${role}`, text: lines.join('\n') + '\n' });
    addFile(`town/roles/${role}.md`, path.join(ROOT, 'town', 'roles', `${role}.md`));
  }
  addFile('town/MISTAKES.md', path.join(ROOT, 'town', 'MISTAKES.md'));
  const templatesDir = path.join(ROOT, 'configs', 'herdr-core', 'templates');
  for (const role of [...roleNames].sort()) {
    const templatePath = path.join(templatesDir, `${role}.md`);
    if (fs.existsSync(templatePath)) addFile(`configs/herdr-core/templates/${role}.md`, templatePath);
  }
  addFile('skills/token-economy/SKILL.md', path.join(ROOT, 'skills', 'token-economy', 'SKILL.md'));

  // shortcut: chars/4 estimate, swap for tokenizer if precision needed
  const rows = files.map((f) => {
    const chars = f.text.length;
    const estTokens = Math.ceil(chars / 4);
    return { label: f.label, chars, estTokens };
  });
  const totalChars = rows.reduce((s, r) => s + r.chars, 0);
  const totalEstTokens = rows.reduce((s, r) => s + r.estTokens, 0);

  const sharedLabels = new Set(['AGENTS.md', '~/.claude/CLAUDE.md', 'town/BOOT.md', 'town/MISTAKES.md', 'skills/token-economy/SKILL.md']);
  const sharedEstTokens = rows.filter((r) => sharedLabels.has(r.label)).reduce((s, r) => s + r.estTokens, 0);
  const perRole: Record<string, number> = {};
  for (const role of [...roleNames].sort()) {
    const roleSpecific = rows
      .filter((r) => r.label === `boot-lines:${role}` || r.label === `town/roles/${role}.md` || r.label === `configs/herdr-core/templates/${role}.md`)
      .reduce((s, r) => s + r.estTokens, 0);
    perRole[role] = sharedEstTokens + roleSpecific;
  }
  const maxRoleEstTokens = Math.max(0, ...Object.values(perRole));

  if (jsonOutput) {
    console.log(JSON.stringify({ totalChars, totalEstTokens, maxRoleEstTokens, perRole, estimate: 'chars/4', files: rows }, null, 2));
  } else {
    const labelWidth = Math.max('FILE'.length, ...rows.map((r) => r.label.length));
    console.log(`${'FILE'.padEnd(labelWidth)}  CHARS   EST_TOKENS`);
    for (const r of rows) {
      console.log(`${r.label.padEnd(labelWidth)}  ${String(r.chars).padStart(5)}   ${String(r.estTokens).padStart(10)}`);
    }
    console.log(`${'TOTAL (all roles)'.padEnd(labelWidth)}  ${String(totalChars).padStart(5)}   ${String(totalEstTokens).padStart(10)}`);
    console.log(`MAX_PER_ROLE=${maxRoleEstTokens} (${Object.entries(perRole).map(([r, t]) => `${r}:${t}`).join(', ')})`);
    console.log('estimate: chars/4 (shortcut: chars/4 estimate, swap for tokenizer if precision needed)');
  }
  process.exit(0);
}

// ── Helpers ───────────────────────────────────────────────────────────────

function checkCoreClis(names: string[]): Record<string, Check> {
  const results: Record<string, Check> = {};
  for (const name of names) {
    const resolvedPath = resolveHarnessCommand(name);
    const installHint = resolvedPath ? undefined : getInstallHint(name);
    results[name] = {
      name,
      state: resolvedPath ? 'pass' : 'fail',
      path: resolvedPath,
      detail: resolvedPath ? `${resolvedPath} (required)` : 'not found in PATH (required)',
      ...(installHint ? { installHint } : {}),
    };
  }
  return results;
}

function checkOptionalClis(names: string[], declined: string[]): Record<string, Check> {
  const results: Record<string, Check> = {};
  for (const name of names) {
    if (declined.includes(name)) {
      results[name] = { name, state: 'not-run', path: null, detail: `${name} check declined by user` };
      continue;
    }
    const resolvedPath = resolveHarnessCommand(name);
    const installHint = resolvedPath ? undefined : getInstallHint(name);
    results[name] = {
      name,
      state: resolvedPath ? 'pass' : 'warn',
      path: resolvedPath,
      detail: resolvedPath
        ? `${resolvedPath} (optional / harness-dependent)`
        : `${name} not found in PATH (optional - required if opencode or npm-based MCPs are enabled)`,
      ...(installHint ? { installHint } : {}),
    };
  }
  return results;
}

async function checkNvidiaProxy(localCfg: any, declined: string[]): Promise<Check> {
  if (declined.includes('nvidia-proxy')) {
    return { name: 'nvidia-proxy', state: 'not-run', detail: 'nvidia-proxy check declined by user' };
  }
  const proxyEnabled = localCfg.integrations?.nvidiaProxy?.enabled !== false;
  if (!proxyEnabled) {
    return { name: 'nvidia-proxy', state: 'warn', detail: 'disabled in .personal/local.config.json' };
  }
  const proxyPort = process.env.NVIDIA_PROXY_PORT || '4000';
  const proxyUrl = localCfg.integrations?.nvidiaProxy?.url ?? `http://127.0.0.1:${proxyPort}/v1/models`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(proxyUrl, { signal: controller.signal });
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { data?: unknown[] };
      const modelCount = Array.isArray(data.data) ? data.data.length : 'unknown';
      return { name: 'nvidia-proxy', state: 'pass', detail: `responding at ${proxyUrl} (${modelCount} models)` };
    }
    return { name: 'nvidia-proxy', state: 'warn', detail: `HTTP ${res.status} at ${proxyUrl}` };
  } catch (err: any) {
    return { name: 'nvidia-proxy', state: 'fail', detail: `unreachable at ${proxyUrl}: ${err?.message ?? String(err)}` };
  }
}

function checkRtkIntegration(rtkCfg: any, declined: string[]): Check {
  const enabled = rtkCfg?.enabled !== false;
  if (declined.includes('rtk')) {
    return { name: 'rtk', state: 'not-run', enabled, integrationState: 'DECLINED', detail: 'rtk check declined by user' };
  }
  if (!enabled) {
    return {
      name: 'rtk', state: 'warn', enabled: false, detected: false, integrationState: 'DISABLED',
      detail: 'disabled in .personal/local.config.json (native commands; no compression)',
    };
  }

  const rtkPath = resolveCommand('rtk');
  if (!rtkPath) {
    const installHint = getInstallHint('rtk');
    return {
      name: 'rtk', state: 'warn', enabled: true, detected: false, integrationState: 'MISSING', path: null,
      detail: 'not found in PATH (optional; native commands used)',
      ...(installHint ? { installHint } : {}),
    };
  }

  let res = spawnSync(rtkPath, ['--version'], { encoding: 'utf8', timeout: 8000 });
  if (res.error || res.status !== 0) {
    res = spawnSync(rtkPath, ['--version'], { encoding: 'utf8', timeout: 8000 });
  }
  const version = (res.stdout || '').split(/\r?\n/).map((line: string) => line.trim()).find(Boolean) || null;
  if (res.error || res.status !== 0 || !version) {
    return {
      name: 'rtk', state: 'warn', enabled: true, detected: true, integrationState: 'DEGRADED', path: rtkPath, version: null,
      detail: `${rtkPath} found but "rtk --version" failed (optional; native commands used)`,
    };
  }

  return {
    name: 'rtk', state: 'pass', enabled: true, detected: true, integrationState: 'READY', path: rtkPath, version,
    detail: `${version} at ${rtkPath} (optional command-output compression)`,
  };
}

function checkHarnesses(names: string[], roles: any, declined: string[]): Record<string, Check> {
  const results: Record<string, Check> = {};
  for (const name of names) {
    if (declined.includes(name)) {
      results[name] = { name, state: 'not-run', path: null, role: null, roles: [], detail: `${name} check declined by user` };
      continue;
    }
    const resolvedPath = resolveHarnessCommand(name);
    const assignedRoles = normalizeRoles(roles[name]);
    const roleTag = assignedRoles.length ? `role=${assignedRoles.join('+')}` : 'unassigned';
    const installHint = resolvedPath ? undefined : getInstallHint(name);
    results[name] = {
      name,
      state: resolvedPath ? 'pass' : 'warn',
      path: resolvedPath,
      role: assignedRoles[0] ?? null,
      roles: assignedRoles,
      detail: resolvedPath ? `${resolvedPath} (${roleTag})` : `not found in PATH (${roleTag})`,
      ...(installHint ? { installHint } : {}),
    };
  }
  return results;
}

function checkDotEnv(dotEnv: any): Check {
  if (!dotEnv.exists) return { name: '.env (AI_TOWN_ROOT)', state: 'fail', detail: '.env not found (run bun scripts/cli/bootstrap.ts)' };
  const envVal = dotEnv.values.AI_TOWN_ROOT;
  if (!envVal) return { name: '.env (AI_TOWN_ROOT)', state: 'fail', detail: 'AI_TOWN_ROOT not set in .env' };
  if (normalizePathForCompare(envVal) !== normalizePathForCompare(ROOT)) {
    return { name: '.env (AI_TOWN_ROOT)', state: 'fail', detail: 'AI_TOWN_ROOT in .env does not match expected root' };
  }
  return { name: '.env (AI_TOWN_ROOT)', state: 'pass', detail: 'AI_TOWN_ROOT matches expected (.env)' };
}

function checkLocalConfig(localCfg: any): Check {
  if (!localCfg.exists) return { name: '.personal/local.config.json', state: 'fail', detail: '.personal/local.config.json not found' };
  if (!localCfg.valid) return { name: '.personal/local.config.json', state: 'fail', detail: 'invalid JSON or missing projectsRoot' };
  return { name: '.personal/local.config.json', state: 'pass', detail: `projectsRoot=${localCfg.projectsRoot}` };
}

function checkInstalledHarnesses(availableAgents: string[]): Check {
  if (availableAgents.length === 0) {
    return { name: 'installed harnesses', state: 'fail', detail: `no supported harness found in PATH (need >= 1 of: ${SUPPORTED_HARNESSES.join(', ')})` };
  }
  return { name: 'installed harnesses', state: 'pass', detail: `${availableAgents.length} available: ${availableAgents.join(', ')}` };
}

function checkRolesConfig(localCfg: any, harnesses: Record<string, Check>): Check {
  const entries = Object.entries(localCfg.roles || {})
    .map(([agent, role]) => [agent, normalizeRoles(role)] as const)
    .filter(([, parsed]) => parsed.length > 0);
  if (entries.length === 0) {
    return { name: 'master & roles', state: 'pass', detail: 'dynamic per-session roles (harnesses start unassigned)' };
  }
  const masterAgents = findMasterAgents(localCfg.roles);
  if (masterAgents.length === 0) return { name: 'master & roles', state: 'fail', detail: 'roles configured, but no harness is assigned "master"' };
  const installedMasters = masterAgents.filter((agent) => !harnesses[agent] || harnesses[agent].state === 'pass');
  if (installedMasters.length === 0) {
    return { name: 'master & roles', state: 'fail', detail: `assigned master(s) (${masterAgents.join(', ')}) not installed on this machine` };
  }
  const summary = entries.map(([agent, parsed]) => `${agent}=${parsed.join('+')}`).join(', ');
  if (masterAgents.length > 1) {
    return {
      name: 'master & roles',
      state: 'warn',
      detail: `${summary} (warning: multiple masters [${masterAgents.join(', ')}]; coordination assumes one Master pane)`,
    };
  }
  return { name: 'master & roles', state: 'pass', detail: summary };
  }

function checkHarnessCoverage(localCfg: any): Check {
  const enabled = localCfg.agents?.enabled ?? [];
  const gaps = enabled.filter((agent: string) => !SYNCED_HARNESSES.has(agent));
  if (gaps.length === 0) {
    return {
      name: 'harness config coverage',
      state: 'pass',
      detail: `all ${enabled.length} enabled harnesses have synced configs`,
    };
  }
  return {
    name: 'harness config coverage',
    state: 'warn',
    detail: `enabled harnesses without a synced config/hook: ${gaps.join(', ')}`,
  };
}

function hookInstalled(agent: string): boolean {
  const home = os.homedir();
  let file: string | null = null;
  switch (agent) {
    case 'opencode':
      file = path.join(home, '.config', 'opencode', 'plugins', 'ai-town-guardrails.js');
      break;
    case 'kilo':
      file = path.join(home, '.config', 'kilo', 'plugin', 'ai-town-guardrails.js');
      break;
    case 'claude':
      file = path.join(home, '.claude', 'settings.json');
      break;
    case 'hermes':
      file = path.join(home, '.hermes', 'config.yaml');
      break;
    case 'cline':
      file = path.join(home, '.cline', 'hooks', 'PreToolUse');
      break;
    case 'agy':
      file = path.join(home, '.gemini', 'config', 'hooks.json');
      break;
    case 'pi':
      file = path.join(home, '.pi', 'agent', 'extensions', 'ai-town-guard.ts');
      break;
    default:
      return false;
  }
  if (!file || !fs.existsSync(file)) return false;
    if (agent === 'opencode' || agent === 'kilo') {
      // Sync --check validates the generated plugin content; existence here is enough.
      return fs.statSync(file).size > 0;
    }

    const raw = fs.readFileSync(file, 'utf8');
  if (agent === 'claude') {
    try {
      const settings = JSON.parse(raw);
      return ((settings.hooks?.PreToolUse ?? []) as any[]).some((entry) =>
        (entry.hooks ?? []).some((hook: any) => /guard\.ts/.test(String(hook.command ?? ''))),
      );
    } catch {
      return false;
    }
  }
  if (agent === 'hermes') {
    return /guard\.ts/.test(raw) && /pre-tool/.test(raw) && /--format hermes/.test(raw);
  }
  if (agent === 'agy') {
    try {
      const hooks = JSON.parse(raw);
      return Object.values(hooks as Record<string, any>).some((entry) =>
        Array.isArray(entry?.PreToolUse) &&
        entry.PreToolUse.some((matcher: any) =>
          (matcher.hooks ?? []).some((hook: any) => /guard\.ts/.test(String(hook.command ?? ''))),
        ),
      );
    } catch {
      return false;
    }
  }
  return /Memory Write-Gate|ai-town-guardrails|guard\.ts/.test(raw);
}

function checkHookCoverage(localCfg: any): Check {
  const enabled = localCfg.agents?.enabled ?? [];
  const missing = enabled.filter((agent: string) => !TOOL_HOOK_HARNESSES.has(agent) || !hookInstalled(agent));
  if (missing.length === 0) {
    return {
      name: 'tool hook coverage',
      state: 'pass',
      detail: `all ${enabled.length} enabled harnesses have active tool hooks`,
    };
  }
  return {
    name: 'tool hook coverage',
    state: 'warn',
    detail: `enabled harnesses without active tool hooks (prompt-only or not synced): ${missing.join(', ')}`,
  };
}

function checkSkillsJunction(): Check {
  const linkPath = path.join(ROOT, '.agents', 'skills');
  const targetPath = path.join(ROOT, 'skills');
  try {
    const stat = fs.lstatSync(linkPath);
    if (!stat.isSymbolicLink()) return { name: '.agents/skills junction', state: 'fail', detail: `${linkPath} is not a junction/symlink` };
    const resolved = fs.realpathSync(linkPath);
    if (normalizePathForCompare(resolved) !== normalizePathForCompare(targetPath)) {
      return { name: '.agents/skills junction', state: 'fail', detail: `points to ${resolved} (expected ${targetPath})` };
    }
    return { name: '.agents/skills junction', state: 'pass', detail: `${linkPath} -> ${targetPath}` };
  } catch (err) {
    if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { name: '.agents/skills junction', state: 'fail', detail: `${linkPath} not found` };
    }
    return { name: '.agents/skills junction', state: 'fail', detail: `broken junction at ${linkPath}` };
  }
}

function checkSyncConfigs(): { check: Check; syncResult: { ok: boolean; errorLines: string[] } } {
  const issues: string[] = [];
  let ok = false;
  try {
    const res = syncConfigs({
      root: ROOT,
      homeDir: os.homedir(),
      checkOnly: true,
      log: () => {},
      error: (msg: string) => {
        const trimmed = String(msg).trim();
        if (trimmed) issues.push(trimmed);
      },
    });
    ok = res.ok;
  } catch (err: any) {
    ok = false;
    issues.push(err?.message || String(err));
  }
  const check: Check = ok
    ? { name: 'sync-configs --check', state: 'pass', detail: 'all installed harness configs in sync' }
    : { name: 'sync-configs --check', state: 'fail', detail: issues.length ? issues.join('; ') : 'config drift detected' };
  return { check, syncResult: { ok, errorLines: issues } };
}

function checkMemoryDb(): { check: Check; strayDbs: StrayDbFinding[] } {
  // 4cd430d moved the canonical DB to AI_TOWN_HOME/memory/db; follow the same
  // resolution as mcp/mcp.json instead of hardcoding the legacy repo path.
  const canonical = path.join(getHomeDir(ROOT), 'memory', 'db');
  if (!fs.existsSync(canonical)) {
    return { check: { name: 'memory/agent-memory-db', state: 'fail', detail: `${canonical} not found` }, strayDbs: [] };
  }
  const harnessConfigs = [
    path.join(os.homedir(), '.config', 'opencode', 'opencode.json'),
    path.join(os.homedir(), '.config', 'kilo', 'kilo.jsonc'),
    path.join(os.homedir(), '.pi', 'agent', 'mcp.json'),
    path.join(os.homedir(), '.hermes', 'mcp.json'),
    path.join(os.homedir(), '.hermes', 'config.yaml'),
    path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json'),
    path.join(os.homedir(), '.kiro', 'settings', 'mcp.json'),
  ];
  const drifts: string[] = [];
  for (const cfg of harnessConfigs) {
    if (!fs.existsSync(cfg)) continue;
    const raw = fs.readFileSync(cfg, 'utf8');
    const match =
      raw.match(/"MEMORY_DB_PATH"\s*:\s*"([^"]+)"/) ??
      raw.match(/^\s*MEMORY_DB_PATH\s*:\s*"([^"]+)"/m);
    if (!match?.[1]) continue;
    const configured = match[1].replace(/\\\\/g, '\\');
    if (normalizePathForCompare(configured) !== normalizePathForCompare(canonical)) drifts.push(`${cfg} -> ${configured}`);
  }
  const stray = findStrayAgentMemoryDbs(ROOT);
  if (drifts.length || stray.length) {
    const parts: string[] = [];
    if (drifts.length) parts.push(`harness memory DB drift: ${drifts.join('; ')}`);
    if (stray.length) parts.push(`stray agent-memory-db: ${stray.map((s) => s.path).join('; ')}`);
    return { check: { name: 'memory/agent-memory-db', state: 'fail', detail: parts.join(' | ') }, strayDbs: stray };
  }
  return { check: { name: 'memory/agent-memory-db', state: 'pass', detail: canonical }, strayDbs: stray };
}

function checkPreflightConflicts(
  declined: string[],
  precomputed: {
    syncResult: { ok: boolean; errorLines: string[] };
    strayDbs: StrayDbFinding[];
    staleMemory?: FreshnessResult[];
    manifestReport?: ManifestCheckReport;
  },
): Check {
  if (declined.includes('preflight conflicts')) return { name: 'preflight conflicts', state: 'not-run', detail: 'preflight conflicts check declined by user' };
  try {
    const report = scanConflicts({
      root: ROOT,
      homeDir: os.homedir(),
      precomputed,
    });
    if (report.ok) return { name: 'preflight conflicts', state: 'pass', detail: 'no conflicts detected' };
    const preview = report.conflicts.slice(0, 3).map((c) => c.message || c.type || 'conflict').join('; ');
    return { name: 'preflight conflicts', state: 'warn', detail: `${report.conflicts.length} conflict(s)${preview ? `: ${preview}` : ''}` };
  } catch (err: any) {
    const detail = String(err?.message || err || 'scan-conflicts failed').trim().slice(0, 300);
    return { name: 'preflight conflicts', state: 'warn', detail: detail || 'scan-conflicts failed' };
  }
}

function checkManagedManifest(declined: string[]): { check: Check; manifestReport?: ManifestCheckReport } {
  if (declined.includes('managed manifest')) return { check: { name: 'managed manifest', state: 'not-run', detail: 'managed manifest check declined by user' } };
  const manifestPath = path.join(ROOT, 'temp', 'manifest.system.json');
  const report = checkManifest(ROOT, manifestPath);
  if (!report.manifestFound) {
    return { check: { name: 'managed manifest', state: 'warn', detail: `no manifest at ${manifestPath} (run: bun scripts/cli/manifest.ts --write temp/manifest.system.json)` }, manifestReport: report };
  }
  if (report.ok) return { check: { name: 'managed manifest', state: 'pass', detail: `${report.summary.manifestFiles} managed files match manifest` }, manifestReport: report };
  const preview = report.drifts.slice(0, 3).map((d) => `${d.type}:${d.path}`).join('; ');
  return { check: { name: 'managed manifest', state: 'warn', detail: `${report.drifts.length} drift(s)${preview ? `: ${preview}` : ''}` }, manifestReport: report };
}

function checkEventLogHealth(declined: string[]): Check {
  if (declined.includes('event log')) return { name: 'event log', state: 'not-run', detail: 'event log check declined by user' };
  const report = checkEventLog(ROOT);
  if (!report.exists) return { name: 'event log', state: 'pass', detail: report.detail };
  if (report.corruptLines > 0 || report.oversize) return { name: 'event log', state: 'warn', detail: report.detail };
  if (report.stale) return { name: 'event log', state: 'warn', detail: report.detail };
  return { name: 'event log', state: 'pass', detail: report.detail };
}

function checkMemoryFreshness(declined: string[]): { check: Check; staleMemory?: FreshnessResult[] } {
  if (declined.includes('memory freshness')) return { check: { name: 'memory freshness', state: 'not-run', detail: 'memory freshness check declined by user' } };
  const stale = scanMemoryFreshness(ROOT, localCfg.userPrefsDir);
  if (stale.length) {
    const preview = stale.slice(0, 3).map((r) => `${path.relative(ROOT, r.path)} (${r.daysSinceUpdate}d>${r.staleAfterDays}d)`);
    return { check: { name: 'memory freshness', state: 'warn', detail: `${stale.length} stale: ${preview.join('; ')}${stale.length > 3 ? `; +${stale.length - 3} more` : ''}` }, staleMemory: stale };
  }
  return { check: { name: 'memory freshness', state: 'pass', detail: 'no stale memory files' }, staleMemory: stale };
}

function checkTownLeaks(declined: string[]): Check {
  if (declined.includes('town leaks')) return { name: 'town leaks', state: 'not-run', detail: 'town leaks check declined by user' };
  try {
    const result = runLeakCheck({ root: ROOT });
    if (result.ok) {
      const warn = result.warnings.length ? `; WARN: ${result.warnings[0]}` : '';
      return { name: 'town leaks', state: 'pass', detail: `no leaks (${result.filesScanned} files, ${result.denylistTerms} denylist terms)${warn}` };
    }
    const preview = result.hits.slice(0, 3).map((h) => `${h.file}:${h.line}:${h.term}`).join('; ');
    return { name: 'town leaks', state: 'fail', detail: `${result.hits.length} leak(s): ${preview}${result.hits.length > 3 ? `; +${result.hits.length - 3} more` : ''}` };
  } catch (err: any) {
    const detail = String(err?.message || err || 'leak-check failed').trim().slice(0, 300);
    return { name: 'town leaks', state: 'warn', detail: detail || 'leak-check failed' };
  }
}

/** ruleDuplicates: each rule must live in one instruction file (town/RULES.md is the single source). */
function checkRuleDuplicates(declined: string[]): Check {
  const name = 'rule duplicates';
  if (declined.includes(name)) return { name, state: 'not-run', detail: 'rule duplicates check declined by user' };
  const dups = findRuleDuplicates(ROOT);
  if (dups.length === 0) return { name, state: 'pass', detail: 'each instruction bullet appears in one file' };
  const preview = dups.slice(0, 3).map((d) => `"${d.text.slice(0, 50)}" in ${d.files.join(', ')}`).join('; ');
  return { name, state: 'warn', detail: `${dups.length} duplicated bullet(s): ${preview}${dups.length > 3 ? `; +${dups.length - 3} more` : ''}` };
}

/** Guardrail 15 caps (AGENTS.md, town/BOOT|RULES|MISTAKES, role cards, harness entries). Not declinable. */
function checkInstructionCaps(): Check {
  const over = findCapViolations(ROOT);
  if (over.length === 0) return { name: 'instruction caps', state: 'pass', detail: 'all guardrail 15 caps met' };
  return { name: 'instruction caps', state: 'fail', detail: `${over.length} over cap: ${over.slice(0, 3).join('; ')}` };
}

/** Plugin skill SKILL.md size warnings (Wave 1: warn only, no fail). */
function checkPluginSkillCaps(): Check {
  const base = path.join(ROOT, 'plugins');
  if (!fs.existsSync(base)) return { name: 'plugin skill caps', state: 'pass', detail: 'no plugins/ dir' };
  const over: string[] = [];
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (ent.isFile() && ent.name === 'SKILL.md' && abs.split(path.sep).includes('skills')) {
        const bytes = fs.statSync(abs).size;
        if (bytes > 8 * 1024) over.push(`${path.relative(ROOT, abs).replace(/\\/g, '/')} ${bytes}B>8192`);
      }
    }
  };
  walk(base);
  if (over.length === 0) return { name: 'plugin skill caps', state: 'pass', detail: 'all plugin skills <= 8 KB' };
  return { name: 'plugin skill caps', state: 'warn', detail: `${over.length} plugin skill(s) over 8 KB (warn only): ${over.slice(0, 3).join('; ')}` };
}

function checkTownLoopState(): Check {
  const tempDir = path.join(ROOT, 'temp');
  const corruptFiles = fs.existsSync(tempDir)
    ? fs.readdirSync(tempDir).filter((name) => /\.corrupt\./.test(name))
    : [];
  if (corruptFiles.length > 0) {
    return {
      name: 'town loop state',
      state: 'warn',
      detail: `${corruptFiles.length} quarantined state file(s): ${corruptFiles.slice(0, 3).join(', ')}`,
    };
  }
  const summary = summarizeState(ROOT);
  const staleRunning = summary.running.filter((t) => {
    const ref = Date.parse(t.heartbeatAt || t.updatedAt || t.createdAt);
    return Number.isFinite(ref) && Date.now() - ref > 30 * 60 * 1000;
  });
  if (staleRunning.length > 0 || summary.assistRequested.length > 0) {
    const parts: string[] = [];
    if (staleRunning.length > 0) parts.push(`${staleRunning.length} stale running task(s)`);
    if (summary.assistRequested.length > 0) parts.push(`${summary.assistRequested.length} awaiting ASSIST`);
    return { name: 'town loop state', state: 'warn', detail: `${parts.join('; ')} (run: bun scripts/cli/town-loop.ts reconcile)` };
  }
  return {
    name: 'town loop state',
    state: 'pass',
    detail: summary.total ? `${summary.total} tracked (${summary.running.length} running, ${summary.done.length} done)` : 'clean (no active tasks)',
  };
}

function checkTone(state: Check['state']): Tone {
  if (state === 'pass') return 'ok';
  if (state === 'warn') return 'warn';
  if (state === 'fail') return 'err';
  return 'info';
}

function printSection(title: string, entries: Record<string, Check>) {
  console.log(`\n${emphasis(title)}`);
  const rows = Object.entries(entries).map(([name, info]) => [
    statusPill(legacyStatus(info), checkTone(info.state)),
    name,
    info.state === 'pass' ? dim(info.detail) : info.detail,
  ]);
  console.log(table(['Status', 'Check', 'Detail'], rows, { theme: DEFAULT_THEME, maxWidth: 100 }));
}

// ── fix-temp: expire stale temp files ──────────────────────────────────────

/** Known system files that live directly at the temp root and must never be expired. */
const TEMP_SYSTEM_ROOT_FILES = new Set([
  'events.jsonl',
  'manifest.system.json',
  'device-status.json',
  'spawn-ledger.json',
  'doctor-output.json',
  'context-manifest.json',
  'town-state.json',
]);

function isTempSkipTarget(relPath: string): boolean {
  const base = path.basename(relPath);
  if (TEMP_SYSTEM_ROOT_FILES.has(base)) return true;
  const parts = relPath.split(/[\\/]/);
  if (parts[0] === 'guard') return true;
  return false;
}

/** Expire stale files under temp/: 14 days general, 30 days under reports/.
 * Skips system root files and temp/guard/*. Returns deletion summary. */
export function fixTempDir(root: string, dryRun = false): { deleted: number; kept: number; scanned: number } {
  const tempDir = resolveStateReadPath(root, 'temp', 'temp');
  let deleted = 0;
  let kept = 0;
  let scanned = 0;
  if (!fs.existsSync(tempDir)) return { deleted: 0, kept: 0, scanned: 0 };
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(tempDir, full);
      if (isTempSkipTarget(rel)) { kept++; continue; }
      if (ent.isDirectory()) { walk(full); continue; }
      scanned++;
      let ageDays = 0;
      try { ageDays = (Date.now() - fs.statSync(full).mtimeMs) / (24 * 3600 * 1000); } catch { kept++; continue; }
      const parts = rel.split(/[\\/]/);
      const underReports = parts.includes('reports');
      const maxAge = underReports ? 30 : 14;
      if (ageDays > maxAge) {
        if (!dryRun) { try { fs.rmSync(full, { force: true }); } catch { kept++; continue; } }
        deleted++;
      } else {
        kept++;
      }
    }
  };
  walk(tempDir);
  return { deleted, kept, scanned };
}
// ── Decline / Undecline command ───────────────────────────────────────────

export async function runDeclineCommand(opts: {
  args: string[];
  declineIdx: number;
  undeclineIdx: number;
  root?: string;
}) {
  const { args, declineIdx, undeclineIdx, root = ROOT } = opts;
  const localCfg = loadLocalConfig(root);
  const configPath = localCfg.configPath;

  let raw: any;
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
    const blocked = names.filter((n) => REQUIRED_DECLINE_GUARD.has(n));
    if (blocked.length) {
      console.error(`[doctor] Cannot decline required check(s): ${blocked.join(', ')}`);
      process.exit(2);
    }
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

  atomicWriteJson(configPath, raw);
  console.log(`[doctor] Wrote updated config to ${configPath}`);
}

// ── Main doctor run ───────────────────────────────────────────────────────

const dotEnv = parseEnvFile(ROOT);
const localCfg = loadLocalConfig(ROOT);
const declined = localCfg.doctor?.declined ?? [];

const coreClis = checkCoreClis(CORE_CLIS);
const optionalClis = checkOptionalClis(OPTIONAL_CLIS, declined);
const harnesses = checkHarnesses(SUPPORTED_HARNESSES, localCfg.roles, declined);
const availableAgents = Object.entries(harnesses).filter(([, i]) => i.state === 'pass').map(([n]) => n);
const unavailableAgents = Object.entries(harnesses).filter(([, i]) => i.state !== 'pass').map(([n]) => n);

const herdrAdapter = createRuntimeAdapter({ root: ROOT, config: localCfg });
const herdrProbe = await herdrAdapter.probe();
const contextProvider = createContextProvider({ root: ROOT });
const prefsDetect: any = contextProvider.detect ? contextProvider.detect() : { rootPath: null, provider: 'native', filesFound: [] };

const syncCheck = checkSyncConfigs();
const memoryDbCheck = checkMemoryDb();
const freshnessCheck = checkMemoryFreshness(declined);
const manifestCheck = checkManagedManifest(declined);

const setup: Record<string, Check> = {
  '.env (AI_TOWN_ROOT)': checkDotEnv(dotEnv),
  '.personal/local.config.json': checkLocalConfig(localCfg),
  'installed harnesses': checkInstalledHarnesses(availableAgents),
  'master & roles': checkRolesConfig(localCfg, harnesses),
  'harness config coverage': checkHarnessCoverage(localCfg),
  'tool hook coverage': checkHookCoverage(localCfg),
  '.agents/skills junction': checkSkillsJunction(),
  'sync-configs --check': syncCheck.check,
  'memory/agent-memory-db': memoryDbCheck.check,
  'memory freshness': freshnessCheck.check,
  'town leaks': checkTownLeaks(declined),
  'rule duplicates': checkRuleDuplicates(declined),
  'instruction caps': checkInstructionCaps(),
  'plugin skill caps': checkPluginSkillCaps(),
  'preflight conflicts': checkPreflightConflicts(declined, {
    syncResult: syncCheck.syncResult,
    strayDbs: memoryDbCheck.strayDbs,
    ...(freshnessCheck.staleMemory !== undefined ? { staleMemory: freshnessCheck.staleMemory } : {}),
    ...(manifestCheck.manifestReport !== undefined ? { manifestReport: manifestCheck.manifestReport } : {}),
  }),
  'managed manifest': manifestCheck.check,
  'event log': checkEventLogHealth(declined),
  'town loop state': checkTownLoopState(),
};

const hcInstallHint = herdrProbe.state === 'MISSING' ? getInstallHint('hc') : undefined;
const herdrReady = herdrProbe.state === 'READY';
const hcCheck: Check = {
  name: 'hc',
  state: herdrReady ? 'pass' : 'fail',
  runtime: herdrProbe.runtime,
  detail: herdrProbe.reason
    ? `hc ${herdrProbe.state}: ${herdrProbe.reason} — Herdr is required for town operation`
    : herdrReady
      ? `hc READY (${herdrProbe.runtime})`
      : `hc ${herdrProbe.state} — Herdr is required for town operation`,
  ...(hcInstallHint ? { installHint: hcInstallHint } : {}),
};

const rtkCheck = checkRtkIntegration(localCfg.integrations?.rtk, declined);
const nvidiaProxyCheck = await checkNvidiaProxy(localCfg, declined);

// ── Output ────────────────────────────────────────────────────────────────

const missingCoreClis = Object.entries(coreClis).filter(([, i]) => i.state !== 'pass').map(([n]) => n);
const masterAgents = findMasterAgents(localCfg.roles);
const masterAgent = masterAgents[0] ?? null;
const rolesState = setup['master & roles']?.state;
const rolesConfigured = rolesState === 'pass' || rolesState === 'warn';
const requiredReady = missingCoreClis.length === 0 && availableAgents.length > 0 && herdrReady;

const legacySetup = Object.fromEntries(Object.entries(setup).map(([k, v]) => [k, { ...v, status: legacyStatus(v) }]));
const legacyCore = Object.fromEntries(Object.entries(coreClis).map(([k, v]) => [k, { ...v, status: legacyStatus(v) }]));
const legacyOptional = Object.fromEntries(Object.entries(optionalClis).map(([k, v]) => [k, { ...v, status: legacyStatus(v) }]));
const legacyHarnesses = Object.fromEntries(Object.entries(harnesses).map(([k, v]) => [k, { ...v, status: legacyStatus(v) }]));
const checks = [
  ...Object.values(coreClis), ...Object.values(optionalClis), ...Object.values(harnesses), hcCheck, rtkCheck, nvidiaProxyCheck, ...Object.values(setup),
];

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
      ready: herdrReady,
    },
  nvidiaProxy: {
    state: nvidiaProxyCheck.state,
    detail: nvidiaProxyCheck.detail,
  },
  rtk: {
    state: rtkCheck.integrationState ?? null,
    enabled: rtkCheck.enabled ?? null,
    detected: rtkCheck.detected ?? null,
    path: rtkCheck.path ?? null,
    version: rtkCheck.version ?? null,
    detail: rtkCheck.detail,
  },
  preferences: {
    dir: prefsDetect.prefsDir ?? prefsDetect.rootPath ?? null,
    provider: prefsDetect.provider ?? 'native',
    filesFound: prefsDetect.filesFound ?? [],
  },
  checks,
  coreClis: Object.fromEntries(Object.entries(legacyCore).map(([k, v]: any) => [k, { status: v.status, state: v.state, path: v.path, detail: v.detail }])),
  optionalClis: Object.fromEntries(Object.entries(legacyOptional).map(([k, v]: any) => [k, { status: v.status, state: v.state, path: v.path, detail: v.detail }])),
  agents: Object.fromEntries(Object.entries(legacyHarnesses).map(([k, v]: any) => [k, { status: v.status, state: v.state, role: v.role, roles: v.roles ?? [], path: v.path, detail: v.detail }])),
  availableAgents,
  unavailableAgents,
  setup: legacySetup,
};

const statusPath = path.join(ROOT, 'temp', 'device-status.json');
atomicWriteJson(statusPath, statusPayload);

if (jsonOutput) {
  console.log(JSON.stringify(statusPayload, null, 2));
} else {
  console.log(banner('AI TOWN DOCTOR', { subtitle: ROOT, style: 'slim', theme: DEFAULT_THEME, width: 88 }));
  printSection('Core CLIs (Required: bun, git)', coreClis);
  printSection('Optional CLIs (node, npx)', optionalClis);
  printSection('Supported Harnesses', harnesses);
  printSection('Integrations', { hc: hcCheck, rtk: rtkCheck, 'nvidia-proxy': nvidiaProxyCheck });
  printSection('Setup', setup);

  const missingHints = checks.filter((c) => typeof c.installHint === 'string' && c.installHint.length > 0);
  if (missingHints.length > 0) {
    console.log('');
    console.log(
          card(
            'Install Missing Tools (docs/INSTALLATION.md)',
            missingHints.map((item) => `${item.name}: ${item.installHint}`),
            { theme: DEFAULT_THEME, width: 88, badge: { text: `${missingHints.length} MISSING`, tone: 'warn' } },
          ),
        );
  }
  if (declined.length > 0) {
    console.log(`\n${statusPill('DECLINED', 'info')} ${declined.join(', ')} (restore: bun scripts/cli/doctor.ts --undecline <name>)`);
  }
  console.log(`\n${statusPill(requiredReady ? 'READY' : 'ACTION NEEDED', requiredReady ? 'ok' : 'warn')} Wrote device status to ${statusPath}`);
}

if (strictMode && checks.some((c) => c.state === 'fail')) {
  process.exit(1);
}
