import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import {
  buildLearningGraph,
  explainLearningNode,
  findLearningPath,
  searchLearningNodes,
} from '../../scripts/lib/learning-graph.js';
import {
  isPersistedGraphStale,
  loadGraph,
  readPersistedGraph,
  writeGraph,
} from '../../scripts/cli/memory-graph.js';

const tempDirs: string[] = [];
function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-graph-'));
  tempDirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root: string, relative: string, content: string): string {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

describe('learning graph', () => {
  it('builds nodes, explicit edges, clusters, and stats from memory files', () => {
    const root = makeRoot();
    write(
      root,
      'skills/self-learning/SKILL.md',
      `---\nname: self-learning\ncategory: workflow\nrelated_skills: graphify\ntags: type:workflow\n---\n\nCapture durable lessons in project memory and graph them.`,
    );
    write(
      root,
      'skills/graphify/SKILL.md',
      `---\nname: graphify\ncategory: navigation\n---\n\nQuery the codebase architecture graph before scanning files.`,
    );
    write(
      root,
      'memory/projects/demo/README.md',
      `---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Demo\n\nA demo project.`,
    );
    write(
      root,
      'memory/projects/demo/notes.md',
      `---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Demo notes\n\n## Learnings & Gotchas\n- Graph refresh runs after the writer finishes.\n`,
    );
    write(
      root,
      'memory/town/LEARNINGS.md',
      `---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Town Memory\n\n## project:demo\n- Graph refresh runs after the writer finishes.\n`,
    );
    write(
      root,
      '.personal/preferences/OPERATIONAL_PREFERENCES.md',
      `---\nupdated: 2026-11-01\nstale_after_days: 90\n---\nUse conventional commits and verify builds.`,
    );

    const graph = buildLearningGraph({
      root,
      userPrefsDir: path.join(root, '.personal'),
      now: new Date('2026-12-02T10:00:00Z'),
      agentMemory: [
        {
          id: 'mem-1',
          content: 'Deployment requires the graph refresh after the writer finishes.',
          category: 'learning',
          tags: ['project:demo', 'type:learning'],
          createdAt: '2026-12-02T09:00:00Z',
        },
      ],
    });

    assert.equal(graph.stats.nodes, 7);
    assert.deepEqual(graph.stats.byKind, {
      'agent-memory': 1,
      preference: 1,
      project: 2,
      skill: 2,
      town: 1,
    });
    assert.equal(graph.stats.stale, 3);
    assert.ok(graph.nodes.filter((node) => node.kind === 'project').every((node) => node.stale));
    assert.ok(graph.nodes.some((node) => node.kind === 'town' && node.stale));
    assert.ok(graph.edges.some((edge) => edge.kind === 'explicit'));
    assert.ok(
      graph.edges.some(
        (edge) =>
          edge.kind === 'lexical' &&
          [edge.from, edge.to].includes('memory:mem-1') &&
          [edge.from, edge.to].includes('project:demo-notes'),
      ),
      'memory entry should link to the project notes',
    );
    assert.ok(graph.clusters.some((cluster) => cluster.id === 'project:demo' && cluster.count >= 3));
    assert.ok(graph.timeline.some((day) => day.date === '2026-12-02' && day.memories === 1));
    assert.equal(graph.stats.components >= 1, true);
  });

  it('searches, explains, and finds paths between nodes', () => {
    const root = makeRoot();
    write(root, 'skills/self-learning/SKILL.md', `---\nname: self-learning\nrelated_skills: graphify\n---\nDurable lessons.`);
    write(root, 'skills/graphify/SKILL.md', `---\nname: graphify\n---\nCodebase graph scanner.`);
    const graph = buildLearningGraph({ root, userPrefsDir: path.join(root, '.personal') });

    const hits = searchLearningNodes(graph, 'graph');
    assert.equal(hits[0]?.node.id, 'skill:graphify');

    const explained = explainLearningNode(graph, 'self-learning');
    assert.equal(explained?.node.id, 'skill:self-learning');
    assert.ok(explained?.neighbours.some((entry) => entry.node.id === 'skill:graphify'));

    const route = findLearningPath(graph, 'self-learning', 'graphify');
    assert.deepEqual(
      route?.map((node) => node.id),
      ['skill:self-learning', 'skill:graphify'],
    );
  });

  it('parses memory/town/*.md into section-level nodes with project tags and preserves no-heading fallback', () => {
    const root = makeRoot();
    write(
      root,
      'memory/town/LEARNINGS.md',
      `---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Town Memory\n\n## project:alpha\n- Alpha uses strict atomic writes.\n\n## project:beta\n- Beta uses queue workers.\n\n## town\n- Always run tests before finishing.\n`,
    );
    write(
      root,
      'memory/town/CONVENTIONS.md',
      `---\nupdated: 2026-12-01\nstale_after_days: 30\n---\nSingle whole-file town convention without section headings.\n`,
    );

    const graph = buildLearningGraph({
      root,
      userPrefsDir: path.join(root, '.personal'),
      now: new Date('2026-12-02T10:00:00Z'),
    });

    const townNodes = graph.nodes.filter((node) => node.kind === 'town');
    assert.equal(townNodes.length, 4);

    const alphaNode = townNodes.find((node) => node.tags.includes('project:alpha'));
    const betaNode = townNodes.find((node) => node.tags.includes('project:beta'));
    const generalTownNode = townNodes.find((node) => node.meta.section === 'town');
    const fallbackNode = townNodes.find((node) => node.id === 'town:conventions');

    assert.ok(alphaNode, 'alpha section should become a town node with project:alpha tag');
    assert.ok(betaNode, 'beta section should become a town node with project:beta tag');
    assert.ok(generalTownNode, '## town section should become a town node');
    assert.ok(!generalTownNode.tags.some((tag) => tag.startsWith('project:')));
    assert.ok(fallbackNode, 'file without ## headings should remain a single whole-file node');
    assert.equal(fallbackNode.title, 'town/CONVENTIONS.md');

    const alphaHits = searchLearningNodes(graph, 'atomic writes', 10, {
      kind: 'town',
      project: 'alpha',
    });
    assert.equal(alphaHits.length, 1);
    assert.equal(alphaHits[0]?.node.id, alphaNode.id);
  });

  it('filters searchLearningNodes by kind/project/includeStale and ranks via RRF + freshness', () => {
    const root = makeRoot();
    write(
      root,
      'memory/projects/alpha/notes.md',
      `---\nupdated: 2026-12-01\nstale_after_days: 30\n---\n# Alpha Notes\nDeployment checklist for alpha service.`,
    );
    write(
      root,
      'memory/projects/staleproj/notes.md',
      `---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Stale Notes\nDeployment checklist for stale service.`,
    );
    write(
      root,
      'skills/deployment/SKILL.md',
      `---\nname: deployment\ncategory: ops\nupdated: 2026-12-01\n---\nDeployment runbook and verification steps.`,
    );

    const graph = buildLearningGraph({
      root,
      userPrefsDir: path.join(root, '.personal'),
      now: new Date('2026-12-02T10:00:00Z'),
    });

    const allHits = searchLearningNodes(graph, 'deployment', 10);
    assert.equal(allHits.length, 3);
    assert.equal(allHits[0]?.node.id, 'skill:deployment');
    const alphaIdx = allHits.findIndex((hit) => hit.node.id === 'project:alpha-notes');
    const staleIdx = allHits.findIndex((hit) => hit.node.id === 'project:staleproj-notes');
    assert.ok(alphaIdx !== -1 && staleIdx !== -1 && alphaIdx < staleIdx, 'fresh node should outrank stale node');

    const projectOnly = searchLearningNodes(graph, 'deployment', 10, { project: 'alpha' });
    assert.deepEqual(projectOnly.map((hit) => hit.node.id), ['project:alpha-notes']);

    const skillOnly = searchLearningNodes(graph, 'deployment', 10, { kind: 'skill' });
    assert.deepEqual(skillOnly.map((hit) => hit.node.id), ['skill:deployment']);

    const noStale = searchLearningNodes(graph, 'deployment', 10, { includeStale: false });
    assert.ok(noStale.every((hit) => !hit.node.stale));
    assert.equal(noStale.length, 2);
  });

  it('persists sourceFingerprint with writeGraph lock and detects stale snapshots in loadGraph', async () => {
    const root = makeRoot();
    const outDir = path.join(root, 'memory', 'graph');
    const userPrefsDir = path.join(root, '.personal');
    write(root, 'skills/alpha/SKILL.md', `---\nname: alpha\n---\nAlpha skill.`);

    const graph = buildLearningGraph({
      root,
      userPrefsDir,
      now: new Date('2026-12-02T10:00:00Z'),
    });
    assert.ok(graph.sourceFingerprint && graph.sourceFingerprint.length > 0);

    const files = writeGraph(root, outDir, graph);
    assert.ok(fs.existsSync(files.json));
    assert.ok(fs.existsSync(files.report));
    assert.equal(fs.existsSync(path.join(root, 'temp', '.locks', 'memory-graph.lock')), false);

    const persisted = readPersistedGraph(files.json);
    assert.ok(persisted);
    assert.equal(persisted.sourceFingerprint, graph.sourceFingerprint);
    assert.equal(isPersistedGraphStale(persisted, root, userPrefsDir), false);

    // Mutate source inputs so the persisted snapshot becomes stale.
    write(root, 'skills/beta/SKILL.md', `---\nname: beta\n---\nBeta skill added later.`);
    assert.equal(isPersistedGraphStale(persisted, root, userPrefsDir), true);

    const reloaded = await loadGraph(root, ['stats', '--no-agent-memory', '--user-dir', userPrefsDir], outDir);
    assert.equal(reloaded.stats.nodes, 2);
    assert.notEqual(reloaded.sourceFingerprint, persisted.sourceFingerprint);
  });
});
