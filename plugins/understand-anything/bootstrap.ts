#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizePathForCompare, resolveCommand } from '../../scripts/common.js';

/** Create or verify a directory junction (Windows) or symlink (POSIX) idempotently. */
export function ensureDirJunction(linkPath: string, targetPath: string, dryRun = false): void {
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });

  let stat: fs.Stats | null = null;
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
      if (dryRun) {
        console.log(`[dry-run] WOULD REPAIR JUNCTION: ${linkPath} -> ${targetPath}`);
        return;
      }
      if (process.platform === 'win32') fs.rmdirSync(linkPath);
      else fs.unlinkSync(linkPath);
      console.log(`REPAIRING JUNCTION: ${linkPath}`);
    } else if (stat.isDirectory()) {
      const entries = fs.readdirSync(linkPath);
      if (entries.length > 0) {
        throw new Error(
          `Cannot replace non-empty directory at ${linkPath} with junction; move or remove it manually.`,
        );
      }
      if (dryRun) {
        console.log(`[dry-run] WOULD REPLACE EMPTY DIR WITH JUNCTION: ${linkPath}`);
        return;
      }
      fs.rmdirSync(linkPath);
    } else {
      if (dryRun) {
        console.log(`[dry-run] WOULD REPLACE FILE WITH JUNCTION: ${linkPath}`);
        return;
      }
      fs.unlinkSync(linkPath);
    }
  }

  if (dryRun) {
    console.log(`[dry-run] WOULD CREATE JUNCTION: ${linkPath} -> ${targetPath}`);
    return;
  }
  fs.symlinkSync(targetPath, linkPath, linkType);
  console.log(`CREATED JUNCTION: ${linkPath} -> ${targetPath}`);
}

/**
 * Ensure `skills/understand*` junctions, `node_modules`, and `packages/{core,dashboard}/dist`
 * exist for the bundled `understand-anything` plugin.
 */
export function ensureUnderstandAnythingPlugin(rootDir: string, dryRun = false): void {
  const pluginRoot = path.join(rootDir, 'plugins', 'understand-anything');
  const pluginSkillsDir = path.join(pluginRoot, 'skills');
  if (!fs.existsSync(pluginRoot) || !fs.existsSync(pluginSkillsDir)) return;

  for (const entry of fs.readdirSync(pluginSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    ensureDirJunction(
      path.join(rootDir, 'skills', entry.name),
      path.join(pluginSkillsDir, entry.name),
      dryRun,
    );
  }

  const nodeModulesDir = path.join(pluginRoot, 'node_modules');
  const coreEntry = path.join(pluginRoot, 'packages', 'core', 'dist', 'index.js');
  const dashboardEntry = path.join(pluginRoot, 'packages', 'dashboard', 'dist', 'index.html');
  const needsInstall = !fs.existsSync(nodeModulesDir);
  const needsCore = !fs.existsSync(coreEntry);
  const needsDashboard = !fs.existsSync(dashboardEntry);

  if (!needsInstall && !needsCore && !needsDashboard) {
    console.log(`OK PLUGIN: ${pluginRoot} (core + dashboard built)`);
    return;
  }

  const pnpmBin = resolveCommand('pnpm');
  if (!pnpmBin) {
    console.warn(
      `[bootstrap] WARNING: pnpm not found; install pnpm and run "pnpm --dir ${pluginRoot} install && pnpm --dir ${pluginRoot} --filter @understand-anything/core build && pnpm --dir ${pluginRoot} --filter @understand-anything/dashboard build"`,
    );
    return;
  }

  if (dryRun) {
    if (needsInstall) console.log(`[dry-run] WOULD INSTALL: ${pluginRoot} (pnpm install)`);
    if (needsCore) console.log(`[dry-run] WOULD BUILD: ${pluginRoot} (@understand-anything/core)`);
    if (needsDashboard) console.log(`[dry-run] WOULD BUILD: ${pluginRoot} (@understand-anything/dashboard)`);
    return;
  }

  const runPnpm = (args: string[]) =>
    execFileSync(pnpmBin, args, {
      cwd: pluginRoot,
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    });

  if (needsInstall) {
    try {
      runPnpm(['install', '--frozen-lockfile']);
    } catch {
      runPnpm(['install']);
    }
  }
  if (needsCore) {
    runPnpm(['--filter', '@understand-anything/core', 'build']);
  }
  if (needsDashboard) {
    runPnpm(['--filter', '@understand-anything/dashboard', 'build']);
  }
  console.log(`BUILT PLUGIN: ${pluginRoot} (core + dashboard)`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dryRun = process.argv.includes('--dry-run') || process.argv.includes('--plan');
  ensureDirJunction(path.join(rootDir, '.agents', 'skills'), path.join(rootDir, 'skills'), dryRun);
  ensureUnderstandAnythingPlugin(rootDir, dryRun);
}
