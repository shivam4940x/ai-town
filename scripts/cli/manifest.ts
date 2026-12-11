#!/usr/bin/env bun
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, getRootDir, normalizePathForCompare } from '../lib/common.js';

export interface ManifestFileEntry {
  path: string; // repo-relative, forward slashes
  sha256: string;
  bytes: number;
}

export interface Manifest {
  manifestVersion: 1;
  kind: 'ai-town-managed';
  generatedAt: string;
  aiTownRoot: string;
  files: ManifestFileEntry[];
}

export interface ManifestDrift {
  type: 'missing' | 'extra' | 'modified';
  path: string;
  expectedSha256?: string;
  actualSha256?: string;
}

export interface ManifestCheckReport {
  ok: boolean;
  checkedAt: string;
  aiTownRoot: string;
  manifestPath: string | null;
  manifestFound: boolean;
  drifts: ManifestDrift[];
  summary: {
    manifestFiles: number;
    currentFiles: number;
    missing: number;
    extra: number;
    modified: number;
  };
}

const DEFAULT_MANIFEST_PATH = 'temp/manifest.system.json';

const MANAGED_ROOT_FILES = new Set([
  'AGENTS.md',
  'rules-and-guidelines.md',
  'local.config.example.json',
  '.env.example',
]);

const MANAGED_DIRS = ['scripts', 'mcp', 'plugins', 'configs', 'docs/architecture', 'skills'];

function toPosix(rel: string): string {
  return rel.split(path.sep).join('/');
}

function walkFiles(absDir: string, out: string[]) {
  if (!fs.existsSync(absDir)) return;
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const e of entries) {
    const abs = path.join(absDir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      walkFiles(abs, out);
    } else if (e.isFile()) {
      out.push(abs);
    }
  }
}

export function getManagedFiles(root: string): string[] {
  const files: string[] = [];
  for (const f of MANAGED_ROOT_FILES) {
    const abs = path.join(root, f);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) files.push(abs);
  }
  for (const dir of MANAGED_DIRS) {
    walkFiles(path.join(root, dir), files);
  }
  const rels = files.map((abs) => toPosix(path.relative(root, abs)));
  rels.sort((a, b) => a.localeCompare(b));
  return rels;
}

function hashFile(abs: string): ManifestFileEntry {
  const buf = fs.readFileSync(abs);
  return {
    path: '',
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

export function buildManifest(root: string): Manifest {
  const files = getManagedFiles(root).map((rel) => {
    const abs = path.join(root, ...rel.split('/'));
    const entry = hashFile(abs);
    entry.path = rel;
    return entry;
  });
  return {
    manifestVersion: 1,
    kind: 'ai-town-managed',
    generatedAt: new Date().toISOString(),
    aiTownRoot: root,
    files,
  };
}

export function writeManifest(root: string, manifestPath = path.join(root, DEFAULT_MANIFEST_PATH)): Manifest {
  const manifest = buildManifest(root);
  atomicWriteJson(manifestPath, manifest);
  return manifest;
}

export function loadManifest(manifestPath: string): Manifest | null {
  if (!fs.existsSync(manifestPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!parsed || parsed.manifestVersion !== 1 || !Array.isArray(parsed.files)) return null;
    return parsed as Manifest;
  } catch {
    return null;
  }
}

export function checkManifest(
  root: string,
  manifestPath = path.join(root, DEFAULT_MANIFEST_PATH),
): ManifestCheckReport {
  const manifest = loadManifest(manifestPath);
  if (!manifest) {
    return {
      ok: false,
      checkedAt: new Date().toISOString(),
      aiTownRoot: root,
      manifestPath,
      manifestFound: false,
      drifts: [],
      summary: {
        manifestFiles: 0,
        currentFiles: getManagedFiles(root).length,
        missing: 0,
        extra: 0,
        modified: 0,
      },
    };
  }
  const current = buildManifest(root);

  const expected = new Map(manifest.files.map((f) => [f.path, f.sha256]));
  const actual = new Map(current.files.map((f) => [f.path, f.sha256]));
  const drifts: ManifestDrift[] = [];

  for (const [p, sha] of expected) {
    const got = actual.get(p);
    if (!got) drifts.push({ type: 'missing', path: p, expectedSha256: sha });
    else if (got !== sha) drifts.push({ type: 'modified', path: p, expectedSha256: sha, actualSha256: got });
  }
  for (const [p, sha] of actual) {
    if (!expected.has(p)) drifts.push({ type: 'extra', path: p, actualSha256: sha });
  }
  drifts.sort((a, b) => a.path.localeCompare(b.path) || a.type.localeCompare(b.type));

  const summary = {
    manifestFiles: manifest.files.length,
    currentFiles: current.files.length,
    missing: drifts.filter((d) => d.type === 'missing').length,
    extra: drifts.filter((d) => d.type === 'extra').length,
    modified: drifts.filter((d) => d.type === 'modified').length,
  };

  return {
    ok: drifts.length === 0,
    checkedAt: new Date().toISOString(),
    aiTownRoot: root,
    manifestPath,
    manifestFound: true,
    drifts,
    summary,
  };
}

function parseArgs(argv: string[]) {
  const args = { json: false, write: false, check: false, manifestPath: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--write') args.write = true;
    else if (a === '--check') args.check = true;
    else if (a === '--manifest' && i + 1 < argv.length) args.manifestPath = argv[++i]!;
  }
  return args;
}

const isCli = process.argv[1] && normalizePathForCompare(path.resolve(process.argv[1])) === normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));
if (isCli) {
  const root = getRootDir(import.meta.url);
  const args = parseArgs(process.argv.slice(2));
  const manifestPath = args.manifestPath ? path.resolve(root, args.manifestPath) : path.join(root, DEFAULT_MANIFEST_PATH);

  if (args.write) {
    const manifest = writeManifest(root, manifestPath);
    if (args.json) console.log(JSON.stringify({ ok: true, action: 'write', manifestPath, files: manifest.files.length }, null, 2));
    else console.log(`[manifest] Wrote ${manifest.files.length} managed file hashes to ${manifestPath}`);
    if (!args.check) process.exit(0);
  }

  if (args.check || !args.write) {
    const report = checkManifest(root, manifestPath);
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else if (!report.manifestFound) {
      console.log(`[manifest] No manifest found at ${manifestPath}`);
      console.log(`[manifest] Run: bun scripts/cli/manifest.ts --write`);
    } else if (report.ok) {
      console.log(`[manifest] OK - ${report.summary.manifestFiles} managed files match ${manifestPath}`);
    } else {
      console.log(`[manifest] DRIFT - ${report.drifts.length} issue(s) vs ${manifestPath}`);
      for (const d of report.drifts.slice(0, 30)) console.log(`  - ${d.type.toUpperCase()} ${d.path}`);
      if (report.drifts.length > 30) console.log(`  - ... ${report.drifts.length - 30} more`);
    }
    process.exit(report.ok ? 0 : report.manifestFound ? 1 : 2);
  }
}
