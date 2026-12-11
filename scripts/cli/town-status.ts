#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir, normalizePathForCompare } from '../lib/common.js';
import { readEvents } from '../lib/event-log.js';
import { getRecentSpawns } from '../lib/spawn-ledger.js';
import { summarizeState } from './town-loop.js';

export interface TownScorecard {
  generatedAt: string;
  tasks: {
    total: number;
    running: number;
    assistRequested: number;
    done: number;
    failed: number;
    orphaned: number;
  };
  rates: {
    assistRate: number;
    orphanRate: number;
    completionRate: number;
    verifyPassRate: number | null;
  };
  medianDurationSeconds: number | null;
  events: {
    total: number;
    corruptLines: number;
    byType: Record<string, number>;
  };
  recentSpawns: Array<{ pane: string; ts: string; command: string; status: string }>;
}

export function buildScorecard(root: string): TownScorecard {
  const summary = summarizeState(root);
  const { events, corruptLines } = readEvents(root, Number.MAX_SAFE_INTEGER);

  const byType: Record<string, number> = {};
  for (const ev of events) {
    byType[ev.type] = (byType[ev.type] || 0) + 1;
  }

  const orphanedCount = summary.failed.filter((t) => /orphaned/i.test(t.lastAssistReason || '')).length;
  const total = summary.total;
  const assistedCount = summary.tasks.filter((t) => t.interventions > 0).length;

  const durationsSec: number[] = [];
  for (const t of summary.done) {
    const start = Date.parse(t.createdAt);
    const end = Date.parse(t.updatedAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      durationsSec.push((end - start) / 1000);
    }
  }
  durationsSec.sort((a, b) => a - b);
  const medianDurationSeconds =
    durationsSec.length === 0
      ? null
      : durationsSec.length % 2 === 1
        ? durationsSec[(durationsSec.length - 1) / 2]!
        : (durationsSec[durationsSec.length / 2 - 1]! + durationsSec[durationsSec.length / 2]!) / 2;

  const verifyDir = path.join(root, 'temp', 'verify');
  let verifyPassRate: number | null = null;
  if (fs.existsSync(verifyDir)) {
    const verifyFiles = fs.readdirSync(verifyDir).filter((f) => f.endsWith('.json'));
    if (verifyFiles.length > 0) {
      let passed = 0;
      for (const f of verifyFiles) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(verifyDir, f), 'utf8'));
          if (parsed?.ok !== false) passed++;
        } catch {
          // Ignore malformed entry in scorecard calculation.
        }
      }
      verifyPassRate = Number((passed / verifyFiles.length).toFixed(3));
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    tasks: {
      total,
      running: summary.running.length,
      assistRequested: summary.assistRequested.length,
      done: summary.done.length,
      failed: summary.failed.length,
      orphaned: orphanedCount,
    },
    rates: {
      assistRate: total ? Number((assistedCount / total).toFixed(3)) : 0,
      orphanRate: total ? Number((orphanedCount / total).toFixed(3)) : 0,
      completionRate: total ? Number((summary.done.length / total).toFixed(3)) : 0,
      verifyPassRate,
    },
    medianDurationSeconds: medianDurationSeconds !== null ? Number(medianDurationSeconds.toFixed(2)) : null,
    events: {
      total: events.length,
      corruptLines,
      byType,
    },
    recentSpawns: getRecentSpawns(root, 5).map(({ pane, ts, command, status }) => ({ pane, ts, command, status })),
  };
}

const isCli =
  process.argv[1] &&
  normalizePathForCompare(path.resolve(process.argv[1])) ===
    normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));

if (isCli) {
  const root = getRootDir(import.meta.url);
  const asJson = process.argv.includes('--json');
  const card = buildScorecard(root);
  if (asJson) {
    console.log(JSON.stringify(card, null, 2));
  } else {
    console.log(
      `[town-status] tasks=${card.tasks.total} (running=${card.tasks.running}, assist=${card.tasks.assistRequested}, done=${card.tasks.done}, failed=${card.tasks.failed}, orphaned=${card.tasks.orphaned})`,
    );
    console.log(
      `[town-status] rates: completion=${card.rates.completionRate} assist=${card.rates.assistRate} orphan=${card.rates.orphanRate} verifyPass=${card.rates.verifyPassRate ?? 'n/a'} medianDuration=${card.medianDurationSeconds ?? 'n/a'}s`,
    );
    console.log(`[town-status] events=${card.events.total} (corrupt=${card.events.corruptLines})`);
  }
}
