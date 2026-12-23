#!/usr/bin/env bun
// Thin CLI dispatcher for the town task CLI.
// All logic lives in scripts/lib/task/{shared,gates,drift,verify,facts,suggest,lifecycle}.ts.
// This file re-exports the public API for tests/other importers and owns argv parsing + dispatch.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir } from '../lib/common.js';
import { TransitionName } from '../lib/task-model.js';

// Local imports for use in main() (also re-exported below)
import {
  fail,
} from '../lib/task/shared.js';
import {
  verifyPack,
} from '../lib/task/verify.js';
import { cmdFact } from '../lib/task/facts.js';
import { cmdSuggest } from '../lib/task/suggest.js';
import {
  cmdNew, cmdLint, cmdBoard, cmdArchive, cmdTransition,
  cmdArtifactNew, cmdAccept, cmdHandoff,
  parseOptions, collectPositionals, printHelp,
} from '../lib/task/lifecycle.js';
import { cmdDrift } from '../lib/task/drift.js';

const TRANSITION_NAMES = new Set<TransitionName>([
  'ready', 'claim', 'heartbeat', 'block', 'await-user', 'resume', 'submit',
  'verify', 'close', 'reject', 'archive',
]);

// ── Re-export public API ──────────────────────────────────────────────────────

export type { CliOptions, BoardRow, TransitionRun } from '../lib/task/shared.js';

export {
  EMPTY_TREE_SHA,
  fail,
  ensureDir,
  runGitCmd,
  resolveTaskGitRepo,
  readReportFrontmatter,
  resolveTargetCommit,
  resolveReproCommit,
  readFrontmatterFile,
  writeFrontmatterFile,
  matchesScope,
  normalizeIdInput,
  resolveTaskFile,
  requireTask,
  countRejects,
  getFlag,
} from '../lib/task/shared.js';

export {
  reportHasCommit,
  runProofWithTimeout,
  checkBugfixTestFirst,
  checkVerifierTier,
  closeProofRerun,
} from '../lib/task/gates.js';

export {
  resolveDriftBase,
  analyzeTaskDrift,
  formatDriftText,
  cmdDrift,
} from '../lib/task/drift.js';

export {
  tierMaxChars,
  glossaryTerms,
  readProjectProfile,
  renderRoleIdentity,
  writeTaskContext,
  verifyPack,
} from '../lib/task/verify.js';

export { cmdFact } from '../lib/task/facts.js';
export { cmdSuggest } from '../lib/task/suggest.js';

export {
  cmdNew,
  cmdLint,
  cmdBoard,
  cmdArchive,
  cmdTransition,
  countNumberedSteps,
  cmdArtifactNew,
  cmdAccept,
  cmdHandoff,
  collectBoard,
  renderBoardTable,
  parseOptions,
  collectPositionals,
  printHelp,
  formatIssues,
  resolveIdentity,
  runGuards,
  callbackMessage,
  parseMetricNumber,
} from '../lib/task/lifecycle.js';

// ── CLI entry point ───────────────────────────────────────────────────────────

function main(): void {
  const root = process.env.TOWN_ROOT ? path.resolve(process.env.TOWN_ROOT) : getRootDir(import.meta.url);
  const argv = process.argv.slice(2);
  const command = argv[0];
  const options = parseOptions(argv);
  const positionals = collectPositionals(argv, options);
  const positional = positionals[0];

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printHelp();
    return;
  }

  if (command === 'new') {
    cmdNew(root, options);
    return;
  }
  if (command === 'lint') {
    cmdLint(root, positional, options);
    return;
  }
  if (command === 'board') {
    cmdBoard(root, options);
    return;
  }
  if (command === 'archive') {
    cmdArchive(root, options);
    return;
  }
  if (command === 'fact') {
    cmdFact(root, positionals, options);
    return;
  }
  if (command === 'intent' || command === 'spec' || command === 'plan') {
    cmdArtifactNew(command as 'intent' | 'spec' | 'plan', root, positionals, options);
    return;
  }
  if (command === 'accept') {
    cmdAccept(root, positionals, options);
    return;
  }
  if (command === 'verify-pack') {
    const vId = positionals[0];
    if (!vId) fail('verify-pack requires <id>');
    verifyPack(root, vId);
    return;
  }
  if (command === 'drift') {
    cmdDrift(root, positional, {
      ...(options.base !== undefined ? { base: options.base } : {}),
      ...(options.commit !== undefined ? { commit: options.commit } : {}),
      ...(options.json ? { json: true } : {}),
    });
    return;
  }
  if (command === 'handoff') {
    cmdHandoff(root, positional, options, argv);
    return;
  }
  if (command === 'suggest') {
    cmdSuggest(root, positional, options);
    return;
  }
  if (TRANSITION_NAMES.has(command as TransitionName)) {
    cmdTransition(root, command as TransitionName, positional, positionals, options, argv);
    return;
  }
  fail(`Unknown command: ${command}`);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = fileURLToPath(import.meta.url);
if (entry === self) {
  try {
    main();
  } catch (err) {
    console.error(`task: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
