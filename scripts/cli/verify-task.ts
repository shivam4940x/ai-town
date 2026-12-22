#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir, normalizePathForCompare } from '../lib/common.js';
import { appendEvent } from '../lib/event-log.js';
import { readJsonQuarantine, withLock, writeJson } from '../lib/state-store.js';

export interface VerifyCommandResult {
  cmd: string;
  exitCode: number;
}

export interface VerifyArtifact {
  id: string;
  ok?: boolean;
  commands?: VerifyCommandResult[];
  sourceChanged?: boolean;
  graphRefreshed?: boolean;
  graphSkippedReason?: string;
  recordedAt: string;
}

export interface VerifyTaskResult {
  ok: boolean;
  id: string;
  mode: 'artifact' | 'direct';
  reasons: string[];
  briefPath?: string;
  reportPath?: string;
  verifyPath?: string;
}

function sanitizeTaskId(id: string): string {
  const trimmed = String(id || '').trim();
  if (!trimmed || trimmed.includes('..') || /[\\/]/.test(trimmed)) {
    throw new Error(`Invalid task id "${id}": must be a single path-safe identifier`);
  }
  return trimmed;
}

export function getVerifyPath(root: string, id: string): string {
  return path.join(root, 'temp', 'verify', `${sanitizeTaskId(id)}.json`);
}

function findMatchingTaskFile(dir: string, id: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const prefix = `${id}-`;
  const isMatch = (name: string) =>
    (name === `${id}.md` || name.startsWith(prefix)) && name.endsWith('.md');
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const direct = entries.find((e) => e.isFile() && isMatch(e.name));
  if (direct) return path.join(dir, direct.name);

  // Also search 1-level date subdirectories (e.g., temp/tasks/dd-mm-yyyy/<id>-*.md).
  const subdirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .reverse();
  for (const sub of subdirs) {
    const subPath = path.join(dir, sub);
    const nested = fs
      .readdirSync(subPath, { withFileTypes: true })
      .find((e) => e.isFile() && isMatch(e.name));
    if (nested) return path.join(subPath, nested.name);
  }
  return null;
}

function tempKindDirs(root: string, kind: string): string[] {
  const temp = path.join(root, 'temp');
  const dirs = [path.join(temp, kind)];
  if (!fs.existsSync(temp)) return dirs.filter((d) => fs.existsSync(d));
  for (const ent of fs.readdirSync(temp, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const p = path.join(temp, ent.name, kind);
    if (fs.existsSync(p)) dirs.push(p);
  }
  return dirs;
}

function findMatchingTaskFileAny(root: string, kind: string, id: string): string | null {
  for (const dir of [...tempKindDirs(root, kind), path.join(root, 'work', '_archive', 'legacy', kind)]) {
    const found = findMatchingTaskFile(dir, id);
    if (found) return found;
  }
  return null;
}

/** Record or append a verification command result for task `<id>` under `temp/verify/<id>.json`. */
export function recordVerifyResult(
  root: string,
  opts: {
    id: string;
    cmd?: string;
    exitCode?: number;
    sourceChanged?: boolean;
    graphRefreshed?: boolean;
    graphSkippedReason?: string;
  },
): VerifyArtifact {
  const safeId = sanitizeTaskId(opts.id);
  const verifyPath = getVerifyPath(root, safeId);
  return withLock(root, `verify-${safeId}`, () => {
    const { data } = readJsonQuarantine<Partial<VerifyArtifact>>(verifyPath, {});
    const commands: VerifyCommandResult[] = Array.isArray(data?.commands) ? [...data.commands] : [];
    if (opts.cmd !== undefined && opts.exitCode !== undefined) {
      commands.push({ cmd: opts.cmd, exitCode: opts.exitCode });
    }
    const sourceChanged = opts.sourceChanged ?? data?.sourceChanged ?? false;
    const graphRefreshed = opts.graphRefreshed ?? data?.graphRefreshed ?? false;
    const graphSkippedReason = opts.graphSkippedReason ?? data?.graphSkippedReason;

    const allCommandsOk = commands.length === 0 || commands.every((c) => c.exitCode === 0);
    const graphOk = !sourceChanged || graphRefreshed || Boolean(graphSkippedReason);

    const artifact: VerifyArtifact = {
      id: safeId,
      ok: allCommandsOk && graphOk,
      commands,
      sourceChanged,
      graphRefreshed,
      ...(graphSkippedReason ? { graphSkippedReason } : {}),
      recordedAt: new Date().toISOString(),
    };
    writeJson(verifyPath, artifact);
    return artifact;
  });
}

/** Validate that brief, report, verification artifact, and post-change graph refresh exist. */
export function verifyTask(
  root: string,
  opts: { id: string; direct?: boolean; directReason?: string },
): VerifyTaskResult {
  const safeId = sanitizeTaskId(opts.id);
  if (opts.direct) {
    appendEvent(root, {
      type: 'task_verify_direct',
      actor: 'master',
      state: 'info',
      detail: `Task ${safeId} verified via --direct${opts.directReason ? `: ${opts.directReason}` : ''}`,
      source: 'verify-task',
    });
    return { ok: true, id: safeId, mode: 'direct', reasons: [] };
  }

  const reasons: string[] = [];
  const briefPath = findMatchingTaskFileAny(root, 'tasks', safeId);
  if (!briefPath) {
    reasons.push(`Missing brief matching temp/tasks or temp/<project>/tasks for ${safeId}-*.md`);
  }

  const reportPath = findMatchingTaskFileAny(root, 'reports', safeId);
  if (!reportPath) {
    reasons.push(`Missing report matching temp/reports or temp/<project>/reports for ${safeId}-*.md`);
  } else {
    const reportText = fs.readFileSync(reportPath, 'utf8').trim();
    if (!reportText) {
      reasons.push(`Report is empty: ${reportPath}`);
    } else {
      if (!/^##\s+Verification\s*$/im.test(reportText)) {
        reasons.push(`Report missing "## Verification" section: ${reportPath}`);
      }
      if (/^##\s+Assistance Request\b/im.test(reportText)) {
        reasons.push(`Report still contains unresolved "## Assistance Request": ${reportPath}`);
      }
    }
  }

  const verifyPath = getVerifyPath(root, safeId);
  if (!fs.existsSync(verifyPath)) {
    reasons.push(`Missing verification artifact: ${verifyPath}`);
  } else {
    const { data, quarantinedPath } = readJsonQuarantine<VerifyArtifact | null>(verifyPath, null);
    if (quarantinedPath || !data) {
      reasons.push(`Corrupt verification artifact quarantined: ${quarantinedPath || verifyPath}`);
    } else {
      if (data.ok === false) {
        reasons.push(`Verification artifact marked ok=false: ${verifyPath}`);
      }
      if (Array.isArray(data.commands)) {
        const failed = data.commands.filter((c) => c.exitCode !== 0);
        if (failed.length > 0) {
          reasons.push(`Failing verification command(s): ${failed.map((f) => `${f.cmd} (exit ${f.exitCode})`).join(', ')}`);
        }
      }
      if (data.sourceChanged && !data.graphRefreshed && !data.graphSkippedReason) {
        reasons.push('Source changed but graphRefreshed is false (dispatch graph-refresh scout first)');
      }
    }
  }

  return {
    ok: reasons.length === 0,
    id: safeId,
    mode: 'artifact',
    reasons,
    ...(briefPath ? { briefPath } : {}),
    ...(reportPath ? { reportPath } : {}),
    ...(fs.existsSync(verifyPath) ? { verifyPath } : {}),
  };
}

function parseCli(argv: string[]) {
  const flags: Record<string, any> = { json: false, record: false, direct: false, graphRefreshed: false, sourceChanged: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') flags.json = true;
    else if (a === '--record') flags.record = true;
    else if (a === '--direct') flags.direct = true;
    else if (a === '--graph-refreshed') flags.graphRefreshed = true;
    else if (a === '--source-changed') flags.sourceChanged = true;
    else if (a.startsWith('--') && i + 1 < argv.length) {
      flags[a.slice(2)] = argv[++i];
    }
  }
  return flags;
}

const isCli =
  process.argv[1] &&
  normalizePathForCompare(path.resolve(process.argv[1])) ===
    normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));

if (isCli) {
  const root = getRootDir(import.meta.url);
  const flags = parseCli(process.argv.slice(2));
  const id = flags.id ? String(flags.id) : '';
  if (!id) {
    console.error('[verify-task] ERROR: --id is required');
    process.exit(1);
  }

  if (flags.record) {
    const artifact = recordVerifyResult(root, {
      id,
      ...(flags.cmd ? { cmd: String(flags.cmd) } : {}),
      ...(flags['exit-code'] !== undefined ? { exitCode: Number(flags['exit-code']) } : {}),
      ...(flags.sourceChanged ? { sourceChanged: true } : {}),
      ...(flags.graphRefreshed ? { graphRefreshed: true } : {}),
      ...(flags['graph-skipped'] ? { graphSkippedReason: String(flags['graph-skipped']) } : {}),
    });
    console.log(flags.json ? JSON.stringify(artifact, null, 2) : `[verify-task] recorded ${id} (ok=${artifact.ok})`);
    process.exit(artifact.ok ? 0 : 1);
  }

  const res = verifyTask(root, {
    id,
    direct: Boolean(flags.direct),
    ...(flags.reason ? { directReason: String(flags.reason) } : {}),
  });
  if (flags.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    console.log(`[verify-task] PASS ${id} (${res.mode})`);
  } else {
    console.error(`[verify-task] FAIL ${id}:`);
    for (const r of res.reasons) console.error(`  - ${r}`);
  }
  process.exit(res.ok ? 0 : 2);
}
