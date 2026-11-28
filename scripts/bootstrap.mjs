#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DEFAULT_AGENTS,
  DEFAULT_PERSONALIZATION,
  getRootDir,
  loadLocalConfig,
  normalizePathForCompare,
  parseEnvFile,
  REQUIRED_DIRS,
  resolveUserPath,
  upsertEnvFile,
} from './common.mjs';

const ROOT = getRootDir(import.meta.url);

function parseProjectsRootArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--projects-root=')) {
      return arg.slice('--projects-root='.length).trim();
    }
    if (arg === '--projects-root' && i + 1 < argv.length) {
      return argv[i + 1].trim();
    }
  }
  return null;
}

function ensureEnvFile() {
  const existing = parseEnvFile(ROOT);
  const currentVal = existing.values.AI_TOWN_ROOT;
  if (
    !existing.exists ||
    !currentVal ||
    normalizePathForCompare(currentVal) !== normalizePathForCompare(ROOT)
  ) {
    const { envPath, created } = upsertEnvFile(ROOT, { AI_TOWN_ROOT: ROOT });
    console.log(`${created ? 'CREATED' : 'UPDATED'}: ${envPath} (AI_TOWN_ROOT=${ROOT})`);
  } else {
    console.log(`OK ENV: ${existing.envPath} (AI_TOWN_ROOT=${currentVal})`);
  }
  process.env.AI_TOWN_ROOT = ROOT;
}

function ensureLocalConfig(explicitProjectsRoot) {
  const existing = loadLocalConfig(ROOT);
  if (!existing.exists) {
    const projectsRoot = explicitProjectsRoot
      ? resolveUserPath(explicitProjectsRoot)
      : path.dirname(ROOT);
    const payload = {
      projectsRoot,
      extraAllowedPaths: [],
      roles: {},
      personalization: { ...DEFAULT_PERSONALIZATION },
      agents: { ...DEFAULT_AGENTS },
    };
    fs.writeFileSync(existing.configPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`CREATED: ${existing.configPath} (projectsRoot=${projectsRoot})`);
    return;
  }

  const raw = existing.raw && typeof existing.raw === 'object' ? existing.raw : {};
  const needsSchemaBackfill =
    raw.roles === undefined || raw.personalization === undefined || raw.agents === undefined;

  if (explicitProjectsRoot || needsSchemaBackfill) {
    const projectsRoot = explicitProjectsRoot
      ? resolveUserPath(explicitProjectsRoot)
      : existing.projectsRoot;
    const payload = {
      ...raw,
      projectsRoot,
      extraAllowedPaths: existing.extraAllowedPaths,
      roles: existing.roles,
      personalization: existing.personalization,
      agents: existing.agents,
    };
    fs.writeFileSync(existing.configPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`UPDATED: ${existing.configPath} (projectsRoot=${projectsRoot})`);
  } else {
    console.log(`OK CONFIG: ${existing.configPath} (projectsRoot=${existing.projectsRoot})`);
  }
}

function ensureRequiredDirs() {
  for (const relDir of REQUIRED_DIRS) {
    const dirPath = path.join(ROOT, relDir);
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
      console.log(`CREATED DIR: ${dirPath}`);
    }
  }
}

function ensureSkillsJunction() {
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
      if (process.platform === 'win32') {
        fs.rmdirSync(linkPath);
      } else {
        fs.unlinkSync(linkPath);
      }
      console.log(`REPAIRING JUNCTION: ${linkPath}`);
    } else if (stat.isDirectory()) {
      const entries = fs.readdirSync(linkPath);
      if (entries.length > 0) {
        throw new Error(
          `Cannot replace non-empty directory at ${linkPath} with junction; move or remove it manually.`,
        );
      }
      fs.rmdirSync(linkPath);
    } else {
      fs.unlinkSync(linkPath);
    }
  }

  fs.symlinkSync(targetPath, linkPath, linkType);
  console.log(`CREATED JUNCTION: ${linkPath} -> ${targetPath}`);
}

function runScript(scriptName) {
  const scriptPath = path.join(ROOT, 'scripts', scriptName);
  execFileSync(process.execPath, [scriptPath], { stdio: 'inherit', env: process.env });
}

const explicitProjectsRoot = parseProjectsRootArg(process.argv.slice(2));
ensureEnvFile();
ensureLocalConfig(explicitProjectsRoot);
ensureRequiredDirs();
ensureSkillsJunction();
runScript('sync-configs.mjs');
runScript('doctor.mjs');
