// WP-4.5 per-harness usage traces. Only Claude Code exposes usage on disk today; others return null.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface HarnessUsage {
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

export interface UsageOptions {
  /** Directory holding the session `*.jsonl` files. Defaults per harness. */
  dir?: string | undefined;
  cwd?: string | undefined;
}

/** Claude Code stores sessions under `~/.claude/projects/<cwd with non-alphanumerics as '-'>`. */
export function claudeProjectDir(cwd = process.cwd(), home = os.homedir()): string {
  return path.join(home, '.claude', 'projects', path.resolve(cwd).replace(/[^A-Za-z0-9]/g, '-'));
}

/** Sum `message.usage` over the newest session JSONL; one count per message id (streamed blocks repeat it). */
export function claudeUsage(opts: UsageOptions = {}): HarnessUsage | null {
  const dir = opts.dir ?? process.env.TOWN_CLAUDE_USAGE_DIR ?? claudeProjectDir(opts.cwd);
  if (!fs.existsSync(dir)) return null;
  const newest = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  if (!newest) return null;
  const out: HarnessUsage = { model: null, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 };
  const seen = new Set<string>();
  let found = false;
  for (const line of fs.readFileSync(path.join(dir, newest.f), 'utf8').split(/\r?\n/)) {
    if (!line.includes('"usage"')) continue;
    let msg: any;
    try { msg = JSON.parse(line)?.message; } catch { continue; }
    const u = msg?.usage;
    if (!u || typeof u !== 'object') continue;
    if (typeof msg.id === 'string') {
      if (seen.has(msg.id)) continue;
      seen.add(msg.id);
    }
    found = true;
    if (typeof msg.model === 'string') out.model = msg.model;
    out.input_tokens += Number(u.input_tokens) || 0;
    out.output_tokens += Number(u.output_tokens) || 0;
    out.cache_read_tokens += Number(u.cache_read_input_tokens) || 0;
    out.cache_write_tokens += Number(u.cache_creation_input_tokens) || 0;
  }
  return found ? out : null;
}

/** usage() per harness adapter; harnesses without an on-disk usage source map to null. */
export const USAGE_ADAPTERS: Record<string, (opts?: UsageOptions) => HarnessUsage | null> = {
  claude: claudeUsage,
  'claude-code': claudeUsage,
  opencode: () => null,
  kilo: () => null,
  pi: () => null,
  agy: () => null,
  antigravity: () => null,
  hermes: () => null,
  kiro: () => null,
  cline: () => null,
};

export function usage(harness: string, opts: UsageOptions = {}): HarnessUsage | null {
  return USAGE_ADAPTERS[harness]?.(opts) ?? null;
}
