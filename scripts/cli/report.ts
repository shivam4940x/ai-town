#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { atomicWriteText, getRootDir, normalizePathForCompare } from '../lib/common.js';
import { redactObject, redactText, type RedactContext } from '../lib/redact.js';

type Json = any;

function runJson(cmd: string, args: string[], cwd: string): { ok: boolean; data?: Json; raw: string } {
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: process.env });
  const raw = `${res.stdout || ''}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
  try {
    return { ok: res.status === 0, data: JSON.parse(res.stdout || '{}'), raw };
  } catch {
    return { ok: res.status === 0, raw };
  }
}

function makeRedactCtx(root: string): RedactContext {
  return { root, home: os.homedir() };
}

function redact(text: string, ctx: RedactContext): string {
  return redactText(text, ctx).text;
}

function summarizeDoctor(data: Json) {
  if (!data) return { summary: 'unavailable' };
  const checks = Array.isArray(data.checks) ? data.checks : [];
  const counts = checks.reduce((acc: any, c: any) => { acc[c.state] = (acc[c.state] || 0) + 1; return acc; }, {});
  const failing = checks.filter((c: any) => c.state === 'fail' || c.state === 'warn').map((c: any) => `${c.name}:${c.state}`);
  return { requiredReady: data.requiredReady, counts, failing, masterAgent: data.masterAgent };
}

function buildReport(root: string): string {
  const ctx = makeRedactCtx(root);
  const doctor = runJson(process.execPath, [path.join(root, 'scripts/cli/doctor.ts'), '--json'], root);
  const scan = runJson(process.execPath, [path.join(root, 'scripts/cli/scan-conflicts.ts'), '--json'], root);
  const manifestPath = path.join(root, 'temp/manifest.system.json');
  const manifest = fs.existsSync(path.join(root, 'scripts/cli/manifest.ts'))
    ? runJson(process.execPath, [path.join(root, 'scripts/cli/manifest.ts'), '--check', '--manifest', manifestPath, '--json'], root)
    : { ok: false, raw: 'manifest script missing' };
  const git = spawnSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8' });
  const gitStatus = (git.stdout || '').trim();

  const doctorSummary = redactObject(summarizeDoctor(doctor.data), ctx);
  const scanSummary = redactObject({ ok: scan.data?.ok, conflicts: scan.data?.conflicts?.length ?? null, checks: scan.data?.checks ?? redact(scan.raw, ctx) }, ctx);
  const manifestSummary = redactObject({ ok: manifest.data?.ok ?? manifest.ok, manifestFound: manifest.data?.manifestFound ?? null, summary: manifest.data?.summary ?? null }, ctx);

  const lines: string[] = [];
  lines.push('# AI Town Diagnostic Report');
  lines.push('');
  lines.push(`- generatedAt: ${new Date().toISOString()}`);
  lines.push(`- root: <AI_TOWN_ROOT>`);
  lines.push(`- platform: ${process.platform}`);
  lines.push('');
  lines.push('## Doctor');
  lines.push('```json');
  lines.push(JSON.stringify(doctorSummary, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Scan Conflicts');
  lines.push('```json');
  lines.push(JSON.stringify(scanSummary, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Managed Manifest');
  lines.push('```json');
  lines.push(JSON.stringify(manifestSummary, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Git Status (short)');
  lines.push('```text');
  lines.push(redact(gitStatus || '(clean)', ctx) || '(clean)');
  lines.push('```');
  lines.push('');
  lines.push('## Notes');
  lines.push('- Redacted by scripts/lib/redact.ts (deterministic, best-effort). Review before sharing.');
  lines.push('- No auto-publish. No secrets intentionally included.');
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv: string[]) {
  const args = { write: '', dryRun: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--write' && i + 1 < argv.length) { args.write = argv[++i]!; args.dryRun = false; }
    else if (a === '--dry-run') args.dryRun = true;
  }
  return args;
}

const isCli = process.argv[1] && normalizePathForCompare(path.resolve(process.argv[1])) === normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));
if (isCli) {
  const root = getRootDir(import.meta.url);
  const args = parseArgs(process.argv.slice(2));
  const report = buildReport(root);
  if (args.write) {
    const out = path.resolve(root, args.write);
    atomicWriteText(out, report);
    console.log(`[report] Wrote ${out}`);
  } else {
    process.stdout.write(report);
  }
}
