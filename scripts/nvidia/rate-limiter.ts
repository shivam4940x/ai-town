import { writeProxyLog } from './nvidia-proxy-common.js';

export interface RateLimiterConfig {
  maxConcurrent: number;
  minIntervalMs: number;
  maxRpm: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  jitterRatio: number;
}

export interface RateLimiterStats {
  inFlight: number;
  queued: number;
  rpmUsed: number;
  maxRpm: number;
  maxConcurrent: number;
  cooldownRemainingMs: number;
  totalRequests: number;
  total429s: number;
  total5xxRetries: number;
  retries: number;
  retriedSuccesses: number;
  aborted: number;
}

export interface RateLimiterDeps {
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function readEnvInt(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= min ? Math.floor(parsed) : fallback;
}

export function defaultRateLimiterConfig(): RateLimiterConfig {
  return {
    maxConcurrent: readEnvInt('NVIDIA_MAX_CONCURRENT', 2, 1),
    minIntervalMs: readEnvInt('NVIDIA_MIN_INTERVAL_MS', 1500, 0),
    maxRpm: readEnvInt('NVIDIA_MAX_RPM', 36, 1),
    maxRetries: readEnvInt('NVIDIA_MAX_RETRIES', 4, 0),
    baseBackoffMs: readEnvInt('NVIDIA_429_BASE_MS', 5000, 100),
    maxBackoffMs: readEnvInt('NVIDIA_429_MAX_MS', 60000, 500),
    jitterRatio: 0.25,
  };
}

export function parseRetryAfterMs(headerVal: string | null, nowMs: number, maxMs: number): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (!trimmed) return null;
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(maxMs, Math.ceil(asSeconds * 1000));
  }
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    return Math.min(maxMs, Math.max(0, asDate - nowMs));
  }
  return null;
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class NimRateLimiter {
  private readonly cfg: RateLimiterConfig;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly random: () => number;

  private inFlight = 0;
  private waitQueue: Array<{ resolve: () => void; reject: (err: unknown) => void; cleanup: () => void }> = [];
  private paceChain: Promise<void> = Promise.resolve();
  private lastDispatchAt = 0;
  private cooldownUntil = 0;
  private windowTimestamps: number[] = [];

  private stats = {
    totalRequests: 0,
    total429s: 0,
    total5xxRetries: 0,
    retries: 0,
    retriedSuccesses: 0,
    aborted: 0,
  };

  constructor(config: Partial<RateLimiterConfig> = {}, deps: RateLimiterDeps = {}) {
    this.cfg = { ...defaultRateLimiterConfig(), ...config };
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? defaultSleep;
    this.random = deps.random ?? (() => Math.random());
  }

  private pruneWindow(nowMs: number): void {
    const cutoff = nowMs - 60_000;
    while (this.windowTimestamps.length > 0 && this.windowTimestamps[0]! <= cutoff) {
      this.windowTimestamps.shift();
    }
  }

  private acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      this.stats.aborted++;
      return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }
    if (this.inFlight < this.cfg.maxConcurrent) {
      this.inFlight++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = {
        resolve: () => {
          entry.cleanup();
          resolve();
        },
        reject: (err: unknown) => {
          entry.cleanup();
          reject(err);
        },
        cleanup: () => {
          signal?.removeEventListener('abort', onAbort);
        },
      };
      const onAbort = () => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx !== -1) this.waitQueue.splice(idx, 1);
        this.stats.aborted++;
        entry.reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waitQueue.push(entry);
    });
  }

  private releaseSlot(): void {
    const next = this.waitQueue.shift();
    if (next) {
      next.resolve();
      return;
    }
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  private waitForPace(signal?: AbortSignal): Promise<void> {
    const run = async () => {
      while (true) {
        if (signal?.aborted) {
          this.stats.aborted++;
          throw signal.reason ?? new DOMException('Aborted', 'AbortError');
        }
        const nowMs = this.now();
        this.pruneWindow(nowMs);

        const cooldownWait = Math.max(0, this.cooldownUntil - nowMs);
        const intervalWait =
          this.lastDispatchAt > 0 ? Math.max(0, this.lastDispatchAt + this.cfg.minIntervalMs - nowMs) : 0;
        const rpmWait =
          this.windowTimestamps.length >= this.cfg.maxRpm
            ? Math.max(1, this.windowTimestamps[0]! + 60_000 - nowMs)
            : 0;

        const waitMs = Math.max(cooldownWait, intervalWait, rpmWait);
        if (waitMs <= 0) {
          const stamped = this.now();
          this.lastDispatchAt = stamped;
          this.windowTimestamps.push(stamped);
          return;
        }
        await this.sleep(waitMs, signal);
      }
    };

    const next = this.paceChain.then(run, run);
    // Keep chain alive even if this caller aborts
    this.paceChain = next.catch(() => {});
    return next;
  }

  private computeBackoffMs(res: Response | null, attempt: number): number {
    const nowMs = this.now();
    const retryAfter = res ? parseRetryAfterMs(res.headers.get('retry-after'), nowMs, this.cfg.maxBackoffMs) : null;
    if (retryAfter !== null) {
      const jitter = Math.floor(this.random() * Math.min(1000, this.cfg.baseBackoffMs * this.cfg.jitterRatio));
      return Math.min(this.cfg.maxBackoffMs, retryAfter + jitter);
    }
    const exp = Math.min(this.cfg.maxBackoffMs, this.cfg.baseBackoffMs * Math.pow(2, attempt));
    const jitter = Math.floor(this.random() * exp * this.cfg.jitterRatio);
    return Math.min(this.cfg.maxBackoffMs, exp + jitter);
  }

  async execute(
    fn: (signal?: AbortSignal) => Promise<Response>,
    opts: { signal?: AbortSignal | undefined; label?: string | undefined } = {}
  ): Promise<Response> {
    this.stats.totalRequests++;
    const label = opts.label || 'nim';
    let hadRetry = false;

    for (let attempt = 0; attempt <= this.cfg.maxRetries; attempt++) {
      await this.acquireSlot(opts.signal);
      let res: Response;
      try {
        await this.waitForPace(opts.signal);
        res = await fn(opts.signal);
      } catch (err: any) {
        this.releaseSlot();
        if (opts.signal?.aborted || err?.name === 'AbortError' || attempt >= this.cfg.maxRetries) {
          throw err;
        }
        hadRetry = true;
        this.stats.retries++;
        const waitMs = this.computeBackoffMs(null, attempt);
        writeProxyLog('error', `[rate-limit] ${label} network error attempt=${attempt + 1} wait=${waitMs}ms: ${err?.message || err}`);
        await this.sleep(waitMs, opts.signal);
        continue;
      }
      this.releaseSlot();

      if (!RETRYABLE_STATUSES.has(res.status)) {
        if (hadRetry && res.ok) this.stats.retriedSuccesses++;
        return res;
      }

      if (res.status === 429) this.stats.total429s++;
      else this.stats.total5xxRetries++;

      const waitMs = this.computeBackoffMs(res, attempt);
      this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + waitMs);

      if (attempt >= this.cfg.maxRetries) {
        writeProxyLog('error', `[rate-limit] ${label} exhausted retries (${res.status}) after ${attempt + 1} attempts`);
        return res;
      }

      hadRetry = true;
      this.stats.retries++;
      writeProxyLog(
        'info',
        `[rate-limit] ${label} status=${res.status} attempt=${attempt + 1}/${this.cfg.maxRetries + 1} cooldown=${waitMs}ms`
      );
      try {
        await res.body?.cancel();
      } catch {
        // ignore body cancel errors
      }
      await this.sleep(waitMs, opts.signal);
    }

    throw new Error('Unreachable retry loop exit');
  }

  fetchWithLimit(url: string, init: RequestInit, label = 'nim'): Promise<Response> {
    const signal = init.signal ?? undefined;
    return this.execute(
      (sig) => fetch(url, sig !== undefined ? { ...init, signal: sig } : init),
      signal !== undefined ? { signal, label } : { label }
    );
  }

  getStats(): RateLimiterStats {
    const nowMs = this.now();
    this.pruneWindow(nowMs);
    return {
      inFlight: this.inFlight,
      queued: this.waitQueue.length,
      rpmUsed: this.windowTimestamps.length,
      maxRpm: this.cfg.maxRpm,
      maxConcurrent: this.cfg.maxConcurrent,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - nowMs),
      ...this.stats,
    };
  }

  reset(): void {
    this.inFlight = 0;
    this.waitQueue = [];
    this.paceChain = Promise.resolve();
    this.lastDispatchAt = 0;
    this.cooldownUntil = 0;
    this.windowTimestamps = [];
    this.stats = {
      totalRequests: 0,
      total429s: 0,
      total5xxRetries: 0,
      retries: 0,
      retriedSuccesses: 0,
      aborted: 0,
    };
  }
}

export const nimLimiter = new NimRateLimiter();
