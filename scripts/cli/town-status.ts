#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir, normalizePathForCompare } from '../lib/common.js';
import { readEvents } from '../lib/event-log.js';
import { getRecentSpawns } from '../lib/spawn-ledger.js';
import { summarizeState } from './town-loop.js';
import { bar, card as renderCard, DEFAULT_THEME, dim, statusPill, table } from '../lib/ascii-ui.js';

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
  const scorecard = buildScorecard(root);
  if (asJson) {
    console.log(JSON.stringify(scorecard, null, 2));
  } else {
    const t = scorecard.tasks;
    const r = scorecard.rates;
    const hasAlert = t.assistRequested > 0 || t.failed > 0 || scorecard.events.corruptLines > 0;
    const badge = hasAlert
      ? { text: t.assistRequested > 0 ? `${t.assistRequested} ASSIST` : 'ATTENTION', tone: 'warn' as const }
      : { text: t.running > 0 ? `${t.running} ACTIVE` : 'HEALTHY', tone: 'ok' as const };

    const taskParts = [
      `${t.total} total`,
      t.running > 0 ? statusPill(`${t.running} running`, 'info') : dim('0 running'),
      dim(`${t.done} done`),
      t.assistRequested > 0 ? statusPill(`${t.assistRequested} assist`, 'warn') : dim('0 assist'),
      t.failed > 0 ? statusPill(`${t.failed} failed`, 'err') : dim('0 failed'),
    ];
    const lines: string[] = [
      `Tasks   : ${taskParts.join('  ')}`,
      bar(Math.round(r.completionRate * 100), 100, { label: 'Complete', width: 24, theme: DEFAULT_THEME }),
      r.verifyPassRate !== null
        ? bar(Math.round(r.verifyPassRate * 100), 100, { label: 'Verified', width: 24, theme: DEFAULT_THEME })
        : 'Verified: n/a',
      `Rates   : assist=${r.assistRate}  orphan=${r.orphanRate}  median=${scorecard.medianDurationSeconds ?? 'n/a'}s`,
      `Events  : ${scorecard.events.total} logged  (corrupt=${scorecard.events.corruptLines})`,
    ];

    console.log(renderCard('AI Town Scorecard', lines, { theme: DEFAULT_THEME, width: 84, badge }));

    if (scorecard.recentSpawns.length > 0) {
      console.log('');
      console.log(
        table(
          ['Pane', 'Command', 'Status', 'Timestamp'],
          scorecard.recentSpawns.map((s) => [
            s.pane,
            s.command,
            statusPill(s.status.toUpperCase(), s.status === 'failed' ? 'err' : 'ok'),
            s.ts.slice(0, 19).replace('T', ' '),
          ]),
          { theme: DEFAULT_THEME, maxWidth: 92 },
        ),
      );
    }
  }
}
