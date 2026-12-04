#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import {
  applyMasterSelection,
  atomicWriteJson,
  atomicWriteText,
  DEFAULT_AGENTS,
  DEFAULT_PERSONALIZATION,
  findMasterAgents,
  getRootDir,
  getUserPrefsDir,
  isMasterRole,
  loadLocalConfig,
  normalizePathForCompare,
  normalizeRoleValue,
  parseEnvFile,
  parseRoles,
  PREFERENCE_FILES,
  REQUIRED_DIRS,
  resolveCommand,
  resolveHarnessCommand,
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
    masters: string[];
    roleOverrides: Record<string, string>;
    configure: boolean;
    nonInteractive: boolean;
    dryRun: boolean;
    skipPreferences: boolean;
  } = {
    projectsRoot: null,
    masters: [],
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
    } else if (arg.startsWith('--master=') || (arg === '--master' && i + 1 < argv.length)) {
      const raw = arg.startsWith('--master=') ? arg.slice('--master='.length) : argv[++i];
      for (const token of raw.split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean)) {
        if (!opts.masters.includes(token)) opts.masters.push(token);
      }
    } else if (arg.startsWith('--role=') || (arg === '--role' && i + 1 < argv.length)) {
      const pair = arg.startsWith('--role=') ? arg.slice('--role='.length) : argv[++i];
      const eqIdx = pair.indexOf('=');
      const agent = eqIdx >= 0 ? pair.slice(0, eqIdx).trim().toLowerCase() : '';
      const role = eqIdx >= 0 ? pair.slice(eqIdx + 1).trim().toLowerCase() : '';
      if (!agent || !role || !SUPPORTED_HARNESSES.includes(agent)) {
        throw new Error(
          `Invalid --role "${pair}". Expected <harness>=<role[,role...]> where harness is one of: ${SUPPORTED_HARNESSES.join(', ')}`,
        );
      }
      opts.roleOverrides[agent] = role;
    }
  }

  for (const master of opts.masters) {
    if (!SUPPORTED_HARNESSES.includes(master)) {
      throw new Error(
        `Unsupported --master harness "${master}". Supported: ${SUPPORTED_HARNESSES.join(', ')}`,
      );
    }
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
  const nextRoles: Record<string, any> = { ...roles };
  const enabled = Array.isArray(agents.enabled) ? [...agents.enabled] : [];

  for (const [agent, role] of Object.entries(opts.roleOverrides)) {
    const parsed = parseRoles(role);
    if (
      parsed.length === 0 ||
      parsed.every((r) => r === 'none' || r === 'skip' || r === 'unassigned')
    ) {
      delete nextRoles[agent];
    } else {
      const normalized = normalizeRoleValue(
        parsed.filter((r) => r !== 'none' && r !== 'skip' && r !== 'unassigned'),
      );
      if (normalized) {
        nextRoles[agent] = normalized;
        if (!enabled.includes(agent)) enabled.push(agent);
      }
    }
  }

  const selectedMasters: string[] = opts.masters || [];
  for (const master of selectedMasters) {
    if (!enabled.includes(master)) enabled.push(master);
  }

  return {
    roles: applyMasterSelection(nextRoles, selectedMasters),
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
  const installed = SUPPORTED_HARNESSES.filter((name: any) => Boolean(resolveHarnessCommand(name)));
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

    // 3. Pick Master harness(es)
    const currentMasters = findMasterAgents(currentCfg.roles).filter((m) => enabled.includes(m));
    const defaultMasters = currentMasters.length ? currentMasters : [enabled[0]];
    let masters: string[] = [];
    while (masters.length === 0) {
      const rawMaster = (
        await prompter.ask(
          `Which harness(es) should be Master (${enabled.join('/')}, comma-separated)`,
          defaultMasters.join(', '),
        )
      ).toLowerCase();
      const picked = parseSelectionList(rawMaster, enabled);
      if (picked.length > 0) {
        masters = picked;
      } else {
        console.log(`  Choose one or more of your enabled harnesses: ${enabled.join(', ')}`);
      }
    }

    const roles: Record<string, string | string[]> = {};
    for (const master of masters) {
      roles[master] = 'master';
    }

    // 4. Assign additional or worker roles to enabled harnesses
    console.log(`\nAssign roles (${WORKER_ROLES.join(' / ')} / comma-separated / skip):`);
    for (const harness of enabled) {
      const isMaster = masters.includes(harness);
      const existingNonMaster = parseRoles(currentCfg.roles[harness]).filter((r) => !isMasterRole(r));
      const defaultRole = existingNonMaster.length ? existingNonMaster.join(', ') : 'skip';
      const promptLabel = isMaster ? `  Additional role(s) for ${harness} (master)` : `  Role(s) for ${harness}`;
      const chosen = (await prompter.ask(promptLabel, defaultRole)).toLowerCase();
      const extraRoles = parseRoles(chosen).filter((r) => r !== 'skip' && r !== 'none' && r !== 'unassigned');
      const combined = normalizeRoleValue(isMaster ? ['master', ...extraRoles] : extraRoles);
      if (combined) {
        roles[harness] = combined;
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
    Boolean(opts.projectsRoot) ||
    (Array.isArray(opts.masters) && opts.masters.length > 0) ||
    Object.keys(opts.roleOverrides).length > 0;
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
    const masterSummary = opts.masters?.length ? `, master=${opts.masters.join(',')}` : '';
    if (opts.dryRun) console.log(`[dry-run] WOULD UPDATE: ${existing.configPath} (projectsRoot=${projectsRoot}${masterSummary})`);
    else {
      atomicWriteJson(existing.configPath, payload);
      console.log(
        `UPDATED: ${existing.configPath} (projectsRoot=${projectsRoot}${masterSummary})`,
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

function ensurePreferenceTemplates(opts: any) {
  if (opts.skipPreferences) return;
  const userPrefsDir = getUserPrefsDir(ROOT, parseEnvFile(ROOT), process.env);
  const prefsDir = path.join(userPrefsDir, 'preferences');
  const templateDir = path.join(ROOT, 'configs', 'preference-templates');
  if (!fs.existsSync(templateDir)) return;

  if (!fs.existsSync(prefsDir)) {
    if (opts.dryRun) console.log(`[dry-run] WOULD CREATE DIR: ${prefsDir}`);
    else {
      fs.mkdirSync(prefsDir, { recursive: true });
      console.log(`CREATED DIR: ${prefsDir}`);
    }
  }

  for (const name of PREFERENCE_FILES) {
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

function ensureDirJunction(linkPath: string, targetPath: string, dryRun: boolean) {
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });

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

function ensureSkillsJunction(dryRun: boolean) {
  ensureDirJunction(path.join(ROOT, '.agents', 'skills'), path.join(ROOT, 'skills'), dryRun);
}

function ensureUnderstandAnythingPlugin(dryRun: boolean) {
  const pluginRoot = path.join(ROOT, 'plugins', 'understand-anything');
  const pluginSkillsDir = path.join(pluginRoot, 'skills');
  if (!fs.existsSync(pluginRoot) || !fs.existsSync(pluginSkillsDir)) return;

  for (const entry of fs.readdirSync(pluginSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    ensureDirJunction(
      path.join(ROOT, 'skills', entry.name),
      path.join(pluginSkillsDir, entry.name),
      dryRun,
    );
  }

  const nodeModulesDir = path.join(pluginRoot, 'node_modules');
  const coreEntry = path.join(pluginRoot, 'packages', 'core', 'dist', 'index.js');
  if (fs.existsSync(nodeModulesDir) && fs.existsSync(coreEntry)) {
    console.log(`OK PLUGIN: ${pluginRoot} (@understand-anything/core built)`);
    return;
  }

  const pnpmBin = resolveCommand('pnpm');
  if (!pnpmBin) {
    console.warn(
      `[bootstrap] WARNING: pnpm not found; install pnpm and run "pnpm --dir ${pluginRoot} install && pnpm --dir ${pluginRoot} --filter @understand-anything/core build"`,
    );
    return;
  }

  if (dryRun) {
    if (!fs.existsSync(nodeModulesDir)) console.log(`[dry-run] WOULD INSTALL: ${pluginRoot} (pnpm install)`);
    if (!fs.existsSync(coreEntry)) console.log(`[dry-run] WOULD BUILD: ${pluginRoot} (@understand-anything/core)`);
    return;
  }

  const runPnpm = (args: string[]) =>
    execFileSync(pnpmBin, args, {
      cwd: pluginRoot,
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    });

  if (!fs.existsSync(nodeModulesDir)) {
    try {
      runPnpm(['install', '--frozen-lockfile']);
    } catch {
      runPnpm(['install']);
    }
  }
  if (!fs.existsSync(coreEntry)) {
    runPnpm(['--filter', '@understand-anything/core', 'build']);
  }
  console.log(`BUILT PLUGIN: ${pluginRoot} (@understand-anything/core)`);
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
ensureUnderstandAnythingPlugin(opts.dryRun);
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
