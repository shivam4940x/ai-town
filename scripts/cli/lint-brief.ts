#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePathForCompare } from '../lib/common.js';
import { parseMarkdownDoc, lintTaskDoc, type LintIssue } from '../lib/task-model.js';

export interface BriefLintResult {
  ok: boolean;
  filePath: string;
  errors: string[];
  warnings: string[];
}

function lintIssuesToResult(issues: LintIssue[], filePath: string): BriefLintResult {
  const errors = issues.map((i) => `${i.path}: ${i.message}`);
  return { ok: issues.length === 0, filePath, errors, warnings: [] };
}

/** Validate a task brief before dispatching to a worker harness. */
export function lintBriefContent(content: string, filePath = '<inline>'): BriefLintResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // v2 task.md (front-matter id: T-YYYYMMDD-NN): delegate to task.ts lint rules.
  if (/^---\s*\n/.test(content) && /id:\s*T-\d{6}-\d{2}(?:\.\d+)?/.test(content)) {
    const issues = lintTaskDoc(parseMarkdownDoc(content), filePath);
    return lintIssuesToResult(issues, filePath);
  }

  if (!/^#\s+Task\b/m.test(content)) {
    errors.push('Missing "# Task <id>: <title>" header');
  }
  if (!/\*\*Master Pane:\*\*/i.test(content)) {
    warnings.push('Missing "**Master Pane:**" metadata (needed for hc send callbacks)');
  }
  if (!/\*\*Target Repo(?:\s*\/\s*(?:Paths|Worktree))?:\*\*/i.test(content)) {
    errors.push('Missing "**Target Repo / Paths:**" scope declaration');
  }
  if (!/\*\*Report Path:\*\*/i.test(content)) {
    errors.push('Missing "**Report Path:**"');
  }
  if (!/^##\s+Goal\b/im.test(content)) {
    errors.push('Missing "## Goal" section');
  }
  if (!/^##\s+Constraints(?:\s*&\s*Out-of-Scope)?\b/im.test(content)) {
    errors.push('Missing "## Constraints" section');
  }
  if (!/^##\s+Acceptance Criteria\b/im.test(content)) {
    errors.push('Missing "## Acceptance Criteria" section');
  }
  if (!/ASSIST|Max Retries/i.test(content)) {
    warnings.push('Missing 2-Strike ASSIST loop-breaker instruction');
  }
  if (!/^\s*[-*]\s*(?:\*\*)?(?:Reuse|New spawn):/m.test(content)) {
    errors.push('Missing "**Reuse:** <pane-id>" or "**New spawn:** <reason>"');
  }
  if (!/^\s*[-*]\s*(?:\*\*)?(?:Device|Device check):/m.test(content)) {
    warnings.push('Missing "**Device:**" / device-status check (recommended for dispatch)');
  }

  if (!/^\s*-\s*\*\*Skills:\*\*/m.test(content)) {
    warnings.push('Missing "**Skills:**" metadata (name the skills loaded, or "none" + why)');
  }

  if (!/^\s*-\s*\*\*Callback:\*\*/m.test(content)) {
    errors.push('Missing "**Callback:**" metadata (task taker must reply to Master via hc send)');
  }

  return { ok: errors.length === 0, filePath, errors, warnings };
}

export function lintBriefFile(filePath: string): BriefLintResult {
  if (!fs.existsSync(filePath)) {
    return { ok: false, filePath, errors: [`Brief not found: ${filePath}`], warnings: [] };
  }
  return lintBriefContent(fs.readFileSync(filePath, 'utf8'), filePath);
}

const isCli =
  process.argv[1] &&
  normalizePathForCompare(path.resolve(process.argv[1])) ===
    normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));

if (isCli) {
  const target = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const asJson = process.argv.includes('--json');
  if (!target) {
    console.error('Usage: bun scripts/cli/lint-brief.ts <path-to-brief.md> [--json]');
    process.exit(1);
  }
  const res = lintBriefFile(path.resolve(target));
  if (asJson) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    console.log(`[lint-brief] PASS ${res.filePath}${res.warnings.length ? ` (${res.warnings.length} warning(s))` : ''}`);
    for (const w of res.warnings) console.log(`  WARN: ${w}`);
  } else {
    console.error(`[lint-brief] FAIL ${res.filePath}:`);
    for (const e of res.errors) console.error(`  ERROR: ${e}`);
    for (const w of res.warnings) console.error(`  WARN: ${w}`);
  }
  process.exit(res.ok ? 0 : 2);
}
