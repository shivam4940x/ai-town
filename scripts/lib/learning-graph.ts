import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { checkFreshnessFromFrontmatter, parseSimpleFrontmatter } from './memory.js';
import { hasStateHome, resolveStateReadPath } from './common.js';

/**
 * Native learning graph for ai-town memory.
 *
 * The graph is a derived, read-only view over what the town has actually
 * learned: skills, project memory, town memory, personal preferences, and
 * Tier 3 agent-memory entries. Nothing here writes memory.
 */

export type LearningNodeKind = 'skill' | 'project' | 'town' | 'preference' | 'agent-memory';

export interface LearningNode {
  id: string;
  kind: LearningNodeKind;
  title: string;
  category: string;
  body: string;
  /** Path relative to the town root (POSIX separators). */
  path: string | null;
  timestamp: string;
  tags: string[];
  related: string[];
  stale: boolean;
  meta: Record<string, string | number | boolean>;
}

export interface LearningEdge {
  from: string;
  to: string;
  kind: 'explicit' | 'lexical';
  weight: number;
}

export interface LearningCluster {
  id: string;
  label: string;
  kind: 'node-kind' | 'project';
  count: number;
}

export interface LearningGraphStats {
  nodes: number;
  edges: number;
  density: number;
  isolated: number;
  isolatedPct: number;
  components: number;
  stale: number;
  byKind: Record<string, number>;
  topTags: Array<{ tag: string; count: number }>;
}

export interface LearningTimelineDay {
  date: string;
  skills: number;
  memories: number;
  total: number;
}

export interface LearningGraph {
  version: 1;
  generatedAt: string;
  sourceFingerprint?: string;
  nodes: LearningNode[];
  edges: LearningEdge[];
  clusters: LearningCluster[];
  timeline: LearningTimelineDay[];
  stats: LearningGraphStats;
  warnings: string[];
}

export interface AgentMemoryInput {
  id: string;
  content: string;
  category: string;
  tags: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface BuildLearningGraphOptions {
  root: string;
  userPrefsDir?: string;
  now?: Date;
  agentMemory?: AgentMemoryInput[];
  /** Exclude the `_example` project template. Default true. */
  excludeExampleProject?: boolean;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can', 'had',
  'her', 'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how',
  'its', 'may', 'new', 'now', 'old', 'see', 'two', 'way', 'who', 'boy', 'did',
  'she', 'use', 'with', 'that', 'this', 'from', 'they', 'will', 'would', 'there',
  'their', 'what', 'about', 'when', 'which', 'your', 'them', 'then', 'than',
  'into', 'only', 'also', 'such', 'some', 'more', 'most', 'other', 'each',
  'have', 'been', 'were', 'does', 'been', 'being', 'over', 'under', 'after',
  'before', 'because', 'while', 'where', 'these', 'those', 'should', 'could',
  'must', 'never', 'always', 'still', 'just', 'don', 'doesn', 'isn', 'aren',
  'wasn', 'weren', 'won', 'wouldn', 'couldn', 'shouldn', 'use', 'used', 'using',
  'file', 'files', 'path', 'paths', 'note', 'notes', 'memory', 'agent', 'agents',
]);

const MAX_BODY_CHARS = 1200;
const MAX_TITLE_CHARS = 80;
const MAX_LEXICAL_EDGES_PER_NODE = 3;
const MIN_LEXICAL_OVERLAP = 2;

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}

function relativePath(root: string, filePath: string): string {
  return toPosix(path.relative(root, filePath));
}

function stripFrontmatter(text: string): string {
  return text.replace(FRONTMATTER_RE, '').trim();
}

function firstLine(text: string, maxChars: number): string {
  const line = text.split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? '';
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}

function excerpt(text: string, maxChars: number = MAX_BODY_CHARS): string {
  const trimmed = text.trim();
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}…` : trimmed;
}

function parseList(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const inner =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(',')
    .map((value) => value.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

function nodeId(prefix: string, value: string): string {
  const safe = value
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${prefix}:${safe}`;
}

function fingerprint(value: string): string {
  return createHash('sha256').update(value.trim()).digest('hex').slice(0, 12);
}

function readTimestamp(filePath: string, updated: unknown, fallback: Date): string {
  if (typeof updated === 'string' && updated.trim()) {
    const parsed = Date.parse(updated.trim());
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  try {
    return fs.statSync(filePath).mtime.toISOString();
  } catch {
    return fallback.toISOString();
  }
}

function makeNode(input: {
  id: string;
  kind: LearningNodeKind;
  title: string;
  category: string;
  body: string;
  relativePath: string | null;
  timestamp: string;
  tags: string[];
  related: string[];
  stale: boolean;
  meta: Record<string, string | number | boolean>;
}): LearningNode {
  return {
    id: input.id,
    kind: input.kind,
    title: input.title,
    category: input.category,
    body: excerpt(input.body),
    path: input.relativePath,
    timestamp: input.timestamp,
    tags: [...new Set(input.tags)],
    related: [...new Set(input.related)],
    stale: input.stale,
    meta: input.meta,
  };
}

function readSkillNodes(root: string, now: Date, warnings: string[]): LearningNode[] {
  const skillsDir = path.join(root, 'skills');
  if (!fs.existsSync(skillsDir)) return [];
  const nodes: LearningNode[] = [];
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(skillsDir, entry.name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    try {
      const text = fs.readFileSync(file, 'utf8');
      const fm = parseSimpleFrontmatter(text);
      const body = stripFrontmatter(text);
      const name = typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : entry.name;
      const tags = parseList(fm.tags);
      if (!tags.some((tag) => tag.startsWith('type:'))) tags.push('type:skill');
      nodes.push(
        makeNode({
          id: nodeId('skill', name),
          kind: 'skill',
          title: name,
          category: typeof fm.category === 'string' && fm.category.trim() ? fm.category.trim() : 'skill',
          body,
          relativePath: relativePath(root, file),
          timestamp: readTimestamp(file, fm.updated, now),
          tags,
          related: [...parseList(fm.related_skills), ...parseList(fm.related)],
          stale: checkFreshnessFromFrontmatter(file, fm, 365, now.getTime()).stale,
          meta: {
            dir: entry.name,
            pinned: fm.pinned === 'true' || fm.pinned === 'yes',
          },
        }),
      );
    } catch (err) {
      warnings.push(`skill ${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return nodes;
}

function readProjectNodes(
  root: string,
  now: Date,
  excludeExampleProject: boolean,
  warnings: string[],
): LearningNode[] {
  const projectsDir = resolveStateReadPath(root, 'memory/projects', 'memory/projects');
  if (!fs.existsSync(projectsDir)) return [];
  const nodes: LearningNode[] = [];
  for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (excludeExampleProject && entry.name === '_example') continue;
    for (const fileName of ['README.md', 'notes.md']) {
      const file = path.join(projectsDir, entry.name, fileName);
      if (!fs.existsSync(file)) continue;
      try {
        const text = fs.readFileSync(file, 'utf8');
        const fm = parseSimpleFrontmatter(text);
        const body = stripFrontmatter(text);
        const tags = [`project:${entry.name}`, 'tier:2', ...parseList(fm.tags)];
        nodes.push(
          makeNode({
            id: nodeId('project', `${entry.name}-${fileName.replace(/\.md$/i, '')}`),
            kind: 'project',
            title: `${entry.name}/${fileName}`,
            category: 'project',
            body,
            relativePath: relativePath(root, file),
            timestamp: readTimestamp(file, fm.updated, now),
            tags,
            related: parseList(fm.related),
            stale: checkFreshnessFromFrontmatter(file, fm, 30, now.getTime()).stale,
            meta: { project: entry.name, file: fileName },
          }),
        );
      } catch (err) {
        warnings.push(`project ${entry.name}/${fileName}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return nodes;
}

function splitTownSections(body: string): Array<{ heading: string; body: string }> {
  const lines = body.split(/\r?\n/);
  const sections: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;

  for (const line of lines) {
    const match = line.match(/^##\s+(.+)$/);
    if (match) {
      if (current) sections.push(current);
      current = { heading: match[1]!.trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push(current);

  return sections.map((section) => ({
    heading: section.heading,
    body: section.lines.join('\n').trim(),
  }));
}

function readTownNodes(root: string, now: Date, warnings: string[]): LearningNode[] {
  const townDir = resolveStateReadPath(root, 'memory/town', 'memory/town');
  if (!fs.existsSync(townDir)) return [];
  const nodes: LearningNode[] = [];
  for (const entry of fs.readdirSync(townDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    const file = path.join(townDir, entry.name);
    try {
      const text = fs.readFileSync(file, 'utf8');
      const fm = parseSimpleFrontmatter(text);
      const body = stripFrontmatter(text);
      const baseTags = ['tier:town', 'scope:town', ...parseList(fm.tags)];
      const relPath = relativePath(root, file);
      const timestamp = readTimestamp(file, fm.updated, now);
      const related = parseList(fm.related);
      const stale = checkFreshnessFromFrontmatter(file, fm, 30, now.getTime()).stale;
      const baseName = entry.name.replace(/\.md$/i, '');
      const sections = splitTownSections(body);

      if (sections.length === 0) {
        nodes.push(
          makeNode({
            id: nodeId('town', baseName),
            kind: 'town',
            title: `town/${entry.name}`,
            category: 'town',
            body,
            relativePath: relPath,
            timestamp,
            tags: baseTags,
            related,
            stale,
            meta: { file: entry.name },
          }),
        );
        continue;
      }

      const seenIds = new Map<string, number>();
      for (const section of sections) {
        const projectMatch = section.heading.match(/^project:\s*([^\s#]+)/i);
        const projectName = projectMatch?.[1]?.trim() || null;
        const tags = [...baseTags];
        if (projectName) tags.push(`project:${projectName}`);
        const baseId = nodeId('town', `${baseName}-${section.heading}`);
        const count = (seenIds.get(baseId) ?? 0) + 1;
        seenIds.set(baseId, count);
        const id = count === 1 ? baseId : `${baseId}-${count}`;

        nodes.push(
          makeNode({
            id,
            kind: 'town',
            title: `town/${entry.name} — ${section.heading}`,
            category: 'town',
            body: section.body || section.heading,
            relativePath: relPath,
            timestamp,
            tags,
            related,
            stale,
            meta: {
              file: entry.name,
              section: section.heading,
              ...(projectName ? { project: projectName } : {}),
            },
          }),
        );
      }
    } catch (err) {
      warnings.push(`town ${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return nodes;
}

function readPreferenceNodes(
  root: string,
  userPrefsDir: string,
  now: Date,
  warnings: string[],
): LearningNode[] {
  const prefsDir = path.join(userPrefsDir, 'preferences');
  if (!fs.existsSync(prefsDir)) return [];
  const nodes: LearningNode[] = [];
  for (const entry of fs.readdirSync(prefsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    const file = path.join(prefsDir, entry.name);
    try {
      const text = fs.readFileSync(file, 'utf8');
      const fm = parseSimpleFrontmatter(text);
      const body = stripFrontmatter(text);
      const tags = ['tier:1', ...parseList(fm.tags)];
      nodes.push(
        makeNode({
          id: nodeId('preference', entry.name.replace(/\.md$/i, '')),
          kind: 'preference',
          title: entry.name,
          category: 'preference',
          body,
          relativePath: toPosix(path.relative(root, file)),
          timestamp: readTimestamp(file, fm.updated, now),
          tags,
          related: parseList(fm.related),
          stale: checkFreshnessFromFrontmatter(file, fm, 90, now.getTime()).stale,
          meta: { file: entry.name },
        }),
      );
    } catch (err) {
      warnings.push(`preference ${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return nodes;
}

function readAgentMemoryNodes(entries: AgentMemoryInput[], now: Date): LearningNode[] {
  return entries.map((entry, index) => {
    const title = firstLine(entry.content, MAX_TITLE_CHARS) || `memory-${index + 1}`;
    const timestamp =
      typeof entry.createdAt === 'string' && Number.isFinite(Date.parse(entry.createdAt))
        ? new Date(entry.createdAt).toISOString()
        : now.toISOString();
    return makeNode({
      id: `memory:${entry.id}`,
      kind: 'agent-memory',
      title,
      category: entry.category || 'other',
      body: entry.content,
      relativePath: null,
      timestamp,
      tags: ['tier:3', ...entry.tags],
      related: [],
      stale: false,
      meta: { memoryId: entry.id, fingerprint: fingerprint(entry.content) },
    });
  });
}

function tokenizeTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/** Tokenize learning text for lexical edges and search. */
export function tokenizeLearningText(text: string): Set<string> {
  return new Set(tokenizeTerms(text));
}

function edgeKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function addEdge(
  edges: Map<string, LearningEdge>,
  from: string,
  to: string,
  kind: LearningEdge['kind'],
  weight: number,
): void {
  if (from === to) return;
  const key = edgeKey(from, to);
  const existing = edges.get(key);
  if (existing) {
    if (kind === 'explicit') {
      existing.kind = 'explicit';
      existing.weight = Math.max(existing.weight, weight);
    } else {
      existing.weight = Math.max(existing.weight, weight);
    }
    return;
  }
  edges.set(key, { from, to, kind, weight });
}

interface NodeLookupIndex {
  nodes: LearningNode[];
  byLowerId: Map<string, LearningNode>;
  byLowerTitle: Map<string, LearningNode>;
  bySlugTitle: Map<string, LearningNode>;
}

function createNodeLookupIndex(nodes: LearningNode[]): NodeLookupIndex {
  const byLowerId = new Map<string, LearningNode>();
  const byLowerTitle = new Map<string, LearningNode>();
  const bySlugTitle = new Map<string, LearningNode>();
  for (const node of nodes) {
    const idLower = node.id.toLowerCase();
    if (!byLowerId.has(idLower)) byLowerId.set(idLower, node);
    const titleLower = node.title.toLowerCase();
    if (!byLowerTitle.has(titleLower)) byLowerTitle.set(titleLower, node);
    const slug = titleLower.replace(/\s+/g, '-');
    if (!bySlugTitle.has(slug)) bySlugTitle.set(slug, node);
  }
  return { nodes, byLowerId, byLowerTitle, bySlugTitle };
}

function resolveNodeReferenceIndexed(index: NodeLookupIndex, reference: string): LearningNode | null {
  const needle = reference.trim().toLowerCase();
  if (!needle) return null;
  const direct = index.byLowerId.get(needle);
  if (direct) return direct;
  const byTitle = index.byLowerTitle.get(needle) ?? index.bySlugTitle.get(needle);
  if (byTitle) return byTitle;
  return (
    index.nodes.find((node) => node.title.toLowerCase().includes(needle)) ??
    index.nodes.find((node) => node.id.toLowerCase().includes(needle)) ??
    null
  );
}

function resolveNodeReference(nodes: LearningNode[], reference: string): LearningNode | null {
  const needle = reference.trim().toLowerCase();
  if (!needle) return null;
  const direct = nodes.find((node) => node.id.toLowerCase() === needle);
  if (direct) return direct;
  const byTitle = nodes.find(
    (node) =>
      node.title.toLowerCase() === needle ||
      node.title.toLowerCase().replace(/\s+/g, '-') === needle,
  );
  if (byTitle) return byTitle;
  return (
    nodes.find((node) => node.title.toLowerCase().includes(needle)) ??
    nodes.find((node) => node.id.toLowerCase().includes(needle)) ??
    null
  );
}

function buildEdges(nodes: LearningNode[]): LearningEdge[] {
  const edges = new Map<string, LearningEdge>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const lookup = createNodeLookupIndex(nodes);

  for (const node of nodes) {
    for (const reference of node.related) {
      const target = resolveNodeReferenceIndexed(lookup, reference);
      if (target) addEdge(edges, node.id, target.id, 'explicit', 10);
    }
    for (const match of node.body.matchAll(/\[\[([^\]]{2,120})\]\]/g)) {
      const target = resolveNodeReferenceIndexed(lookup, match[1] ?? '');
      if (target) addEdge(edges, node.id, target.id, 'explicit', 8);
    }
  }

  const n = nodes.length;
  const nodeTokens: Set<string>[] = new Array(n);
  const lowerTitles: string[] = new Array(n);
  const lowerBodies: string[] = new Array(n);
  const posting = new Map<string, number[]>();

  for (let i = 0; i < n; i += 1) {
    const node = nodes[i]!;
    lowerTitles[i] = node.title.toLowerCase();
    lowerBodies[i] = node.body.toLowerCase();
    const toks = tokenizeLearningText(`${node.title}\n${node.body}\n${node.tags.join(' ')}`);
    nodeTokens[i] = toks;
    for (const token of toks) {
      let list = posting.get(token);
      if (!list) {
        list = [];
        posting.set(token, list);
      }
      list.push(i);
    }
  }

  const candidates: Array<{ from: string; to: string; overlap: number; boost: number }> = [];
  const counts = new Int32Array(n);
  const touched: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const from = nodes[i]!;
    const fromTokens = nodeTokens[i]!;
    touched.length = 0;

    for (const token of fromTokens) {
      const list = posting.get(token);
      if (!list || list.length < 2) continue;
      for (let k = 0; k < list.length; k += 1) {
        const j = list[k]!;
        if (j <= i) continue;
        if (counts[j] === 0) touched.push(j);
        counts[j] = counts[j]! + 1;
      }
    }

    const fromName = lowerTitles[i]!;
    const fromBody = lowerBodies[i]!;
    for (let t = 0; t < touched.length; t += 1) {
      const j = touched[t]!;
      const overlap = counts[j]!;
      counts[j] = 0;
      if (overlap < MIN_LEXICAL_OVERLAP) continue;
      const to = nodes[j]!;
      if (edges.has(edgeKey(from.id, to.id))) continue;
      const boost =
        from.kind !== 'agent-memory' && lowerBodies[j]!.includes(fromName)
          ? 6
          : to.kind !== 'agent-memory' && fromBody.includes(lowerTitles[j]!)
            ? 6
            : 0;
      candidates.push({ from: from.id, to: to.id, overlap, boost });
    }
  }

  candidates.sort(
    (a, b) =>
      b.overlap + b.boost - (a.overlap + a.boost) ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to),
  );
  const perNode = new Map<string, number>();
  for (const candidate of candidates) {
    const fromCount = perNode.get(candidate.from) ?? 0;
    const toCount = perNode.get(candidate.to) ?? 0;
    if (fromCount >= MAX_LEXICAL_EDGES_PER_NODE && toCount >= MAX_LEXICAL_EDGES_PER_NODE) continue;
    if (fromCount >= MAX_LEXICAL_EDGES_PER_NODE) continue;
    if (toCount >= MAX_LEXICAL_EDGES_PER_NODE) continue;
    addEdge(edges, candidate.from, candidate.to, 'lexical', candidate.overlap + candidate.boost);
    perNode.set(candidate.from, fromCount + 1);
    perNode.set(candidate.to, toCount + 1);
  }

  // Drop references that no longer resolve so the JSON stays consistent.
  for (const edge of [...edges.values()]) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) edges.delete(edgeKey(edge.from, edge.to));
  }

  return [...edges.values()].sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
}

function connectedComponents(nodes: LearningNode[], edges: LearningEdge[]): number {
  const parent = new Map<string, string>();
  for (const node of nodes) parent.set(node.id, node.id);
  const find = (id: string): string => {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    return current;
  };
  for (const edge of edges) {
    const a = find(edge.from);
    const b = find(edge.to);
    if (a !== b) parent.set(a, b);
  }
  return new Set(nodes.map((node) => find(node.id))).size;
}

function buildClusters(nodes: LearningNode[]): LearningCluster[] {
  const counts = new Map<string, LearningCluster>();
  for (const node of nodes) {
    const kindKey = `kind:${node.kind}`;
    const kindCluster = counts.get(kindKey) ?? {
      id: kindKey,
      label: node.kind,
      kind: 'node-kind' as const,
      count: 0,
    };
    kindCluster.count += 1;
    counts.set(kindKey, kindCluster);

    for (const tag of node.tags) {
      if (!tag.startsWith('project:')) continue;
      const id = `project:${tag.slice('project:'.length)}`;
      const projectCluster = counts.get(id) ?? {
        id,
        label: tag.slice('project:'.length),
        kind: 'project' as const,
        count: 0,
      };
      projectCluster.count += 1;
      counts.set(id, projectCluster);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

function buildTimeline(nodes: LearningNode[], now: Date): LearningTimelineDay[] {
  const horizon = new Date(now.getTime() - 90 * 24 * 3600 * 1000);
  const days = new Map<string, LearningTimelineDay>();
  for (const node of nodes) {
    const when = new Date(node.timestamp);
    if (!Number.isFinite(when.getTime()) || when < horizon) continue;
    const date = when.toISOString().slice(0, 10);
    const day = days.get(date) ?? { date, skills: 0, memories: 0, total: 0 };
    day.total += 1;
    if (node.kind === 'skill') day.skills += 1;
    if (node.kind === 'agent-memory' || node.kind === 'town') day.memories += 1;
    days.set(date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function collectInputFiles(root: string, userPrefsDir: string, excludeExampleProject: boolean): string[] {
  const files: string[] = [];

  const skillsDir = path.join(root, 'skills');
  if (fs.existsSync(skillsDir)) {
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(skillsDir, entry.name, 'SKILL.md');
      if (fs.existsSync(file)) files.push(file);
    }
  }

  const projectsDir = resolveStateReadPath(root, 'memory/projects', 'memory/projects');
  if (fs.existsSync(projectsDir)) {
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (excludeExampleProject && entry.name === '_example') continue;
      for (const fileName of ['README.md', 'notes.md']) {
        const file = path.join(projectsDir, entry.name, fileName);
        if (fs.existsSync(file)) files.push(file);
      }
    }
  }

  const townDir = resolveStateReadPath(root, 'memory/town', 'memory/town');
  if (fs.existsSync(townDir)) {
    for (const entry of fs.readdirSync(townDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        files.push(path.join(townDir, entry.name));
      }
    }
  }

  const prefsDir = path.join(userPrefsDir, 'preferences');
  if (fs.existsSync(prefsDir)) {
    for (const entry of fs.readdirSync(prefsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        files.push(path.join(prefsDir, entry.name));
      }
    }
  }

  return files;
}

/** Compute a deterministic fingerprint from sorted input paths, mtimes/sizes, and agent-memory count. */
export function computeLearningGraphFingerprint(opts: {
  root: string;
  userPrefsDir?: string;
  excludeExampleProject?: boolean;
  agentMemoryCount?: number;
}): string {
  const root = path.resolve(opts.root);
  const userPrefsDir = opts.userPrefsDir ?? path.join(root, '.personal');
  const excludeExampleProject = opts.excludeExampleProject !== false;
  const files = collectInputFiles(root, userPrefsDir, excludeExampleProject);
  const records: string[] = [];

  for (const file of files) {
    try {
      const stat = fs.statSync(file);
      records.push(`${relativePath(root, file)}:${stat.mtimeMs}:${stat.size}`);
    } catch {
      records.push(`${relativePath(root, file)}:missing`);
    }
  }

  records.sort();
  records.push(`agent-memory:${opts.agentMemoryCount ?? 0}`);
  return createHash('sha256').update(records.join('\n')).digest('hex').slice(0, 16);
}

/** Build the learning graph from files under `root` plus optional Tier 3 entries. */
export function buildLearningGraph(opts: BuildLearningGraphOptions): LearningGraph {
  const root = path.resolve(opts.root);
  const now = opts.now ?? new Date();
  const warnings: string[] = [];
  const userPrefsDir = opts.userPrefsDir ?? path.join(root, '.personal');
  const agentMemory = opts.agentMemory ?? [];
  const excludeExampleProject = opts.excludeExampleProject !== false;
  const sourceFingerprint = computeLearningGraphFingerprint({
    root,
    userPrefsDir,
    excludeExampleProject,
    agentMemoryCount: agentMemory.length,
  });
  const nodes = [
    ...readSkillNodes(root, now, warnings),
    ...readProjectNodes(root, now, excludeExampleProject, warnings),
    ...readTownNodes(root, now, warnings),
    ...readPreferenceNodes(root, userPrefsDir, now, warnings),
    ...readAgentMemoryNodes(agentMemory, now),
  ].sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  const edges = buildEdges(nodes);
  const degrees = new Map<string, number>();
  for (const edge of edges) {
    degrees.set(edge.from, (degrees.get(edge.from) ?? 0) + 1);
    degrees.set(edge.to, (degrees.get(edge.to) ?? 0) + 1);
  }
  const isolated = nodes.filter((node) => (degrees.get(node.id) ?? 0) === 0).length;

  const byKind: Record<string, number> = {};
  for (const node of nodes) byKind[node.kind] = (byKind[node.kind] ?? 0) + 1;

  const tagCounts = new Map<string, number>();
  for (const node of nodes) {
    for (const tag of node.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  const topTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, 10);

  return {
    version: 1,
    generatedAt: now.toISOString(),
    sourceFingerprint,
    nodes,
    edges,
    clusters: buildClusters(nodes),
    timeline: buildTimeline(nodes, now),
    stats: {
      nodes: nodes.length,
      edges: edges.length,
      density: nodes.length ? Number((edges.length / nodes.length).toFixed(2)) : 0,
      isolated,
      isolatedPct: nodes.length ? Number(((isolated / nodes.length) * 100).toFixed(1)) : 0,
      components: connectedComponents(nodes, edges),
      stale: nodes.filter((node) => node.stale).length,
      byKind,
      topTags,
    },
    warnings,
  };
}

export interface LearningSearchHit {
  node: LearningNode;
  score: number;
}

export interface SearchLearningOptions {
  kind?: LearningNodeKind;
  project?: string;
  includeStale?: boolean;
}

const RRF_K = 60;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

/** Rank nodes using Reciprocal Rank Fusion over BM25, exact title/tag/project matches, and freshness. */
export function searchLearningNodes(
  graph: LearningGraph,
  query: string,
  limit = 20,
  opts?: SearchLearningOptions,
): LearningSearchHit[] {
  const queryLower = query.trim().toLowerCase();
  const terms = [...tokenizeLearningText(query)];
  if (terms.length === 0 && !queryLower) return [];

  const candidates = graph.nodes.filter((node) => {
    if (opts?.kind && node.kind !== opts.kind) return false;
    if (opts?.project && !node.tags.includes(`project:${opts.project}`)) return false;
    if (opts?.includeStale === false && node.stale) return false;
    return true;
  });
  if (candidates.length === 0) return [];

  const n = candidates.length;
  const docTokens: string[][] = new Array(n);
  const termFreqs: Map<string, number>[] = new Array(n);
  const df = new Map<string, number>();
  let totalLen = 0;

  for (let i = 0; i < n; i += 1) {
    const node = candidates[i]!;
    const tokens = tokenizeTerms(`${node.title}\n${node.body}\n${node.tags.join(' ')}`);
    docTokens[i] = tokens;
    totalLen += tokens.length;

    const tf = new Map<string, number>();
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    termFreqs[i] = tf;
    for (const token of tf.keys()) {
      df.set(token, (df.get(token) ?? 0) + 1);
    }
  }

  const avgdl = totalLen > 0 ? totalLen / n : 1;

  interface ScoredCandidate {
    node: LearningNode;
    bm25: number;
    exact: number;
    timestampMs: number;
  }

  const matched: ScoredCandidate[] = [];
  for (let i = 0; i < n; i += 1) {
    const node = candidates[i]!;
    const tf = termFreqs[i]!;
    const dl = docTokens[i]!.length;

    let bm25 = 0;
    for (const term of terms) {
      const freq = tf.get(term) ?? 0;
      if (freq === 0) continue;
      const docFreq = df.get(term) ?? 0;
      const idf = Math.log((n - docFreq + 0.5) / (docFreq + 0.5) + 1);
      const denom = freq + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgdl));
      bm25 += idf * ((freq * (BM25_K1 + 1)) / denom);
    }

    let exact = 0;
    if (queryLower) {
      const titleLower = node.title.toLowerCase();
      const idLower = node.id.toLowerCase();
      if (titleLower === queryLower) exact += 10;
      else if (titleLower.includes(queryLower)) exact += 5;

      if (idLower === queryLower || idLower.endsWith(`:${queryLower}`)) exact += 8;

      const projectTag = `project:${queryLower}`;
      for (const tag of node.tags) {
        const tagLower = tag.toLowerCase();
        if (tagLower === queryLower || tagLower === projectTag) exact += 6;
      }

      if (typeof node.meta.project === 'string' && node.meta.project.toLowerCase() === queryLower) {
        exact += 4;
      }

      const titleTokenSet = new Set(tokenizeTerms(node.title));
      const tagTokenSet = new Set(tokenizeTerms(node.tags.join(' ')));
      for (const term of terms) {
        if (titleTokenSet.has(term)) exact += 2;
        if (tagTokenSet.has(term)) exact += 2;
      }
    }

    if (bm25 === 0 && exact === 0) continue;
    const parsedTs = Date.parse(node.timestamp);
    matched.push({
      node,
      bm25,
      exact,
      timestampMs: Number.isFinite(parsedTs) ? parsedTs : 0,
    });
  }

  if (matched.length === 0) return [];

  const bm25Ranks = new Map<string, number>();
  [...matched]
    .filter((entry) => entry.bm25 > 0)
    .sort((a, b) => b.bm25 - a.bm25 || a.node.id.localeCompare(b.node.id))
    .forEach((entry, idx) => bm25Ranks.set(entry.node.id, idx + 1));

  const exactRanks = new Map<string, number>();
  [...matched]
    .filter((entry) => entry.exact > 0)
    .sort((a, b) => b.exact - a.exact || a.node.id.localeCompare(b.node.id))
    .forEach((entry, idx) => exactRanks.set(entry.node.id, idx + 1));

  const freshRanks = new Map<string, number>();
  [...matched]
    .sort((a, b) => {
      if (a.node.stale !== b.node.stale) return a.node.stale ? 1 : -1;
      return b.timestampMs - a.timestampMs || a.node.id.localeCompare(b.node.id);
    })
    .forEach((entry, idx) => freshRanks.set(entry.node.id, idx + 1));

  const hits: LearningSearchHit[] = matched.map((entry) => {
    const rBm25 = bm25Ranks.get(entry.node.id);
    const rExact = exactRanks.get(entry.node.id);
    const rFresh = freshRanks.get(entry.node.id)!;

    const rrfBm25 = rBm25 ? 1 / (RRF_K + rBm25) : 0;
    const rrfExact = rExact ? 1 / (RRF_K + rExact) : 0;
    const rrfFresh = entry.node.stale ? 0 : 1 / (RRF_K + rFresh);
    const score = Number((rrfBm25 + rrfExact + rrfFresh).toFixed(6));
    return { node: entry.node, score };
  });

  return hits
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.node.stale === b.node.stale ? 0 : a.node.stale ? 1 : -1) ||
        a.node.title.localeCompare(b.node.title),
    )
    .slice(0, limit);
}

/** Resolve a node by id, title, or unique substring. */
export function resolveLearningNode(graph: LearningGraph, reference: string): LearningNode | null {
  return resolveNodeReference(graph.nodes, reference);
}

/** Explain one node: its metadata plus direct neighbours. */
export function explainLearningNode(
  graph: LearningGraph,
  reference: string,
): { node: LearningNode; neighbours: Array<{ node: LearningNode; edge: LearningEdge }> } | null {
  const node = resolveLearningNode(graph, reference);
  if (!node) return null;
  const byId = new Map(graph.nodes.map((entry) => [entry.id, entry]));
  const neighbours: Array<{ node: LearningNode; edge: LearningEdge }> = [];
  for (const edge of graph.edges) {
    if (edge.from !== node.id && edge.to !== node.id) continue;
    const other = byId.get(edge.from === node.id ? edge.to : edge.from);
    if (other) neighbours.push({ node: other, edge });
  }
  neighbours.sort((a, b) => b.edge.weight - a.edge.weight || a.node.title.localeCompare(b.node.title));
  return { node, neighbours };
}

/** Shortest undirected path between two nodes (BFS). */
export function findLearningPath(
  graph: LearningGraph,
  fromReference: string,
  toReference: string,
  maxDepth = 6,
): LearningNode[] | null {
  const from = resolveLearningNode(graph, fromReference);
  const to = resolveLearningNode(graph, toReference);
  if (!from || !to) return null;
  if (from.id === to.id) return [from];

  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    let fromList = adjacency.get(edge.from);
    if (!fromList) {
      fromList = [];
      adjacency.set(edge.from, fromList);
    }
    fromList.push(edge.to);
    let toList = adjacency.get(edge.to);
    if (!toList) {
      toList = [];
      adjacency.set(edge.to, toList);
    }
    toList.push(edge.from);
  }
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const queue: Array<{ id: string; path: string[] }> = [{ id: from.id, path: [from.id] }];
  const seen = new Set<string>([from.id]);
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    if (current.path.length > maxDepth) continue;
    for (const next of adjacency.get(current.id) ?? []) {
      if (seen.has(next)) continue;
      const nextPath = [...current.path, next];
      if (next === to.id) return nextPath.map((id) => byId.get(id)!).filter(Boolean);
      seen.add(next);
      queue.push({ id: next, path: nextPath });
    }
  }
  return null;
}
