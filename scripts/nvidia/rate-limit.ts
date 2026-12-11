import { writeProxyLog } from './nvidia-proxy-common.js';

export interface RateLimitConfig {
  maxConcurrent: number;
  minIntervalMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  fallbackModels: string[];
}

export function resolveRateLimitConfig(override?: Partial<RateLimitConfig>): RateLimitConfig {
  const rawFallbacks =
    process.env.NVIDIA_FALLBACK_MODELS ??
    'nvidia/nemotron-3.5-lightning-30b-a3b,minimaxai/minimax-m3.1-flash,z-ai/glm-5.3-flash';
  const fallbackModels =
    override?.fallbackModels ??
    rawFallbacks
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  return {
    maxConcurrent: override?.maxConcurrent ?? Math.max(1, Number(process.env.NVIDIA_MAX_CONCURRENT || 2)),
    minIntervalMs: override?.minIntervalMs ?? Math.max(0, Number(process.env.NVIDIA_MIN_INTERVAL_MS || 300)),
    maxRetries: override?.maxRetries ?? Math.max(0, Number(process.env.NVIDIA_MAX_RETRIES || 3)),
    baseBackoffMs: override?.baseBackoffMs ?? Math.max(10, Number(process.env.NVIDIA_BASE_BACKOFF_MS || 1500)),
    fallbackModels,
  };
}

class ConcurrencyLimiter {
  private active = 0;
  private lastStartMs = 0;
  private queue: Array<() => void> = [];

  async run<T>(maxConcurrent: number, minIntervalMs: number, fn: () => Promise<T>): Promise<T> {
    if (this.active >= maxConcurrent) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      const waitMs = Math.max(0, this.lastStartMs + minIntervalMs - Date.now());
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
      this.lastStartMs = Date.now();
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

const limiter = new ConcurrencyLimiter();

function retryDelayMs(res: Response, attempt: number, baseBackoffMs: number): number {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 15000);
  }
  const exp = baseBackoffMs * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * Math.max(50, baseBackoffMs * 0.25));
  return Math.min(exp + jitter, 15000);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503;
}

/**
 * Execute an upstream NIM call under concurrency/pacing limits, retrying 429/502/503
 * with backoff and failing over across configured fallback models on persistent 429.
 */
export async function executeWithRateLimitAndFallback(
  primaryModel: string,
  doFetch: (model: string) => Promise<Response>,
  override?: Partial<RateLimitConfig>
): Promise<{ response: Response; model: string }> {
  const cfg = resolveRateLimitConfig(override);
  const candidates = [primaryModel, ...cfg.fallbackModels.filter((m) => m && m !== primaryModel)];

  let lastRes: Response | null = null;
  let lastModel = primaryModel;

  for (let ci = 0; ci < candidates.length; ci++) {
    const model = candidates[ci]!;
    if (ci > 0) {
      writeProxyLog('info', `[fallback] ${primaryModel} -> ${model} after rate-limit`);
    }

    const retriesForModel = ci === 0 ? cfg.maxRetries : Math.min(1, cfg.maxRetries);
    for (let attempt = 0; attempt <= retriesForModel; attempt++) {
      const res = await limiter.run(cfg.maxConcurrent, cfg.minIntervalMs, () => doFetch(model));
      lastRes = res;
      lastModel = model;

      if (!isRetryableStatus(res.status)) {
        return { response: res, model };
      }

      if (attempt < retriesForModel) {
        const delay = retryDelayMs(res, attempt, cfg.baseBackoffMs);
        writeProxyLog('info', `[retry] model=${model} status=${res.status} attempt=${attempt + 1}/${retriesForModel} wait=${delay}ms`);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  return { response: lastRes!, model: lastModel };
}
