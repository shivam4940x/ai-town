import fs from 'node:fs';
import path from 'node:path';

/**
 * Spawn Ledger — records `hc run` / `hc send` outcomes in `temp/spawn-ledger.json`.
 * Borrowed from Hermes `process_identity.py` pattern: keyed by (pane, ts), corrupt
 * files are quarantined (renamed to `.corrupt-<ts>`) instead of silently discarded.
 */

export interface SpawnEntry {
  pane: string;
  ts: string;
  command: 'hc_run' | 'hc_send' | string;
  args?: string;
  exitCode?: number;
  status: 'started' | 'sent' | 'failed';
}

export interface SpawnLedger {
  version: 1;
  entries: SpawnEntry[];
}

const LEDGER_MAX_ENTRIES = 100;

function ledgerPath(rootDir: string): string {
  return path.join(rootDir, 'temp', 'spawn-ledger.json');
}

function quarantineCorrupt(filePath: string): void {
  const corruptPath = `${filePath}.corrupt-${Date.now()}`;
  try {
    fs.renameSync(filePath, corruptPath);
  } catch {
    // Best-effort quarantine.
  }
}

function readLedger(rootDir: string): SpawnLedger {
  const p = ledgerPath(rootDir);
  if (!fs.existsSync(p)) return { version: 1, entries: [] };
  let raw: string;
  try {
    raw = fs.readFileSync(p, 'utf8');
  } catch {
    return { version: 1, entries: [] };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.entries)) {
      return parsed as SpawnLedger;
    }
    quarantineCorrupt(p);
    return { version: 1, entries: [] };
  } catch {
    quarantineCorrupt(p);
    return { version: 1, entries: [] };
  }
}

function writeLedger(rootDir: string, ledger: SpawnLedger): void {
  const p = ledgerPath(rootDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(ledger, null, 2), 'utf8');
}

/** Record a spawn/send entry in the ledger. Corrupt files are quarantined, not silently dropped. */
export function recordSpawnLedgerEntry(rootDir: string, entry: SpawnEntry): void {
  try {
    const ledger = readLedger(rootDir);
    // Replace existing entry with same (pane, ts) key, or append.
    const key = `${entry.pane}:${entry.ts}`;
    const idx = ledger.entries.findIndex((e) => `${e.pane}:${e.ts}` === key);
    if (idx >= 0) {
      ledger.entries[idx] = entry;
    } else {
      ledger.entries.push(entry);
    }
    // Trim to last LEDGER_MAX_ENTRIES.
    if (ledger.entries.length > LEDGER_MAX_ENTRIES) {
      ledger.entries = ledger.entries.slice(-LEDGER_MAX_ENTRIES);
    }
    writeLedger(rootDir, ledger);
  } catch {
    // Best-effort; never block caller.
  }
}

/** Return the N most recent ledger entries (most recent last). */
export function getRecentSpawns(rootDir: string, limit = 10): SpawnEntry[] {
  try {
    const ledger = readLedger(rootDir);
    return ledger.entries.slice(-limit);
  } catch {
    return [];
  }
}
