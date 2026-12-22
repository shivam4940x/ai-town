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

/** Validate a v2 task.md brief before dispatching to a worker harness. */
export function lintBriefContent(content: string, filePath = '<inline>'): BriefLintResult {
  // v2 task.md (front-matter id: T-YYMMDD-NN): delegate to task.ts lint rules.
  if (/^---\s*\n/.test(content) && /id:\s*T-\d{6}-\d{2}(?:\.\d+)?/.test(content)) {
    const issues = lintTaskDoc(parseMarkdownDoc(content), filePath);
    return lintIssuesToResult(issues, filePath);
  }

  return {
    ok: false,
    filePath,
    errors: ['Legacy v1 brief format is retired (WP-3.2); use v2 task.md front-matter (`bun scripts/cli/task.ts new`).'],
    warnings: [],
  };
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
