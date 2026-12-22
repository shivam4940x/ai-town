#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dir, '..', '..');
const CONFIG_PATH = path.join(ROOT, 'configs', 'model-tiers.json');
const TIERS = ['fast', 'medium', 'high'] as const;
export type Tier = (typeof TIERS)[number];

export interface TierConfig {
  description: string;
  policy: string;
}

export interface ProviderConfig {
  kind: string;
  baseUrl?: string | null;
  provider?: string;
  configured?: boolean;
}

export interface ModelTiersConfig {
  version: number;
  defaultTier: Tier;
  tiers: Record<Tier, TierConfig>;
  providers: Record<string, ProviderConfig>;
  agents: Record<string, Partial<Record<Tier, string | null>>>;
  routing?: { minPassRate?: number };
  notes?: Record<string, string>;
}

export interface Resolution {
  agent: string;
  tier: Tier;
  model: string;
  provider: string;
  baseUrl: string | null;
  freshSession: true;
  reason: string;
  briefPath?: string | null;
  command: string[];
}

export function loadConfig(configPath = CONFIG_PATH): ModelTiersConfig {
  const raw = fs.readFileSync(configPath, 'utf8');
  const config = JSON.parse(raw) as ModelTiersConfig;
  for (const tier of TIERS) {
    if (!config.tiers?.[tier]) throw new Error(`Missing tier "${tier}" in ${configPath}`);
  }
  return config;
}

const HIGH_PATTERN =
  /\b(architect|architecture|multi[- ]file|refactor|migrat(ion|e)|security|debug|ambiguous|complex|performance|redesign|integrat(ion|e)|auth|database|distributed|rewrite)\b/i;
const FAST_PATTERN =
  /\b(single[- ]file|small|docs?|format|rename|typo|test|boilerplate|well[- ]defined|simple|comment|lint|summar(ization|y))\b/i;

/** Conservative heuristic: explicit high signals win, then clear fast signals, else medium. */
export function suggestTier(brief: string): Tier {
  const text = brief ?? '';
  if (HIGH_PATTERN.test(text)) return 'high';
  if (FAST_PATTERN.test(text)) return 'fast';
  return 'medium';
}

export function resolveModel(opts: {
  agent: string;
  tier?: Tier | 'auto';
  briefText?: string;
  briefPath?: string | null;
  model?: string | null;
  config?: ModelTiersConfig;
}): Resolution {
  const config = opts.config ?? loadConfig();
  const agent = opts.agent.trim();
  const requested = opts.tier ?? config.defaultTier;
  const tier: Tier = requested === 'auto' ? suggestTier(opts.briefText ?? '') : requested;
  if (!TIERS.includes(tier)) throw new Error(`Unknown tier "${requested}" (use fast|medium|high|auto)`);

  const model = opts.model?.trim() || config.agents[agent]?.[tier] || null;
  if (!model) {
    const configured = config.agents[agent];
    const hint = configured
      ? `Configured: ${TIERS.filter((t) => configured[t]).join(', ') || 'none'}`
      : 'Agent not in model-tiers.json';
    throw new Error(`No ${tier} model configured for agent "${agent}". ${hint}. Use --model <model-id> to override.`);
  }

  const provider = config.providers[agent] ?? { kind: 'opencode' };
  const reason =
    opts.tier === 'auto'
      ? `auto -> ${tier} from brief signals`
      : `explicit ${tier} tier`;
  const base: Resolution = {
    agent,
    tier,
    model,
    provider: provider.kind ?? 'opencode',
    baseUrl: provider.baseUrl ?? null,
    freshSession: true,
    reason,
    briefPath: opts.briefPath ?? null,
    command: [],
  };
  base.command = buildCommand(base);
  return base;
}

function buildCommand(res: Resolution): string[] {
  const agent = res.agent;
  const model = res.model;
  const brief = res.briefPath ? `Read ${res.briefPath} and execute it. Write the report to the path in the brief.` : 'Read the assigned task brief and execute it. Write the report to the path in the brief.';
  switch (agent) {
    case 'opencode':
      return ['opencode', 'run', '--model', model, '--auto', '--title', `town-${res.agent}-${res.tier}`, ...(res.briefPath ? ['--file', res.briefPath] : []), brief];
    case 'kilo':
      return ['kilo', 'run', '--model', model, '--auto', '--title', `town-${res.agent}-${res.tier}`, brief];
    case 'pi':
      return ['pi', '--model', model, brief];
    case 'claude':
      return ['claude', '--model', model, brief];
    case 'agy':
      return ['agy', '--model', model, brief];
    case 'hermes':
      return ['hermes', 'chat', '--oneshot', '-q', brief, '-m', model];
    case 'cline':
      return ['cline', '-m', model, brief];
    default:
      throw new Error(`No command template for agent "${agent}"`);
  }
}

function quote(value: string): string {
  return /^[A-Za-z0-9_./:=,-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

export function commandString(command: string[]): string {
  return command.map(quote).join(' ');
}

export function buildHcCommand(res: Resolution, opts: { name?: string; cwd?: string } = {}): string[] {
  const name = opts.name ?? `town-${res.agent}-${res.tier}`;
  const cmd = ['hc', 'run', '--bg', '--name', name];
  if (opts.cwd) cmd.push('--cwd', opts.cwd);
  cmd.push(...res.command);
  return cmd;
}

// ── WP-4.3 data-driven routing over town/agents.json ──────────────────────
export const DEFAULT_MIN_PASS_RATE = 0.7;

export interface RegistryAgent {
  roles?: string[];
  tier?: string;
  pass_rate?: Record<string, number | null>;
}

export interface HarnessSuggestion {
  harness: string;
  tier: Tier;
  pass_rate: number | null;
  min_tier: Tier;
  reason: string;
}

const tierIndex = (t: unknown) => Math.max(0, TIERS.indexOf(t as Tier));

/**
 * Cheapest harness whose roles include `role` and pass_rate[kind] >= minPassRate.
 * From reject #2 on, only tiers above `currentTier` qualify. Unknown (null) rates are a fallback only.
 */
export function suggestHarness(
  agents: Record<string, RegistryAgent>,
  opts: { role: string; kind: string; rejects?: number; currentTier?: string | undefined; minPassRate?: number | undefined },
): HarnessSuggestion | null {
  const min = opts.minPassRate ?? DEFAULT_MIN_PASS_RATE;
  const escalate = (opts.rejects ?? 0) >= 2;
  const minIdx = escalate ? Math.min(tierIndex(opts.currentTier) + 1, TIERS.length - 1) : 0;
  const pool = Object.entries(agents)
    .filter(([, a]) => a.roles?.includes(opts.role) && tierIndex(a.tier) >= minIdx)
    .sort(([na, a], [nb, b]) => tierIndex(a.tier) - tierIndex(b.tier) || na.localeCompare(nb));
  const rate = (a: RegistryAgent) => {
    const r = a.pass_rate?.[opts.kind];
    return typeof r === 'number' ? r : null;
  };
  const pick = (entry: [string, RegistryAgent] | undefined, reason: string): HarnessSuggestion | null =>
    entry ? { harness: entry[0], tier: TIERS[tierIndex(entry[1].tier)]!, pass_rate: rate(entry[1]), min_tier: TIERS[minIdx]!, reason } : null;
  const why = escalate ? `; escalated after ${opts.rejects} rejects` : '';
  return pick(pool.find(([, a]) => (rate(a) ?? -1) >= min), `pass_rate[${opts.kind}] >= ${min}${why}`)
    ?? pick(pool.find(([, a]) => rate(a) === null), `no harness >= ${min}; cheapest with unknown pass_rate${why}`)
    ?? pick(pool[0], `no harness >= ${min}; cheapest matching role${why}`);
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        out[arg.slice(2)] = next;
        i++;
      } else {
        out[arg.slice(2)] = 'true';
      }
    }
  }
  return out;
}

function printList(config: ModelTiersConfig): void {
  console.log('Tiers');
  for (const tier of TIERS) {
    console.log(`\n[${tier}] ${config.tiers[tier].description}`);
    console.log(`  ${config.tiers[tier].policy}`);
  }
  console.log('\nAgents');
  for (const [agent, tiers] of Object.entries(config.agents)) {
    const parts = TIERS.filter((t) => tiers[t]).map((t) => `${t}=${tiers[t]}`);
    const status = config.providers[agent]?.configured === false ? ' [unconfigured; use --model]' : '';
    console.log(`  ${agent}${status}: ${parts.join(' | ') || 'none'}`);
  }
}

function main(): void {
  const command = process.argv[2] ?? 'list';
  const args = parseArgs(process.argv.slice(3));
  const config = loadConfig();

  if (command === 'list') {
    printList(config);
    return;
  }

  if (command !== 'resolve') {
    console.error('Usage: bun scripts/cli/model-router.ts list | resolve --agent <harness> --tier <fast|medium|high|auto> [--brief <file>] [--model <id>] [--json] [--hc [--name <p>] [--cwd <path>]]');
    process.exit(2);
  }

  const agent = args.agent;
  if (!agent) throw new Error('--agent is required');
  const briefPath = args.brief ? path.resolve(ROOT, args.brief) : undefined;
  const briefText = briefPath ? fs.readFileSync(briefPath, 'utf8') : '';
  const resolution = resolveModel({
    agent,
    tier: (args.tier as Tier | 'auto') ?? 'auto',
    briefText,
    briefPath: briefPath ?? null,
    model: args.model ?? null,
    config,
  });
  const hc = args.hc === 'true' || args.hc === '';
  const hcOptions: { name?: string; cwd?: string } = {
    ...(args.name ? { name: args.name } : {}),
    ...(args.cwd ? { cwd: args.cwd } : {}),
  };
  const hcCommand = hc ? buildHcCommand(resolution, hcOptions) : resolution.command;

  if (args.json === 'true') {
    console.log(JSON.stringify({ ...resolution, hc: hcCommand }, null, 2));
    return;
  }
  console.log(`agent=${resolution.agent} tier=${resolution.tier} model=${resolution.model} provider=${resolution.provider}`);
  if (resolution.baseUrl) console.log(`baseUrl=${resolution.baseUrl}`);
  console.log(`freshSession=${resolution.freshSession} reason=${resolution.reason}`);
  console.log(`\n${commandString(hcCommand)}`);
}

const isCli =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  try {
    main();
  } catch (err) {
    console.error(`model-router: ${(err as Error).message}`);
    process.exit(1);
  }
}