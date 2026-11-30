#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import {
  atomicWriteJson,
  atomicWriteText,
  DEFAULT_AGENTS,
  DEFAULT_PERSONALIZATION,
  findMasterAgent,
  getRootDir,
  getUserPrefsDir,
  isMasterRole,
  loadLocalConfig,
  normalizePathForCompare,
  parseEnvFile,
  REQUIRED_DIRS,
  resolveCommand,
  resolveUserPath,
  SUPPORTED_HARNESSES,
  upsertEnvFile,
  WORKER_ROLES,
} from './common.js';
import { scanConflicts } from './scan-conflicts.js';

const ROOT = getRootDir(import.meta.url);

function parseArgs(argv: any) {
  const opts: {
    projectsRoot: string | null;
    master: string | null;
    roleOverrides: Record<string, string>;
    configure: boolean;
    nonInteractive: boolean;
    dryRun: boolean;
    skipPreferences: boolean;
  } = {
    projectsRoot: null,
    master: null,
    roleOverrides: {},
    configure: false,
    nonInteractive: false,
    dryRun: false,
    skipPreferences: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--configure' || arg === '--reconfigure') {
      opts.configure = true;
    } else if (arg === '--yes' || arg === '-y' || arg === '--non-interactive') {
      opts.nonInteractive = true;
    } else if (arg === '--dry-run' || arg === '--plan') {
      opts.dryRun = true;
    } else if (arg === '--skip-preferences') {
      opts.skipPreferences = true;
    } else if (arg.startsWith('--projects-root=')) {
      opts.projectsRoot = arg.slice('--projects-root='.length).trim();
    } else if (arg === '--projects-root' && i + 1 < argv.length) {
      opts.projectsRoot = argv[++i].trim();
    } else if (arg.startsWith('--master=')) {
      opts.master = arg.slice('--master='.length).trim().toLowerCase();
    } else if (arg === '--master' && i + 1 < argv.length) {
      opts.master = argv[++i].trim().toLowerCase();
    } else if (arg.startsWith('--role=') || (arg === '--role' && i + 1 < argv.length)) {
      const pair = arg.startsWith('--role=') ? arg.slice('--role='.length) : argv[++i];
      const [agent, role] = pair.split('=').map((s: any) => s.trim().toLowerCase());
      if (!agent || !role || !SUPPORTED_HARNESSES.includes(agent)) {
        throw new Error(
          `Invalid --role "${pair}". Expected <harness>=<role> where harness is one of: ${SUPPORTED_HARNESSES.join(', ')}`,
        );
      }
      opts.roleOverrides[agent] = role;
    }
  }

  if (opts.master && !SUPPORTED_HARNESSES.includes(opts.master)) {
    throw new Error(
      `Unsupported --master harness "${opts.master}". Supported: ${SUPPORTED_HARNESSES.join(', ')}`,
    );
  }

  return opts;
}

function ensureEnvFile(dryRun: boolean) {
  const existing = parseEnvFile(ROOT);
  const currentVal = existing.values.AI_TOWN_ROOT;
  if (
    !existing.exists ||
    !currentVal ||
    normalizePathForCompare(currentVal) !== normalizePathForCompare(ROOT)
  ) {
    if (dryRun) {
      console.log(`[dry-run] WOULD ${existing.exists ? 'UPDATE' : 'CREATE'}: ${existing.envPath} (AI_TOWN_ROOT=${ROOT})`);
    } else {
      const { envPath, created } = upsertEnvFile(ROOT, { AI_TOWN_ROOT: ROOT });
      console.log(`${created ? 'CREATED' : 'UPDATED'}: ${envPath} (AI_TOWN_ROOT=${ROOT})`);
    }
  } else {
    console.log(`OK ENV: ${existing.envPath} (AI_TOWN_ROOT=${currentVal})`);
  }
  process.env.AI_TOWN_ROOT = ROOT;
}

function parseSelectionList(input: any, choices: any) {
  const tokens = input
    .split(',')
    .map((s: any) => s.trim().toLowerCase())
    .filter(Boolean);
  const selected: string[] = [];
  for (const token of tokens) {
    const num = Number(token);
    if (Number.isInteger(num) && num >= 1 && num <= choices.length) {
      const item = choices[num - 1];
      if (!selected.includes(item)) selected.push(item);
    } else if (choices.includes(token)) {
      if (!selected.includes(token)) selected.push(token);
    }
  }
  return selected;
}

function applyCliOverrides(roles: any, agents: any, opts: any) {
  const nextRoles = { ...roles };
  const enabled = Array.isArray(agents.enabled) ? [...agents.enabled] : [];

  for (const [agent, role] of Object.entries(opts.roleOverrides)) {
    if (role === 'none' || role === 'skip' || role === 'unassigned') {
      delete nextRoles[agent];
    } else {
      nextRoles[agent] = role;
      if (!enabled.includes(agent)) enabled.push(agent);
    }
  }

  if (opts.master) {
    for (const [agent, role] of Object.entries(nextRoles)) {
      if (isMasterRole(role)) delete nextRoles[agent];
    }
    nextRoles[opts.master] = 'master';
    if (!enabled.includes(opts.master)) enabled.push(opts.master);
  }

  return {
    roles: nextRoles,
    agents: { supported: [...SUPPORTED_HARNESSES], enabled },
  };
}

/** Line-buffered prompter safe for both interactive TTY and piped stdin. */
function createPrompter() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const lines: string[] = [];
  const waiters: Array<(line: string | null) => void> = [];
  let closed = false;

  rl.on('line', (line: any) => {
    const waiter = waiters.shift();
    if (waiter) {
      waiter(line);
    } else {
      lines.push(line);
    }
  });
  rl.on('close', () => {
    closed = true;
    let waiter: ((line: string | null) => void) | undefined;
    while ((waiter = waiters.shift()) !== undefined) {
      waiter(null);
    }
  });

  const nextLine = (): Promise<string | null> => {
    if (lines.length > 0) return Promise.resolve(lines.shift() ?? null);
    if (closed) return Promise.resolve(null);
    return new Promise((resolve: (line: string | null) => void) => waiters.push(resolve));
  };

  return {
    async ask(question: string, defaultValue = '') {
      const suffix = defaultValue ? ` [${defaultValue}]` : '';
      process.stdout.write(`${question}${suffix}: `);
      const line = await nextLine();
      if (line === null) {
        process.stdout.write(`${defaultValue}\n`);
        return defaultValue;
      }
      if (!process.stdin.isTTY) {
        process.stdout.write(`${line}\n`);
      }
      return line.trim() || defaultValue;
    },
    close() {
      rl.close();
    },
  };
}

async function runInteractiveWizard(currentCfg: any, forceConfigure: any) {
  const installed = SUPPORTED_HARNESSES.filter((name: any) => Boolean(resolveCommand(name)));
  const prompter = createPrompter();

  try {
    console.log('\n=== AI Town Interactive Setup ===');

    const alreadyConfigured = Object.keys(currentCfg.roles || {}).length > 0;
    if (alreadyConfigured && !forceConfigure) {
      const reconfig = (
        await prompter.ask('Roles are already configured. Reconfigure? (y/N)', 'n')
      ).toLowerCase();
      if (reconfig !== 'y' && reconfig !== 'yes') {
        return null;
      }
    }

    // 1. Paths
    const projectsRootRaw = await prompter.ask('Projects root folder', currentCfg.projectsRoot);
    const projectsRoot = resolveUserPath(projectsRootRaw);

    const currentExtra = currentCfg.extraAllowedPaths.join(', ');
    const extraRaw = await prompter.ask(
      'Extra allowed repo paths (comma-separated, "none" to clear)',
      currentExtra || 'none',
    );
    const extraAllowedPaths =
      extraRaw.toLowerCase() === 'none'
        ? []
        : extraRaw
            .split(',')
            .map((s: any) => s.trim())
            .filter(Boolean)
            .map((s: any) => resolveUserPath(s));

    // 2. Choose harnesses to keep/enable
    console.log('\nSupported harnesses:');
    SUPPORTED_HARNESSES.forEach((name: any, idx: any) => {
      const status = installed.includes(name) ? 'installed' : 'not found in PATH';
      console.log(`  ${idx + 1}. ${name.padEnd(10)} (${status})`);
    });

    const defaultEnabled = currentCfg.agents.enabled.length
      ? currentCfg.agents.enabled
      : installed.length
        ? installed
        : ['opencode'];
    let enabled: string[] = [];
    while (enabled.length === 0) {
      const rawEnabled = await prompter.ask(
        'Harnesses to keep/enable (comma-separated names or numbers)',
        defaultEnabled.join(', '),
      );
      enabled = parseSelectionList(rawEnabled, SUPPORTED_HARNESSES);
      if (enabled.length === 0) {
        console.log(`  Pick at least one harness from: ${SUPPORTED_HARNESSES.join(', ')}`);
      }
    }

    // 3. Pick Master harness
    const currentMaster = findMasterAgent(currentCfg.roles);
    const defaultMaster =
      currentMaster && enabled.includes(currentMaster) ? currentMaster : enabled[0];
    let master = '';
    while (!master) {
      const rawMaster = (
        await prompter.ask(`Which harness should be Master (${enabled.join('/')})`, defaultMaster)
      ).toLowerCase();
      const [picked] = parseSelectionList(rawMaster, enabled);
      if (picked) {
        master = picked;
      } else {
        console.log(`  Choose one of your enabled harnesses: ${enabled.join(', ')}`);
      }
    }

    const roles = { [master]: 'master' };

    // 4. Assign roles to remaining kept harnesses
    const otherHarnesses = enabled.filter((h: any) => h !== master);
    if (otherHarnesses.length > 0) {
      console.log(`\nAssign roles to remaining harnesses (${WORKER_ROLES.join(' / ')} / skip):`);
      for (const harness of otherHarnesses) {
        const existingRole =
          currentCfg.roles[harness] && !isMasterRole(currentCfg.roles[harness])
            ? currentCfg.roles[harness]
            : 'skip';
        const chosen = (await prompter.ask(`  Role for ${harness}`, existingRole)).toLowerCase();
        if (chosen && chosen !== 'skip' && chosen !== 'none') {
          roles[harness] = chosen;
        }
      }
    }

    // 5. Personalizations
    console.log('\nPersonalizations:');
    const p = currentCfg.personalization;
    const ownerName = await prompter.ask('  Your name / handle (optional)', p.ownerName);
    const defaultBranch = await prompter.ask('  Default Git branch', p.defaultBranch || 'main');
    const commitStyle = await prompter.ask('  Commit style', p.commitStyle || 'conventional');
    const skillsRaw = await prompter.ask(
      '  Preferred skills (comma-separated, "none" to clear)',
      p.preferredSkills.length ? p.preferredSkills.join(', ') : 'none',
    );
    const preferredSkills =
      skillsRaw.toLowerCase() === 'none'
        ? []
        : skillsRaw
            .split(',')
            .map((s: any) => s.trim())
            .filter(Boolean);
    const notesRaw = await prompter.ask(
      '  Workflow notes (optional, "none" to clear)',
      p.notes || 'none',
    );
    const notes = notesRaw.toLowerCase() === 'none' ? '' : notesRaw;

    return {
      projectsRoot,
      extraAllowedPaths,
      roles,
      personalization: {
        ownerName,
        defaultBranch,
        commitStyle,
        preferredSkills,
        notes,
      },
      agents: {
        supported: [...SUPPORTED_HARNESSES],
        enabled,
      },
    };
  } finally {
    prompter.close();
  }
}

async function ensureLocalConfig(opts: any) {
  const existing = loadLocalConfig(ROOT);
  const hasCliOverrides =
    Boolean(opts.projectsRoot || opts.master) || Object.keys(opts.roleOverrides).length > 0;
  const shouldPrompt =
    !opts.dryRun && !opts.nonInteractive && !hasCliOverrides && (opts.configure || process.stdin.isTTY);

  if (shouldPrompt) {
    const wizardResult = await runInteractiveWizard(existing, opts.configure);
    if (wizardResult) {
      if (opts.dryRun) console.log(`[dry-run] WOULD SAVE CONFIG: ${existing.configPath}`);
      else {
        atomicWriteJson(existing.configPath, wizardResult);
        console.log(`SAVED CONFIG: ${existing.configPath}`);
      }
      return;
    }
  }

  if (!existing.exists) {
    const projectsRoot = opts.projectsRoot
      ? resolveUserPath(opts.projectsRoot)
      : path.dirname(ROOT);
    const assigned = applyCliOverrides({}, { ...DEFAULT_AGENTS }, opts);
    const payload = {
      projectsRoot,
      extraAllowedPaths: [],
      roles: assigned.roles,
      personalization: { ...DEFAULT_PERSONALIZATION },
      agents: assigned.agents,
    };
    if (opts.dryRun) console.log(`[dry-run] WOULD CREATE: ${existing.configPath} (projectsRoot=${projectsRoot})`);
    else {
      atomicWriteJson(existing.configPath, payload);
      console.log(`CREATED: ${existing.configPath} (projectsRoot=${projectsRoot})`);
    }
    return;
  }

  const raw = existing.raw && typeof existing.raw === 'object' ? existing.raw : {};
  const rawAgents = raw.agents && typeof raw.agents === 'object' ? raw.agents : {};
  const needsSchemaMigration =
    raw.roles === undefined ||
    raw.personalization === undefined ||
    raw.agents === undefined ||
    rawAgents.supported === undefined ||
    rawAgents.required !== undefined ||
    rawAgents.optional !== undefined;

  if (hasCliOverrides || needsSchemaMigration) {
    const projectsRoot = opts.projectsRoot
      ? resolveUserPath(opts.projectsRoot)
      : existing.projectsRoot;
    const assigned = applyCliOverrides(existing.roles, existing.agents, opts);
    const payload = {
      ...raw,
      projectsRoot,
      extraAllowedPaths: existing.extraAllowedPaths,
      roles: assigned.roles,
      personalization: existing.personalization,
      agents: assigned.agents,
    };
    if (opts.dryRun) console.log(`[dry-run] WOULD UPDATE: ${existing.configPath} (projectsRoot=${projectsRoot}${opts.master ? `, master=${opts.master}` : ''})`);
    else {
      atomicWriteJson(existing.configPath, payload);
      console.log(
        `UPDATED: ${existing.configPath} (projectsRoot=${projectsRoot}${opts.master ? `, master=${opts.master}` : ''})`,
      );
    }
  } else {
    console.log(`OK CONFIG: ${existing.configPath} (projectsRoot=${existing.projectsRoot})`);
  }
}

function ensureRequiredDirs(dryRun: boolean) {
  for (const relDir of REQUIRED_DIRS) {
    const dirPath = path.join(ROOT, relDir);
    if (!fs.existsSync(dirPath)) {
      if (dryRun) console.log(`[dry-run] WOULD CREATE DIR: ${dirPath}`);
      else {
        fs.mkdirSync(dirPath, { recursive: true });
        console.log(`CREATED DIR: ${dirPath}`);
      }
    }
  }
}

const PREFERENCE_TEMPLATE_FILES = [
  'IDENTITY.md',
  'DA_IDENTITY.md',
  'PRINCIPAL_IDENTITY.md',
  'OPERATIONAL_PREFERENCES.md',
  'AI_WRITING_PATTERNS.md',
  'TELOS.md',
  'PROJECTS.md',
];

function ensurePreferenceTemplates(opts: any) {
  if (opts.skipPreferences) return;
  const userPrefsDir = getUserPrefsDir(ROOT, parseEnvFile(ROOT), process.env);
  const prefsDir = path.join(userPrefsDir, 'preferences');
  const templateDir = path.join(ROOT, 'configs', 'preferences');
  if (!fs.existsSync(templateDir)) return;

  if (!fs.existsSync(prefsDir)) {
    if (opts.dryRun) console.log(`[dry-run] WOULD CREATE DIR: ${prefsDir}`);
    else {
      fs.mkdirSync(prefsDir, { recursive: true });
      console.log(`CREATED DIR: ${prefsDir}`);
    }
  }

  for (const name of PREFERENCE_TEMPLATE_FILES) {
    const target = path.join(prefsDir, name);
    const template = path.join(templateDir, name);
    if (fs.existsSync(target)) {
      console.log(`OK PREF: ${target}`);
      continue;
    }
    if (!fs.existsSync(template)) continue;
    const content = fs.readFileSync(template, 'utf8');
    if (opts.dryRun) console.log(`[dry-run] WOULD CREATE PREF: ${target}`);
    else {
      atomicWriteText(target, content);
      console.log(`CREATED PREF: ${target}`);
    }
  }
}

function ensureSkillsJunction(dryRun: boolean) {
  const agentsDir = path.join(ROOT, '.agents');
  const linkPath = path.join(agentsDir, 'skills');
  const targetPath = path.join(ROOT, 'skills');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';

  fs.mkdirSync(agentsDir, { recursive: true });

  let stat = null;
  try {
    stat = fs.lstatSync(linkPath);
  } catch {
    stat = null;
  }

  if (stat) {
    if (stat.isSymbolicLink()) {
      try {
        const resolved = fs.realpathSync(linkPath);
        if (normalizePathForCompare(resolved) === normalizePathForCompare(targetPath)) {
          console.log(`OK JUNCTION: ${linkPath} -> ${targetPath}`);
          return;
        }
      } catch {
        // Broken junction/symlink; fall through to repair
      }
      if (dryRun) { console.log(`[dry-run] WOULD REPAIR JUNCTION: ${linkPath} -> ${targetPath}`); return; }
      if (process.platform === 'win32') fs.rmdirSync(linkPath); else fs.unlinkSync(linkPath);
      console.log(`REPAIRING JUNCTION: ${linkPath}`);
    } else if (stat.isDirectory()) {
      const entries = fs.readdirSync(linkPath);
      if (entries.length > 0) throw new Error(`Cannot replace non-empty directory at ${linkPath} with junction; move or remove it manually.`);
      if (dryRun) { console.log(`[dry-run] WOULD REPLACE EMPTY DIR WITH JUNCTION: ${linkPath}`); return; }
      fs.rmdirSync(linkPath);
    } else {
      if (dryRun) { console.log(`[dry-run] WOULD REPLACE FILE WITH JUNCTION: ${linkPath}`); return; }
      fs.unlinkSync(linkPath);
    }
  }

  if (dryRun) { console.log(`[dry-run] WOULD CREATE JUNCTION: ${linkPath} -> ${targetPath}`); return; }
  fs.symlinkSync(targetPath, linkPath, linkType);
  console.log(`CREATED JUNCTION: ${linkPath} -> ${targetPath}`);
}

function runScript(scriptName: any) {
  const scriptPath = path.join(ROOT, 'scripts', scriptName);
  execFileSync(process.execPath, [scriptPath], { stdio: 'inherit', env: process.env });
}

const opts = parseArgs(process.argv.slice(2));
ensureEnvFile(opts.dryRun);
await ensureLocalConfig(opts);
ensureRequiredDirs(opts.dryRun);
ensurePreferenceTemplates(opts);
ensureSkillsJunction(opts.dryRun);
const conflictReport = scanConflicts({ root: ROOT });
if (!conflictReport.ok) {
  console.warn(`[bootstrap] Preflight conflicts detected (${conflictReport.conflicts.length}). Review before applying fixes:`);
  for (const c of conflictReport.conflicts.slice(0, 10)) console.warn(`  - [${c.type}] ${c.message}`);
  if (conflictReport.conflicts.length > 10) console.warn(`  - ... ${conflictReport.conflicts.length - 10} more`);
  console.warn('[bootstrap] Continuing with sync-configs; resolve conflicts if sync fails or drift is unexpected.');
}
if (opts.dryRun) {
  console.log('[dry-run] WOULD RUN: sync-configs.ts');
  console.log('[dry-run] WOULD RUN: doctor.ts');
} else {
  let hadError = false;
  for (const script of ['sync-configs.ts', 'doctor.ts']) {
    try {
      runScript(script);
    } catch (err) {
      hadError = true;
      console.warn(`[bootstrap] WARNING: ${script} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (hadError) process.exitCode = 1;
}
