import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'bun:test';
import {
  LearningError,
  applyLearningProposal,
  archiveLearningProposal,
  learningStatus,
  readLearningLedger,
  rejectLearningProposal,
  reviewLearningReports,
  rollbackLearningEntry,
  writeLearningProposal,
  type LearningProposal,
} from '../../scripts/lib/learning.js';

const tempDirs: string[] = [];
function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-learning-'));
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

const REPORT = `# Report 010: demo

## Findings
- Something broke.

## Learning Proposal
- **Trigger:** failure
- **Class:** town
- **Project scope:** \`project:demo\`
- **Symptom:** Deployment failed because the build read the old asset folder.
- **Evidenced root cause:** Files were moved without updating data/manifest.json.
- **Prevention:** Verify paths after moving assets and run the production build.
- **Verification:** pnpm build
- **Confidence:** high
`;

describe('learning curator', () => {
  it('extracts proposals, applies them to town memory, dedupes, and rolls back', async () => {
    const root = makeRoot();
    write(root, 'memory/town/LEARNINGS.md', `---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Town Memory - Learnings\n`);
    write(root, 'temp/reports/010-demo.md', REPORT);

    const proposal = reviewLearningReports({
      root,
      all: true,
      now: new Date('2026-12-02T10:00:00Z'),
    });
    assert.equal(proposal.entries.length, 1);
    assert.equal(proposal.skipped.length, 0);
    const entry = proposal.entries[0]!;
    assert.equal(entry.project, 'demo');
    assert.equal(entry.tier, 2);
    assert.equal(entry.confidence, 'high');

    const saved = writeLearningProposal(root, proposal);
    assert.ok(saved);
    assert.equal(fs.existsSync(path.join(root, saved)), true);

    const first = await applyLearningProposal({
      root,
      proposal,
      role: 'master',
      now: new Date('2026-12-02T10:01:00Z'),
    });
    assert.equal(first.applied.length, 1);
    assert.equal(first.skipped.length, 0);
    assert.equal(first.applied[0]!.target, 'memory/town/LEARNINGS.md');

    const townFile = path.join(root, 'memory/town/LEARNINGS.md');
    const text = fs.readFileSync(townFile, 'utf8');
    assert.match(text, /Deployment failed because the build read the old asset folder/);
    assert.match(text, /## project:ai-town/);
    assert.match(text, /updated: 2026-12-02/);
    assert.match(text, /confidence: high/);
    assert.equal(fs.existsSync(path.join(root, 'memory/projects/demo/notes.md')), false);

    const ledger = readLearningLedger(root);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0]!.tier, 2);
    assert.equal(ledger[0]!.target, 'memory/town/LEARNINGS.md');
    assert.match(ledger[0]!.note ?? '', /backup:/);

    const second = await applyLearningProposal({ root, proposal, role: 'master' });
    assert.equal(second.applied.length, 0);
    assert.match(second.skipped[0]!.reason, /already applied/);

    const rolledBack = rollbackLearningEntry({ root, ledgerId: ledger[0]!.id });
    assert.equal(rolledBack.restored, 'memory/town/LEARNINGS.md');
    assert.doesNotMatch(fs.readFileSync(townFile, 'utf8'), /Deployment failed/);

    const status = learningStatus(root);
    assert.equal(status.applied, 1);
    assert.equal(status.rolledBack, 1);
    assert.equal(status.pendingProposals.length, 1);
  });

  it('reads proposals from a work task report', () => {  
    const root = makeRoot();
    write(root, 'work/T-261299-01/report.md', REPORT);

    const proposal = reviewLearningReports({ root, all: true });
    assert.equal(proposal.entries.length, 1);
    assert.equal(proposal.skipped.length, 0);
    const entry = proposal.entries[0]!;
    assert.ok(entry.id.startsWith('learn-'));
    assert.equal(entry.project, 'demo');
    assert.equal(entry.tier, 2);
    assert.equal(entry.confidence, 'high');
  });

  it('reads proposals from the legacy archive reports', () => {
    const root = makeRoot();
    write(root, 'work/_archive/legacy/reports/010-demo.md', REPORT);

    const proposal = reviewLearningReports({ root, all: true });
    assert.equal(proposal.entries.length, 1);
    assert.equal(proposal.skipped.length, 0);
    const entry = proposal.entries[0]!;
    assert.ok(entry.id.startsWith('learn-'));
    assert.equal(entry.project, 'demo');
    assert.equal(entry.tier, 2);
    assert.equal(entry.confidence, 'high');
  });

  it('rolls back a first apply that created the town-memory file', async () => {
    const root = makeRoot();
    write(root, 'temp/reports/010-demo.md', REPORT);

    const proposal = reviewLearningReports({ root, all: true });
    assert.equal(proposal.entries.length, 1);
    const applied = await applyLearningProposal({ root, proposal, role: 'master' });
    assert.equal(applied.applied.length, 1);

    const townFile = path.join(root, 'memory/town/LEARNINGS.md');
    assert.equal(fs.existsSync(townFile), true);
    const ledger = readLearningLedger(root);
    assert.equal(ledger[0]!.beforeHash, null);
    assert.doesNotMatch(ledger[0]!.note ?? '', /backup:/);

    const rolledBack = rollbackLearningEntry({ root, ledgerId: ledger[0]!.id });
    assert.equal(rolledBack.restored, 'memory/town/LEARNINGS.md');
    assert.equal(fs.existsSync(townFile), false);
  });

  it('refuses to roll back a created town-memory file after it drifted', async () => {
    const root = makeRoot();
    write(root, 'temp/reports/010-demo.md', REPORT);

    const proposal = reviewLearningReports({ root, all: true });
    await applyLearningProposal({ root, proposal, role: 'master' });
    const townFile = path.join(root, 'memory/town/LEARNINGS.md');
    fs.appendFileSync(townFile, '\n- later edit\n', 'utf8');

    const ledger = readLearningLedger(root);
    await assert.rejects(
      () => Promise.resolve().then(() => rollbackLearningEntry({ root, ledgerId: ledger[0]!.id })),
      (err: unknown) => err instanceof LearningError && err.code === 'drift',
    );
    assert.equal(fs.existsSync(townFile), true);
  });

  it('refuses memory writes from builder/scout roles', async () => {
    const root = makeRoot();
    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      entries: [],
      skipped: [],
    };
    await assert.rejects(
      () => applyLearningProposal({ root, proposal, role: 'builder' }),
      (err: unknown) => err instanceof LearningError && err.code === 'role-denied',
    );
    await assert.rejects(
      () => applyLearningProposal({ root, proposal, role: undefined }),
      (err: unknown) => err instanceof LearningError && err.code === 'role-required',
    );
  });

  it('writes Tier 3 entries through the injected store with project tags and redaction', async () => {
    const root = makeRoot();
    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id: 'learn-tier3',
          project: 'demo',
          tier: 3,
          class: 'town',
          trigger: 'failure',
          symptom: 'API_KEY=abcd1234efgh broke the deploy.',
          rootCause: 'The key was rotated.',
          prevention: 'Check the key before deploying.',
          verification: 'pnpm build',
          confidence: 'medium',
          source: 'temp/reports/011-demo.md',
          tags: ['project:demo', 'type:learning'],
          content: 'API_KEY=abcd1234efgh broke the deploy. Check the key before deploying.',
        },
      ],
    };
    const stored: Array<{ content: string; category: string; tags: string[] }> = [];
    const result = await applyLearningProposal({
      root,
      proposal,
      role: 'ops',
      agentMemoryStore: async (request) => {
        stored.push(request);
        return { id: 'mem-123' };
      },
    });
    assert.equal(result.applied.length, 1);
    assert.equal(result.applied[0]!.memoryId, 'mem-123');
    assert.equal(result.applied[0]!.target, 'memory/town/LEARNINGS.md');
    assert.deepEqual(stored[0]!.tags, ['project:demo', 'scope:town', 'type:learning', 'tier:3']);
    assert.doesNotMatch(stored[0]!.content, /abcd1234efgh/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'memory/town/LEARNINGS.md'), 'utf8'), /abcd1234efgh/);

    const ledger = readLearningLedger(root);
    assert.equal(ledger[0]!.memoryId, 'mem-123');
    assert.equal(ledger[0]!.tier, 3);
    assert.equal(ledger[0]!.target, 'memory/town/LEARNINGS.md');
  });

  it('archives a fully applied proposal so it leaves the pending queue', async () => {
    const root = makeRoot();
    write(root, 'temp/reports/010-demo.md', REPORT);
    const proposal = reviewLearningReports({ root, all: true });
    const saved = writeLearningProposal(root, proposal);
    assert.ok(saved);
    assert.equal(learningStatus(root).pendingProposals.length, 1);

    const applied = await applyLearningProposal({ root, proposal, role: 'master' });
    assert.equal(applied.skipped.length, 0);
    const archived = archiveLearningProposal(root, saved);
    assert.match(archived ?? '', /memory\/learning\/applied\//);
    assert.equal(fs.existsSync(path.join(root, saved)), false);
    assert.equal(learningStatus(root).pendingProposals.length, 0);
  });

  it('rejects a pending proposal without touching memory and keeps it for audit', () => {
    const root = makeRoot();
    write(root, 'temp/reports/010-demo.md', REPORT);
    const proposal = reviewLearningReports({ root, all: true });
    const saved = writeLearningProposal(root, proposal);
    assert.ok(saved);

    const rejected = rejectLearningProposal(root, saved, 'superseded by a newer note');
    assert.match(rejected, /memory\/learning\/rejected\//);
    assert.equal(fs.existsSync(path.join(root, saved)), false);
    assert.equal(fs.existsSync(path.join(root, rejected)), true);
    assert.match(
      fs.readFileSync(path.join(root, rejected.replace(/\.json$/, '.reason.txt')), 'utf8'),
      /superseded/,
    );
    assert.equal(learningStatus(root).pendingProposals.length, 0);
    assert.equal(learningStatus(root).applied, 0);
    assert.equal(fs.existsSync(path.join(root, 'memory/town/LEARNINGS.md')), false);
  });

  it('refuses to reject a file outside the pending queue', () => {
    const root = makeRoot();
    write(root, 'temp/reports/010-demo.md', REPORT);
    assert.throws(
      () => rejectLearningProposal(root, 'temp/reports/010-demo.md'),
      (err: unknown) => err instanceof LearningError && err.code === 'invalid-proposal',
    );
  });

  it('scopes duplicate symptom checks to the matching project section', async () => {
    const root = makeRoot();
    const baseProposal = (id: string, project: string): LearningProposal => ({
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id,
          project,
          tier: 2,
          trigger: 'failure',
          symptom: 'Build failed on stale asset manifest.',
          rootCause: 'Asset manifest was not regenerated.',
          prevention: 'Regenerate manifest before build.',
          verification: 'pnpm build',
          confidence: 'high',
          source: `temp/reports/${project}.md`,
          tags: [`project:${project}`, 'type:learning'],
          content: `[project:${project}] Build failed on stale asset manifest.`,
        },
      ],
    });

    const firstA = await applyLearningProposal({
      root,
      proposal: baseProposal('learn-alpha-1', 'alpha'),
      role: 'master',
      now: new Date('2026-12-02T10:00:00Z'),
    });
    assert.equal(firstA.applied.length, 1);

    // Same symptom in project beta must NOT be blocked by project alpha (different files).
    const firstB = await applyLearningProposal({
      root,
      proposal: baseProposal('learn-beta-1', 'beta'),
      role: 'master',
      now: new Date('2026-12-02T10:01:00Z'),
    });
    assert.equal(firstB.applied.length, 1);
    assert.equal(firstB.skipped.length, 0);

    // Same symptom re-reported in project alpha is a duplicate: bumped instead of re-appended.
    const secondA = await applyLearningProposal({
      root,
      proposal: baseProposal('learn-alpha-2', 'alpha'),
      role: 'master',
      now: new Date('2026-12-02T10:02:00Z'),
    });
    assert.equal(secondA.applied.length, 1);
    assert.equal(secondA.skipped.length, 0);
    assert.equal(secondA.applied[0]!.duplicate, true);

    const alphaFile = path.join(root, 'memory', 'projects', 'alpha', 'LEARNINGS.md');
    const alphaText = fs.readFileSync(alphaFile, 'utf8');
    assert.match(alphaText, /\(seen 2x, last 2026-12-02\)/);
  });

  it('scans 1-level date subdirectories and re-surfaces rolled-back entries in reviewLearningReports', async () => {
    const root = makeRoot();
    write(root, 'temp/reports/02-12-2026/010-demo.md', REPORT);

    const firstReview = reviewLearningReports({
      root,
      all: true,
      now: new Date('2026-12-02T10:00:00Z'),
    });
    assert.equal(firstReview.entries.length, 1);
    assert.equal(firstReview.entries[0]!.source, 'temp/reports/02-12-2026/010-demo.md');

    await applyLearningProposal({
      root,
      proposal: firstReview,
      role: 'master',
      now: new Date('2026-12-02T10:01:00Z'),
    });

    const whileApplied = reviewLearningReports({ root, all: true });
    assert.equal(whileApplied.entries.length, 0);
    assert.match(whileApplied.skipped[0]!.reason, /already applied/);

    const ledger = readLearningLedger(root);
    rollbackLearningEntry({ root, ledgerId: ledger[0]!.id, now: new Date('2026-12-02T10:02:00Z') });

    const afterRollback = reviewLearningReports({ root, all: true });
    assert.equal(afterRollback.entries.length, 1);
    assert.equal(afterRollback.entries[0]!.id, firstReview.entries[0]!.id);
  });

  it('passes redacted canonical tags to agentMemoryStore and redacts trigger, source, and ledger note', async () => {
    const root = makeRoot();
    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id: 'learn-redact-all',
          project: 'demo',
          tier: 3,
          class: 'town',
          trigger: 'failure API_KEY=abcd1234efgh',
          symptom: 'Secret leaked in metadata.',
          rootCause: 'Raw fields were persisted.',
          prevention: 'Redact all fields.',
          verification: 'bun test',
          confidence: 'high',
          source: `${root}/temp/reports/API_KEY=abcd1234efgh.md`,
          tags: ['custom:API_KEY=abcd1234efgh'],
          content: 'Secret leaked in metadata.',
          valid_at: '2026-12-02T10:00:00Z',
          episode_id: 'ep-001',
        },
      ],
    };

    const stored: Array<{ content: string; category: string; tags: string[] }> = [];
    const result = await applyLearningProposal({
      root,
      proposal,
      role: 'master',
      agentMemoryStore: async (req) => {
        stored.push(req);
        return { id: 'mem-redact-1' };
      },
    });

    assert.equal(result.applied.length, 1);
    assert.ok(stored[0]!.tags.includes('project:demo'));
    assert.ok(stored[0]!.tags.includes('scope:town'));
    assert.ok(stored[0]!.tags.includes('type:learning'));
    assert.ok(stored[0]!.tags.includes('tier:3'));
    for (const tag of stored[0]!.tags) {
      assert.doesNotMatch(tag, /abcd1234efgh/);
    }

    const townText = fs.readFileSync(path.join(root, 'memory/town/LEARNINGS.md'), 'utf8');
    assert.doesNotMatch(townText, /abcd1234efgh/);

    const ledger = readLearningLedger(root);
    assert.doesNotMatch(ledger[0]!.source ?? '', /abcd1234efgh/);
    assert.doesNotMatch(ledger[0]!.note ?? '', /abcd1234efgh/);

    // Also verify failing agentMemoryStore error message in ledger note is redacted.
    const failProposal: LearningProposal = {
      ...proposal,
      entries: [
        {
          ...proposal.entries[0]!,
          id: 'learn-redact-err',
          symptom: 'Another symptom for error redaction.',
          content: 'Another symptom for error redaction.',
        },
      ],
    };
    await applyLearningProposal({
      root,
      proposal: failProposal,
      role: 'master',
      agentMemoryStore: async () => {
        throw new Error('store failed with API_KEY=abcd1234efgh');
      },
    });
    const ledgerAfterErr = readLearningLedger(root);
    assert.doesNotMatch(ledgerAfterErr[1]!.note ?? '', /abcd1234efgh/);
    assert.match(ledgerAfterErr[1]!.note ?? '', /tier3-store-failed:/);
  });

  it('records Tier 3 rollback compensation via agentMemoryDelete callback and outbox.jsonl fallback', async () => {
    const root = makeRoot();
    const makeProposal = (id: string, symptom: string): LearningProposal => ({
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id,
          project: 'demo',
          tier: 3,
          trigger: 'failure',
          symptom,
          rootCause: 'Cause.',
          prevention: 'Prevention.',
          verification: 'bun test',
          confidence: 'high',
          source: 'temp/reports/010-demo.md',
          tags: ['project:demo'],
          content: symptom,
        },
      ],
    });

    // Case 1: no callback -> writes memory/learning/outbox.jsonl synchronously
    await applyLearningProposal({
      root,
      proposal: makeProposal('learn-t3-outbox', 'Outbox fallback symptom'),
      role: 'master',
      now: new Date('2026-12-02T10:00:00Z'),
      agentMemoryStore: async () => ({ id: 'mem-outbox-1' }),
    });
    const ledger1 = readLearningLedger(root);
    rollbackLearningEntry({
      root,
      ledgerId: ledger1[0]!.id,
      now: new Date('2026-12-02T10:01:00Z'),
    });
    const outboxFile = path.join(root, 'memory/learning/outbox.jsonl');
    assert.equal(fs.existsSync(outboxFile), true);
    const outboxLines1 = fs.readFileSync(outboxFile, 'utf8').trim().split(/\r?\n/);
    assert.equal(outboxLines1.length, 1);
    const rec1 = JSON.parse(outboxLines1[0]!) as { action: string; memoryId: string };
    assert.equal(rec1.action, 'delete');
    assert.equal(rec1.memoryId, 'mem-outbox-1');

    // Case 2: callback returns true -> invoked and does NOT append to outbox.jsonl
    await applyLearningProposal({
      root,
      proposal: makeProposal('learn-t3-cb', 'Callback delete symptom'),
      role: 'master',
      now: new Date('2026-12-02T10:02:00Z'),
      agentMemoryStore: async () => ({ id: 'mem-cb-2' }),
    });
    const ledger2 = readLearningLedger(root);
    const applyEntry2 = ledger2.find((e) => e.entryId === 'learn-t3-cb' && e.action === 'apply')!;
    const deletedIds: string[] = [];
    rollbackLearningEntry({
      root,
      ledgerId: applyEntry2.id,
      now: new Date('2026-12-02T10:03:00Z'),
      agentMemoryDelete: async (memoryId) => {
        deletedIds.push(memoryId);
        return true;
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedIds, ['mem-cb-2']);
    assert.equal(fs.readFileSync(outboxFile, 'utf8').trim().split(/\r?\n/).length, 1);
  });

  it('handles concurrent/nested applyLearningProposal and archiveLearningProposal without deadlock', async () => {
    const root = makeRoot();
    write(root, 'temp/reports/010-demo.md', REPORT);
    const proposal = reviewLearningReports({ root, all: true });
    const saved = writeLearningProposal(root, proposal);
    assert.ok(saved);

    const [res1, res2] = await Promise.all([
      applyLearningProposal({ root, proposal, role: 'master', now: new Date('2026-12-02T10:00:00Z') }),
      applyLearningProposal({ root, proposal, role: 'master', now: new Date('2026-12-02T10:00:00Z') }),
    ]);

    const totalApplied = res1.applied.length + res2.applied.length;
    const totalSkipped = res1.skipped.length + res2.skipped.length;
    assert.equal(totalApplied, 1);
    assert.equal(totalSkipped, 1);

    const archived = archiveLearningProposal(root, saved);
    assert.match(archived ?? '', /memory\/learning\/applied\//);
    assert.equal(fs.existsSync(path.join(root, saved)), false);
  });

  it('generic class route appends to town ## town section', async () => {
    const root = makeRoot();
    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id: 'learn-generic-1',
          project: 'demo',
          tier: 2,
          class: 'generic',
          trigger: 'shell',
          symptom: 'A nested venv breaks the build on this shell.',
          rootCause: 'Venv activation path was hardcoded.',
          prevention: 'Activate venv relative to the script location.',
          verification: 'bun test',
          confidence: 'high',
          source: 'temp/reports/gen.md',
          tags: ['tool:bun'],
          content: 'A nested venv breaks the build on this shell.',
        },
      ],
    };
    const result = await applyLearningProposal({ root, proposal, role: 'master' });
    assert.equal(result.applied.length, 1);
    assert.equal(result.applied[0]!.class, 'generic');
    const townFile = path.join(root, 'memory/town/LEARNINGS.md');
    const text = fs.readFileSync(townFile, 'utf8');
    assert.match(text, /## town/);
    assert.match(text, /A nested venv/);
    assert.ok(fs.existsSync(path.join(root, 'memory/projects/demo/LEARNINGS.md')) === false);
  });

  it('denylist refusal keeps generic/town lesson pending and out of town memory', async () => {
    const root = makeRoot();
    write(root, 'memory/projects/victim/README.md', '---\ndenylist: [AcmeCorp]\n---\n# Victim\n');
    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id: 'learn-leak-1',
          project: 'victim',
          tier: 2,
          class: 'generic',
          trigger: 'build',
          symptom: 'AcmeCorp broke the deploy.',
          rootCause: 'Hardcoded AcmeCorp host.',
          prevention: 'Use a relative host.',
          verification: 'bun test',
          confidence: 'high',
          source: 'test',
          tags: [],
          content: 'AcmeCorp broke the deploy.',
        },
      ],
    };
    const result = await applyLearningProposal({ root, proposal, role: 'master' });
    assert.equal(result.applied.length, 0);
    assert.equal(result.skipped.length, 1);
    assert.match(result.skipped[0]!.reason, /denylist/);
    assert.equal(fs.existsSync(path.join(root, 'memory/town/LEARNINGS.md')), false);
  });

  it('commit stages only memory/town/LEARNINGS.md in a temp git repo', async () => {
    const root = makeRoot();
    const dec = new TextDecoder();
    const git = (args: string[]): { status: number | null; stdout: string; stderr: string } => {
      const proc = Bun.spawnSync({ cmd: ['git', ...args], cwd: root, stdout: 'pipe', stderr: 'pipe' });
      return { status: proc.exitCode, stdout: dec.decode(proc.stdout), stderr: dec.decode(proc.stderr) };
    };
    assert.equal(git(['init', '-q']).status, 0);
    assert.equal(
      git(['-c', 'user.email=a@b', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', 'init']).status,
      0,
    );

    const proposal: LearningProposal = {
      version: 1,
      createdAt: '2026-12-02T10:00:00Z',
      source: 'test',
      skipped: [],
      entries: [
        {
          id: 'learn-commit-1',
          project: 'demo',
          tier: 2,
          class: 'town',
          trigger: 'ci',
          symptom: 'A CI step fails on nested dirs.',
          rootCause: 'Working dir was not reset.',
          prevention: 'Reset working dir before each step.',
          verification: 'bun test',
          confidence: 'high',
          source: 'test',
          tags: [],
          content: 'A CI step fails on nested dirs.',
        },
      ],
    };

    const proposalFile = path.join(root, 'proposal.json');
    fs.writeFileSync(proposalFile, JSON.stringify(proposal), 'utf8');

    const script = path.join(import.meta.dir, '..', '..', 'scripts', 'cli', 'learning.ts');
    const commit = Bun.spawnSync({
      cmd: [process.execPath, script, 'apply', 'proposal.json', '--commit', '--root', root, '--role', 'master'],
      cwd: root,
      env: { ...process.env, NO_COLOR: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(commit.exitCode, 0, dec.decode(commit.stderr));

    const committed = git(['show', '--name-only', '--format=', 'HEAD']);
    const committedFiles = committed.stdout.trim().split(/\r?\n/).filter(Boolean);
    assert.deepEqual(committedFiles, ['memory/town/LEARNINGS.md']);

    const log = git(['log', '--oneline', '-1']);
    assert.match(log.stdout, /docs\(learnings\):/);
  });
});
