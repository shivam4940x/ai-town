import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteJson } from '../common.js';

const LOCK_WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  if (ms <= 0) return;
  Atomics.wait(LOCK_WAIT_BUF, 0, 0, ms);
}

function sanitizeLockKey(key: string): string {
  const cleaned = key.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'default';
}

export interface LockOptions {
  staleMs?: number;
  timeoutMs?: number;
}

/** Execute `fn` while holding an atomic mkdir-based lock under `temp/.locks/`. */
export function withLock<T>(root: string, key: string, fn: () => T, opts: LockOptions = {}): T {
  const staleMs = opts.staleMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const locksDir = path.join(root, 'temp', '.locks');
  const lockDir = path.join(locksDir, `${sanitizeLockKey(key)}.lock`);
  fs.mkdirSync(locksDir, { recursive: true });

  const deadline = Date.now() + timeoutMs;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const ownerFile = path.join(lockDir, 'owner.json');
  let acquired = false;

  while (!acquired) {
    try {
      fs.mkdirSync(lockDir);
      acquired = true;
      try {
        fs.writeFileSync(
          ownerFile,
          JSON.stringify({ pid: process.pid, acquiredAt: Date.now(), token }),
          'utf8',
        );
      } catch {
        // Metadata write is best-effort; dir creation owns the lock.
      }
    } catch (err: any) {
      const code = err?.code;
      if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for lock "${key}" (${lockDir}): ${code}`);
        }
        sleepSync(10 + Math.floor(Math.random() * 25));
        continue;
      }
      if (code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockDir);
        if (Date.now() - stat.mtimeMs > staleMs) {
          // Atomically claim the stale lock directory via rename before deleting so two
          // waiters cannot both steal and delete a third waiter's newly acquired lock.
          const tombstone = `${lockDir}.stale.${process.pid}.${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
          try {
            fs.renameSync(lockDir, tombstone);
            fs.rmSync(tombstone, { recursive: true, force: true });
          } catch {
            // Another waiter already claimed/removed the stale lock or it is busy; retry.
          }
          continue;
        }
      } catch {
        // Lock disappeared between EEXIST and stat; retry immediately.
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock "${key}" (${lockDir})`);
      }
      sleepSync(10 + Math.floor(Math.random() * 25));
    }
  }

  try {
    return fn();
  } finally {
    try {
      let owned = true;
      if (fs.existsSync(ownerFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
          if (parsed?.token && parsed.token !== token) {
            owned = false;
          }
        } catch {
          // If owner.json is unreadable, still clean up our lock dir.
        }
      }
      if (owned) {
        fs.rmSync(lockDir, { recursive: true, force: true });
      }
    } catch {
      // Best-effort cleanup.
    }
  }
}

/** Read JSON safely; on corruption, quarantine the file to `*.corrupt.<ts>` instead of wiping it. */
export function readJsonQuarantine<T>(
  filePath: string,
  fallback: T,
): { data: T; quarantinedPath?: string } {
  if (!fs.existsSync(filePath)) return { data: fallback };
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return { data: JSON.parse(raw) as T };
  } catch {
    let quarantinedPath = `${filePath}.corrupt.${Date.now()}`;
    if (fs.existsSync(quarantinedPath)) {
      quarantinedPath = `${quarantinedPath}-${Math.random().toString(16).slice(2, 6)}`;
    }
    try {
      fs.renameSync(filePath, quarantinedPath);
    } catch {
      return { data: fallback };
    }
    return { data: fallback, quarantinedPath };
  }
}

/** Atomically write JSON with pretty formatting. */
export function writeJson(filePath: string, data: unknown): void {
  atomicWriteJson(filePath, data);
}
