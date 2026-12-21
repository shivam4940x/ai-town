import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'bun:test';
import { buildAgentsRegistry, buildHerdrTemplateTargets } from '../scripts/cli/sync-configs.js';

const tempDirs: string[] = [];

function mkRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-sync-'));
  tempDirs.push(dir);
  return dir;
}

function write(root: string, rel: string, body: string): void {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body, 'utf8');
}

function varsFor(root: string, home: string): Record<string, string> {
  return {
    EXE_EXT: '',
    AI_TOWN_ROOT: root,
    HOME: home,
    PROJECTS_ROOT: path.join(root, 'projects'),
    CLINE_ROLE: 'builder',
    AGY_ROLE: 'builder',
    PI_ROLE: 'builder',
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('WP-3.4: Herdr templates include role cards', () => {
  it('renders ROLE_CARD from the matching town/roles card', () => {
    const root = mkRoot();
    const home = mkRoot();
    write(root, 'configs/herdr-core/templates/builder.md', '---\nname: builder\ncommand: {{BUILDER_CMD}}\n---\n{{ROLE_CARD}}\n');
    write(root, 'town/roles/builder.md', '---\ntools.allow: [read]\npaths.write: [work/]\n---\n## Identity\nSenior engineer in the repo stack.\n\n## Optimize for  \nDiff size.\n');

    const targets = buildHerdrTemplateTargets(
      root,
      home,
      { integrations: { herdr: { enabled: true } }, roles: {}, agents: { enabled: [] } },
      varsFor(root, home),
    );

    assert.equal(targets.length, 1);
    const content = targets[0]?.content ?? '';
    assert.equal(content.includes('{{ROLE_CARD}}'), false);
    assert.equal(content.includes('tools.allow'), false);
    assert.ok(content.includes('Senior engineer in the repo stack.'));
    assert.ok(content.includes('command: opencode --auto'));
  });

  it('maps graph-refresh template to the scout card', () => {
    const root = mkRoot();
    const home = mkRoot();
    write(root, 'configs/herdr-core/templates/graph-refresh.md', '---\nname: graph-refresh\ncommand: {{GRAPH_REFRESH_CMD}}\n---\n{{ROLE_CARD}}\n');
    write(root, 'town/roles/scout.md', '---\ntools.allow: [read]\npaths.write: [work/]\n---\n## Identity\nCode archaeologist.\n\n## Optimize for  \nEvidence quality.\n');

    const targets = buildHerdrTemplateTargets(
      root,
      home,
      { integrations: { herdr: { enabled: true } }, roles: {}, agents: { enabled: [] } },
      varsFor(root, home),
    );

    assert.equal(targets.length, 1);
    const content = targets[0]?.content ?? '';
    assert.equal(content.includes('{{ROLE_CARD}}'), false);
    assert.ok(content.includes('Code archaeologist.'));
    assert.ok(content.includes('command: pi'));
  });
});

describe('WP-3.6: capability registry', () => {
  it('generates agents.json from roles and static capabilities', () => {
    const root = mkRoot();
    write(root, 'town/agents.base.json', JSON.stringify({
      pi: { tier: 'fast', strengths: ['recon'], tools: ['read'], hooks: 'diff-gate' },
      claude: { tier: 'high', strengths: ['plan'], tools: ['edit'], hooks: 'native' },
    }, null, 2));

    const parsed = JSON.parse(buildAgentsRegistry(root, { roles: { pi: 'scout', claude: ['master', 'reviewer'] } }));
    assert.ok(!Number.isNaN(Date.parse(parsed.generated)));
    assert.deepEqual(parsed.agents.pi.roles, ['scout']);
    assert.equal(parsed.agents.pi.tier, 'fast');
    assert.deepEqual(parsed.agents.pi.strengths, ['recon']);
    assert.equal(parsed.agents.pi.hooks, 'diff-gate');
    assert.deepEqual(parsed.agents.claude.roles, ['master', 'reviewer']);
    assert.equal(parsed.agents.claude.hooks, 'native');
    assert.deepEqual(parsed.agents.pi.pass_rate, { build: null, recon: null, review: null });
  });

  it('preserves existing generated timestamp and pass_rate values', () => {
    const root = mkRoot();
    write(root, 'town/agents.base.json', JSON.stringify({
      pi: { tier: 'fast', strengths: ['recon'], tools: ['read'], hooks: 'diff-gate' },
    }, null, 2));
    write(root, 'town/agents.json', JSON.stringify({
      generated: '2026-01-01T00:00:00.000Z',
      agents: { pi: { pass_rate: { build: 0.82 } } },
    }, null, 2));

    const parsed = JSON.parse(buildAgentsRegistry(root, { roles: { pi: 'scout' } }));
    assert.equal(parsed.generated, '2026-01-01T00:00:00.000Z');
    assert.equal(parsed.agents.pi.pass_rate.build, 0.82);
    assert.equal(parsed.agents.pi.pass_rate.recon, null);
  });

  it('is stable across repeated generation for check mode', () => {
    const root = mkRoot();
    write(root, 'town/agents.base.json', JSON.stringify({
      pi: { tier: 'fast', strengths: ['recon'], tools: ['read'], hooks: 'diff-gate' },
    }, null, 2));

    const first = buildAgentsRegistry(root, { roles: { pi: 'scout' } });
    write(root, 'town/agents.json', first);
    assert.equal(buildAgentsRegistry(root, { roles: { pi: 'scout' } }), first);
  });
});
