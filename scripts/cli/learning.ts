#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getRootDir, resolveStateReadPath } from '../lib/common.js';
import { AgentMemoryClient } from '../lib/agent-memory-client.js';
import { runLeakCheck } from './leak-check.js';
import {
  LearningError,
  applyLearningProposal,
  archiveLearningProposal,
  learningStatus,
  readLearningLedger,
  rejectLearningProposal,
  reviewLearningReports,
  rollbackLearningEntry,
  suggestPrunes,
  writeLearningProposal,
  exportTown,
  importTown,
  type LearningProposal,
} from '../lib/learning.js';

const USAGE = `Usage: bun scripts/cli/learning.ts <command> [options]

Commands:
  review                   Scan temp/reports , work/T-*/report.md and work/_archive/legacy/reports for explicit Learning Proposal blocks  
  apply <proposal.json>    Apply a reviewed proposal to town memory (and Tier 3 if requested)
  reject <proposal.json>   Move a proposal out of pending/ without applying it
  status                   Pending proposals, ledger counts, stale memory, graph
  ledger                   Print the append-only learning ledger
  rollback <ledger-id>     Restore a town-memory file from its pre-apply backup
  prune                    List stale/isolated memory to review (report-only)
  export-town              Export scope:town agent-memory entries to memory/town/learnings.jsonl
  import-town              Import memory/town/learnings.jsonl into agent-memory (idempotent by id)

Options:
  --root <dir>             AI Town root (default: repository root)
  --role <role>            master or ops (required for apply; or set AI_TOWN_ROLE)
  --since <days|date>      review window (default 7 days)
  --all                    review every report
  --no-write               review without saving the proposal
  --dry-run                apply without writing
  --reason <text>          why a proposal was rejected (stored beside it)
  --no-agent-memory        skip Tier 3 writes/reads
  --commit                 stage only memory/town/LEARNINGS.md, run leak-check, and commit
  --push                   also git push after commit (default off; config learnings.autoPush default false)
  --title <title>          commit title (default: first applied symptom)
  --limit <n>              ledger rows (default 20)
  --json                   Machine-readable output
  -h, --help               Show this help`;

function readOption(argv: string[], name: string): string | null {
  const idx = argv.indexOf(name);
  if (idx === -1) return null;
  const value = argv[idx + 1];
  return typeof value === 'string' && !value.startsWith('--') ? value : null;
}

function readPositiveIntOption(argv: string[], name: string): number | null | undefined {
  const idx = argv.indexOf(name);
  if (idx === -1) return undefined;
  const raw = argv[idx + 1];
  if (typeof raw !== 'string' || raw.startsWith('--')) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function resolveRoot(argv: string[]): string {
  const raw = readOption(argv, '--root');
  return raw ? path.resolve(raw) : getRootDir(import.meta.url);
}

function resolveRole(argv: string[]): string | undefined {
  return readOption(argv, '--role') ?? (process.env.AI_TOWN_ROLE?.trim() || undefined);
}

function parseSince(argv: string[]): Date | undefined {
  const raw = readOption(argv, '--since');
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) return new Date(Date.now() - Number(raw) * 24 * 3600 * 1000);
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) throw new LearningError('invalid-since', `Invalid --since value: ${raw}`);
  return new Date(parsed);
}

function printProposal(proposal: LearningProposal, saved: string | null): void {
  console.log(`Proposal: ${proposal.entries.length} entr(ies), ${proposal.skipped.length} skipped.`);
  for (const entry of proposal.entries) {
    console.log(`  ${entry.id}  tier ${entry.tier}  project:${entry.project}  ${entry.symptom}`);
    console.log(`    source: ${entry.source}  confidence: ${entry.confidence}`);
  }
  for (const skipped of proposal.skipped) {
    console.log(`  SKIP ${skipped.source}: ${skipped.reason}`);
  }
  if (saved) console.log(`Saved: ${saved}`);
  else console.log('Nothing new to save (entries already applied or pending).');
}

function main(argv: string[]): Promise<number> {
  return run(argv);
}

async function run(argv: string[]): Promise<number> {
  if (argv.includes('-h') || argv.includes('--help') || argv.length === 0) {
    console.log(USAGE);
    return argv.length === 0 ? 1 : 0;
  }
  const command = argv[0]!;
  const root = resolveRoot(argv);
  const json = argv.includes('--json');

  try {
    switch (command) {
      case 'review': {
        const since = parseSince(argv) ?? (argv.includes('--all') ? undefined : new Date(Date.now() - 7 * 24 * 3600 * 1000));
        const proposal = reviewLearningReports({
          root,
          ...(argv.includes('--all') ? { all: true } : {}),
          ...(since ? { since } : {}),
        });
        const saved = argv.includes('--no-write') ? null : writeLearningProposal(root, proposal);
        if (json) {
          console.log(JSON.stringify({ proposal, saved }, null, 2));
        } else {
          printProposal(proposal, saved);
        }
        return 0;
      }

      case 'apply': {
        const file = argv[1];
        if (!file || file.startsWith('--')) {
          console.error('apply requires a proposal JSON file');
          return 1;
        }
        const proposalPath = path.resolve(root, file);
        if (!fs.existsSync(proposalPath)) {
          console.error(`Proposal not found: ${proposalPath}`);
          return 1;
        }
        const proposal = JSON.parse(fs.readFileSync(proposalPath, 'utf8')) as LearningProposal;
        const role = resolveRole(argv);
        const dryRun = argv.includes('--dry-run');
        const needsTier3 = proposal.entries.some((entry) => entry.tier === 3);
        const skipAgentMemory = argv.includes('--no-agent-memory') || dryRun || !needsTier3;

        let client: AgentMemoryClient | null = null;
        let store: ((request: { content: string; category: string; tags: string[] }) => Promise<{ id: string }>) | undefined;
        if (!skipAgentMemory) {
          client = new AgentMemoryClient({ root });
          store = async (request) => {
            const memory = await client!.store(request);
            return { id: memory.id };
          };
        }

        try {
          const result = await applyLearningProposal({
            root,
            proposal,
            role,
            dryRun,
            ...(store ? { agentMemoryStore: store } : {}),
          });
          const archived =
            !dryRun && result.applied.length > 0 && result.skipped.length === 0
              ? archiveLearningProposal(root, proposalPath)
              : null;

          let committed: { committed: boolean; pushed: boolean; title: string } | null = null;
          if (argv.includes('--commit') && !dryRun && result.applied.length > 0) {
            const title =
              readOption(argv, '--title') ??
              proposal.entries[0]?.symptom?.slice(0, 60).replace(/\s+/g, ' ') ??
              'learnings';
            const learningsFile = path.join(root, 'memory', 'town', 'LEARNINGS.md');
            // Stage only the committed town learnings file.
            const add = spawnSync('git', ['add', 'memory/town/LEARNINGS.md'], { cwd: root, encoding: 'utf8' });
            if (add.status !== 0) throw new Error(`git add failed: ${add.stderr}`);
            // G1/G2 pre-commit gate on staged content.
            const leak = runLeakCheck({ root, staged: true });
            if (!leak.ok) {
              const hits = leak.hits.map((h) => `${h.file}:${h.line} [${h.kind}] ${h.term}`).join('\n');
              throw new Error(`leak-check blocked commit:\n${hits}`);
            }
            const commit = spawnSync(
              'git',
              ['commit', '-m', `docs(learnings): ${title}`],
              { cwd: root, encoding: 'utf8' },
            );
            if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr}`);
            let pushed = false;
            if (argv.includes('--push')) {
              const push = spawnSync('git', ['push'], { cwd: root, encoding: 'utf8' });
              if (push.status !== 0) throw new Error(`git push failed: ${push.stderr}`);
              pushed = true;
            }
            committed = { committed: true, pushed, title };
          }

          if (json) {
            console.log(JSON.stringify({ ...result, archived, committed }, null, 2));
          } else {
            console.log(`${dryRun ? 'DRY RUN — ' : ''}applied ${result.applied.length}, skipped ${result.skipped.length}.`);
            for (const entry of result.applied) {
              console.log(`  OK   ${entry.entryId}  tier ${entry.tier}  ${entry.target}${entry.memoryId ? `  (${entry.memoryId})` : ''}`);
            }
            for (const entry of result.skipped) {
              console.log(`  SKIP ${entry.entryId}: ${entry.reason}`);
            }
            if (archived) console.log(`  Archived proposal: ${archived}`);
            if (committed) console.log(`  Committed: ${committed.title}${committed.pushed ? ' (pushed)' : ''}`);
          }
          return result.skipped.length && result.applied.length === 0 ? 2 : 0;
        } finally {
          client?.close();
        }
      }

      case 'reject': {
        const file = argv[1];
        if (!file || file.startsWith('--')) {
          console.error('reject requires a proposal JSON file');
          return 1;
        }
        const reason = readOption(argv, '--reason') ?? undefined;
        const rejected = rejectLearningProposal(root, file, reason);
        if (json) console.log(JSON.stringify({ rejected }, null, 2));
        else console.log(`Rejected proposal: ${rejected}`);
        return 0;
      }

      case 'status': {
        const status = learningStatus(root);
        if (json) {
          console.log(JSON.stringify(status, null, 2));
        } else {
          console.log(`Pending proposals: ${status.pendingProposals.length}`);
          for (const proposal of status.pendingProposals) {
            console.log(`  ${proposal.file}  (${proposal.entries} entries, ${proposal.createdAt || 'unknown'})`);
          }
          console.log(`Applied learnings: ${status.applied}  Rollbacks: ${status.rolledBack}`);
          console.log(`Last applied: ${status.lastAppliedAt ?? 'never'}`);
          console.log(`Stale memory: ${status.staleMemory.length}`);
          for (const file of status.staleMemory) {
            console.log(`  ${file.path}  updated ${file.updated ?? 'unknown'} (${file.daysSinceUpdate ?? '?'}d)`);
          }
          console.log(
            `Graph: ${status.graph.exists ? `${status.graph.nodes} nodes / ${status.graph.edges} edges (${status.graph.generatedAt ?? 'unknown'})` : 'not built'}`,
          );
        }
        return 0;
      }

      case 'ledger': {
        const limit = readPositiveIntOption(argv, '--limit');
        if (limit === null) {
          console.error('--limit must be a positive integer');
          return 1;
        }
        const entries = readLearningLedger(root).slice(-(limit ?? 20));
        if (json) {
          console.log(JSON.stringify(entries, null, 2));
        } else if (entries.length === 0) {
          console.log('Ledger is empty.');
        } else {
          for (const entry of entries) {
            console.log(
              `${entry.id}  ${entry.at}  ${entry.action.padEnd(8)}  tier ${entry.tier ?? '-'}  ${entry.project ?? '-'}  ${entry.entryId ?? '-'}${entry.note ? `  ${entry.note}` : ''}`,
            );
          }
        }
        return 0;
      }

      case 'rollback': {
        const ledgerId = argv[1];
        if (!ledgerId || ledgerId.startsWith('--')) {
          console.error('rollback requires a ledger id');
          return 1;
        }
        const result = rollbackLearningEntry({ root, ledgerId });
        if (json) console.log(JSON.stringify(result, null, 2));
        else console.log(`Restored ${result.restored} (rollback ${result.rollbackId}).`);
        return 0;
      }

      case 'prune': {
        const suggestions = suggestPrunes(root);
        if (json) {
          console.log(JSON.stringify(suggestions, null, 2));
        } else if (suggestions.length === 0) {
          console.log('Nothing to prune.');
        } else {
          console.log('Report-only suggestions. Nothing was deleted.');
          for (const suggestion of suggestions) {
            console.log(`  ${suggestion.kind.padEnd(14)} ${suggestion.target}  — ${suggestion.reason}`);
          }
        }
        return 0;
      }

      case 'export-town': {
        const result = await exportTown(root);
        if (json) console.log(JSON.stringify(result, null, 2));
        else console.log(`Exported ${result.exported} scope:town entry(ies) to ${result.path}`);
        return 0;
      }

      case 'import-town': {
        const result = await importTown(root);
        if (json) console.log(JSON.stringify(result, null, 2));
        else console.log(`Imported ${result.imported} entry(ies) (${result.skipped} already present).`);
        return 0;
      }

      default:
        console.error(`Unknown command: ${command}`);
        console.error(USAGE);
        return 1;
    }
  } catch (err) {
    if (err instanceof LearningError) {
      console.error(`${err.code}: ${err.message}`);
      return 1;
    }
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  process.exit(await main(process.argv.slice(2)));
}
