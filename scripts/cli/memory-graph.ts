#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, atomicWriteText, getRootDir, getUserPrefsDir, resolveStateReadPath } from '../lib/common.js';
import { AgentMemoryClient } from '../lib/agent-memory-client.js';
import { withLock } from '../lib/state-store.js';
import {
  buildLearningGraph,
  computeLearningGraphFingerprint,
  explainLearningNode,
  findLearningPath,
  searchLearningNodes,
  type LearningGraph,
  type LearningNode,
  type LearningNodeKind,
} from '../lib/learning-graph.js';
import { banner, bar, card, DEFAULT_THEME, sparkline, statusPill } from '../lib/ascii-ui.js';

const USAGE = `Usage: bun scripts/cli/memory-graph.ts [command] [options]

Commands:
  build                    Build and persist the learning graph (default)
  stats                    Print graph statistics
  list                     List nodes (filter with --kind/--project)
  query <text>             Search nodes by keyword
  explain <node>           Show one node and its neighbours
  path <from> <to>         Shortest path between two nodes
  journey                  Print the recent learning timeline

Options:
  --root <dir>             AI Town root (default: repository root)
  --out <dir>              Output directory (default: memory/graph)
  --user-dir <dir>         Personal preferences root (default: .personal)
  --kind <kind>            skill | project | town | preference | agent-memory
  --project <name>         Only nodes tagged project:<name>
  --limit <n>              Max results for list/query (default 20)
  --days <n>               Journey window (default 30)
  --no-agent-memory        Skip Tier 3 entries
  --agent-memory-limit <n> Max Tier 3 entries to read (default 2000)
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

function graphDir(root: string): string {
  return path.dirname(resolveStateReadPath(root, 'cache/memory-graph/graph.json', 'memory/graph/graph.json'));
}

function graphFile(root: string, outDir: string): string {
  return path.join(outDir === graphDir(root) ? outDir : path.resolve(outDir), 'graph.json');
}

export function readPersistedGraph(file: string): LearningGraph | null {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as LearningGraph;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isPersistedGraphStale(graph: LearningGraph, root: string, userPrefsDir?: string): boolean {
  if (!graph.sourceFingerprint) return true;
  const agentMemoryCount = graph.nodes.filter((node) => node.kind === 'agent-memory').length;
  const currentFingerprint = computeLearningGraphFingerprint({
    root,
    userPrefsDir: userPrefsDir ?? getUserPrefsDir(root),
    agentMemoryCount,
  });
  return graph.sourceFingerprint !== currentFingerprint;
}

export async function loadGraph(root: string, argv: string[], outDir: string): Promise<LearningGraph> {
  const persisted = readPersistedGraph(graphFile(root, outDir));
  if (persisted) {
    const userDir = readOption(argv, '--user-dir');
    const userPrefsDir = userDir ? path.resolve(userDir) : getUserPrefsDir(root);
    if (!isPersistedGraphStale(persisted, root, userPrefsDir)) {
      return persisted;
    }
  }
  return buildGraph(root, argv);
}

async function buildGraph(root: string, argv: string[]): Promise<LearningGraph> {
  const userDir = readOption(argv, '--user-dir');
  const userPrefsDir = userDir ? path.resolve(userDir) : getUserPrefsDir(root);
  const skipAgentMemory = argv.includes('--no-agent-memory');
  const limit = readPositiveIntOption(argv, '--agent-memory-limit');
  const warnings: string[] = [];
  let agentMemory: Awaited<ReturnType<AgentMemoryClient['listRecent']>> = [];

  if (!skipAgentMemory) {
    const client = new AgentMemoryClient({ root });
    try {
      agentMemory = await client.listRecent(limit ?? 2000);
    } catch (err) {
      warnings.push(
        `Tier 3 agent memory unavailable: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      client.close();
    }
  }

  const graph = buildLearningGraph({
    root,
    userPrefsDir,
    ...(agentMemory.length ? { agentMemory } : {}),
  });
  graph.warnings.unshift(...warnings);
  return graph;
}

function topConnected(graph: LearningGraph, limit = 8): Array<{ node: LearningNode; degree: number }> {
  const degrees = new Map<string, number>();
  for (const edge of graph.edges) {
    degrees.set(edge.from, (degrees.get(edge.from) ?? 0) + 1);
    degrees.set(edge.to, (degrees.get(edge.to) ?? 0) + 1);
  }
  return graph.nodes
    .map((node) => ({ node, degree: degrees.get(node.id) ?? 0 }))
    .filter((entry) => entry.degree > 0)
    .sort((a, b) => b.degree - a.degree || a.node.title.localeCompare(b.node.title))
    .slice(0, limit);
}

function shortDate(iso: string): string {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : iso;
}

function renderReport(graph: LearningGraph): string {
  const lines: string[] = [
    '# Learning Graph Report',
    '',
    `Generated: ${graph.generatedAt}`,
    '',
    '> Derived view of ai-town skills, project facts, town lessons, preferences, and Tier 3 agent memory.',
    '> Rebuild with `bun scripts/cli/memory-graph.ts build`; this file is local and gitignored.',
    '',
    '## Stats',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Nodes | ${graph.stats.nodes} |`,
    `| Edges | ${graph.stats.edges} |`,
    `| Density (edges/node) | ${graph.stats.density} |`,
    `| Isolated nodes | ${graph.stats.isolated} (${graph.stats.isolatedPct}%) |`,
    `| Connected components | ${graph.stats.components} |`,
    `| Stale memory nodes | ${graph.stats.stale} |`,
    '',
    'By kind:',
    '',
  ];

  for (const [kind, count] of Object.entries(graph.stats.byKind).sort()) {
    lines.push(`- \`${kind}\`: ${count}`);
  }

  lines.push('', '## Clusters', '');
  for (const cluster of graph.clusters) {
    lines.push(`- **${cluster.label}** (${cluster.kind}): ${cluster.count}`);
  }

  lines.push('', '## Most connected', '');
  const connected = topConnected(graph);
  if (connected.length === 0) {
    lines.push('_No connected nodes yet._');
  } else {
    for (const entry of connected) {
      lines.push(`- \`${entry.node.id}\` — ${entry.node.title} (${entry.degree} edges)`);
    }
  }

  lines.push('', '## Recent learning', '');
  const recent = graph.timeline.slice(-14).reverse();
  if (recent.length === 0) {
    lines.push('_No dated nodes in the last 90 days._');
  } else {
    for (const day of recent) {
      lines.push(`- ${day.date}: ${day.total} node(s), ${day.skills} skill(s), ${day.memories} memory entr(ies)`);
    }
  }

  lines.push('', '## Stale nodes', '');
  const stale = graph.nodes.filter((node) => node.stale);
  if (stale.length === 0) {
    lines.push('_None._');
  } else {
    for (const node of stale) lines.push(`- \`${node.id}\` — ${node.path ?? node.title}`);
  }

  if (graph.warnings.length) {
    lines.push('', '## Warnings', '');
    for (const warning of graph.warnings) lines.push(`- ${warning}`);
  }

  lines.push(
    '',
    '## Suggested queries',
    '',
    '- `bun scripts/cli/memory-graph.ts query "deployment"`',
    '- `bun scripts/cli/memory-graph.ts explain skill:self-learning`',
    '- `bun scripts/cli/memory-graph.ts journey --days 14`',
    '',
  );
  return lines.join('\n');
}

export function writeGraph(root: string, outDir: string, graph: LearningGraph): { json: string; report: string } {
  return withLock(root, 'memory-graph', () => {
    const dir = outDir === path.join(root, 'memory', 'graph') ? outDir : path.resolve(outDir);
    fs.mkdirSync(dir, { recursive: true });
    const json = path.join(dir, 'graph.json');
    const report = path.join(dir, 'GRAPH_REPORT.md');
    atomicWriteJson(json, graph);
    atomicWriteText(report, renderReport(graph));
    return { json, report };
  });
}

function printStats(graph: LearningGraph): void {
  const s = graph.stats;
  const kinds = Object.entries(s.byKind)
    .sort()
    .map(([kind, count]) => `${kind}=${count}`)
    .join('  ');
  const lines: string[] = [
    `Nodes   : ${s.nodes}   Edges:${s.edges}   Density: ${s.density}`,
    `Graph   : ${s.components} components   Isolated: ${s.isolated} (${s.isolatedPct}%)   Stale: ${s.stale}`,
    `Kinds   : ${kinds || '(none)'}`,
  ];
  if (s.topTags.length) {
    lines.push(`Top tags: ${s.topTags.map((tag) => `${tag.tag}(${tag.count})`).join('  ')}`);
  }
  for (const warning of graph.warnings) {
    lines.push(`${statusPill('WARN', 'warn')} ${warning}`);
  }
  console.log(
    card('Learning Graph Stats', lines, {
      theme: DEFAULT_THEME,
      width: 86,
      badge: { text: s.stale > 0 ? `${s.stale} STALE` : 'FRESH', tone: s.stale > 0 ? 'warn' : 'ok' },
    }),
  );
}

function filterNodes(graph: LearningGraph, argv: string[]): LearningNode[] {
  const kind = readOption(argv, '--kind');
  const project = readOption(argv, '--project');
  const limit = readPositiveIntOption(argv, '--limit');
  return graph.nodes
    .filter((node) => (!kind || node.kind === kind))
    .filter((node) => (!project || node.tags.includes(`project:${project}`)))
    .slice(0, limit ?? 20);
}

function printNodeLine(node: LearningNode): void {
  const location = node.path ? ` — ${node.path}` : '';
  console.log(`${node.kind.padEnd(13)} ${node.title}  [${shortDate(node.timestamp)}]${location}`);
}

function printJourney(graph: LearningGraph, days: number): void {
  const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const timeline = graph.timeline.filter((day) => day.date >= cutoff);
  if (timeline.length === 0) {
    console.log(card('Learning Journey', [`No learning recorded in the last ${days} days.`], { theme: DEFAULT_THEME, width: 72 }));
    return;
  }
  const max = Math.max(...timeline.map((day) => day.total), 1);
  console.log(
    banner('LEARNING JOURNEY', {
      subtitle: `Last ${days} days • trend ${sparkline(timeline.map((d) => d.total), { theme: DEFAULT_THEME })}`,
      style: 'slim',
      theme: DEFAULT_THEME,
      width: 84,
    }),
  );
  for (const day of timeline) {
    const detail = [
      day.skills ? `${day.skills} skill` : '',
      day.memories ? `${day.memories} memory` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const meter = bar(day.total, max, { label: day.date, width: 22, theme: DEFAULT_THEME });
    console.log(`${meter} ${String(day.total).padStart(2)}${detail ? `  ${detail}` : ''}`);
  }
  console.log('\nLegend: bar = learning events that day (skills + town lessons + Tier 3 + refreshed project memory).');
}

async function main(argv: string[]): Promise<number> {
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(USAGE);
    return 0;
  }
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'build';
  const root = resolveRoot(argv);
  const outOption = readOption(argv, '--out');
  const outDir = outOption ? path.resolve(outOption) : graphDir(root);

  try {
    if (command === 'build') {
      const graph = await buildGraph(root, argv);
      const files = writeGraph(root, outDir, graph);
      if (argv.includes('--json')) {
        console.log(JSON.stringify({ ...graph, files }, null, 2));
      } else {
        const lines = [
          `Nodes: ${graph.stats.nodes}   Edges: ${graph.stats.edges}   Components:${graph.stats.components}`,
          `JSON  : ${files.json}`,
          `Report: ${files.report}`,
          ...graph.warnings.map((w) => `${statusPill('WARN', 'warn')}${w}`),
        ];
        console.log(
          card('Learning Graph Built', lines, {
            theme: DEFAULT_THEME,
            width: 86,
            badge: { text: 'BUILT', tone: 'ok' },
          }),
        );
      }
      return 0;
    }

    const graph = await loadGraph(root, argv, outDir);
    switch (command) {
      case 'stats': {
        if (argv.includes('--json')) console.log(JSON.stringify(graph.stats, null, 2));
        else printStats(graph);
        return 0;
      }
      case 'list': {
        const nodes = filterNodes(graph, argv);
        if (argv.includes('--json')) console.log(JSON.stringify(nodes, null, 2));
        else {
          if (nodes.length === 0) console.log('No matching nodes.');
          for (const node of nodes) printNodeLine(node);
        }
        return 0;
      }
      case 'query': {
        const query = argv[1] ?? '';
        if (!query || query.startsWith('--')) {
          console.error('query requires a search string');
          return 1;
        }
        const limit = readPositiveIntOption(argv, '--limit');
        const kindRaw = readOption(argv, '--kind');
        const kind = kindRaw ? (kindRaw as LearningNodeKind) : undefined;
        const project = readOption(argv, '--project') ?? undefined;
        const hits = searchLearningNodes(graph, query, limit ?? 20, {
          ...(kind ? { kind } : {}),
          ...(project ? { project } : {}),
        });
        if (argv.includes('--json')) console.log(JSON.stringify(hits, null, 2));
        else if (hits.length === 0) console.log('No matches.');
        else for (const hit of hits) console.log(`${hit.score.toFixed(4).padStart(7)}  ${hit.node.kind.padEnd(13)} ${hit.node.title}`);
        return 0;
      }
      case 'explain': {
        const reference = argv[1] ?? '';
        if (!reference || reference.startsWith('--')) {
          console.error('explain requires a node id or title');
          return 1;
        }
        const result = explainLearningNode(graph, reference);
        if (!result) {
          console.error(`No node matches "${reference}"`);
          return 1;
        }
        if (argv.includes('--json')) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          const { node } = result;
          console.log(`${node.id}`);
          console.log(`  title:     ${node.title}`);
          console.log(`  kind:      ${node.kind}`);
          console.log(`  category:  ${node.category}`);
          console.log(`  timestamp: ${shortDate(node.timestamp)}`);
          console.log(`  path:      ${node.path ?? '(agent memory)'}`);
          console.log(`  tags:      ${node.tags.join(', ')}`);
          console.log(`  stale:     ${node.stale ? 'yes' : 'no'}`);
          console.log(`  body:      ${node.body.replace(/\s+/g, ' ').slice(0, 240)}${node.body.length > 240 ? '…' : ''}`);
          console.log('  neighbours:');
          if (result.neighbours.length === 0) console.log('    (none)');
          for (const neighbour of result.neighbours) {
            console.log(`    ${neighbour.edge.kind.padEnd(8)} ${String(neighbour.edge.weight).padStart(2)}  ${neighbour.node.kind.padEnd(13)} ${neighbour.node.title}`);
          }
        }
        return 0;
      }
      case 'path': {
        const from = argv[1] ?? '';
        const to = argv[2] ?? '';
        if (!from || !to || from.startsWith('--') || to.startsWith('--')) {
          console.error('path requires <from> and <to>');
          return 1;
        }
        const nodes = findLearningPath(graph, from, to);
        if (!nodes) {
          console.error('No path found within 6 hops.');
          return 1;
        }
        if (argv.includes('--json')) console.log(JSON.stringify(nodes, null, 2));
        else console.log(nodes.map((node) => `${node.kind}:${node.title}`).join(' -> '));
        return 0;
      }
      case 'journey': {
        const days = readPositiveIntOption(argv, '--days');
        if (days === null) {
          console.error('--days must be a positive integer');
          return 1;
        }
        if (argv.includes('--json')) console.log(JSON.stringify(graph.timeline, null, 2));
        else printJourney(graph, days ?? 30);
        return 0;
      }
      default: {
        console.error(`Unknown command: ${command}`);
        console.error(USAGE);
        return 1;
      }
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  process.exit(await main(process.argv.slice(2)));
}
