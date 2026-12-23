import fs from 'node:fs';
import path from 'node:path';
import { fail, CliOptions, requireTask } from './shared.js';
import {
  buildFactIdentity,
  appendFact,
  readFacts,
} from '../task-model.js';

export function cmdFact(root: string, positionals: string[], options: CliOptions): void {
  const sub = positionals[0];
  if (!sub) fail('fact requires <add|ls|refute>');
  const pane = options.pane;

  if (sub === 'add') {
    const id = positionals[1];
    if (!id) fail('fact add <id> --kind <k> --claim <c> --evidence <e>');
    requireTask(root, id);
    const kind = options.kind;
    const claim = options.claim;
    const evidence = options.evidence;
    if (!kind || !claim || evidence === undefined) fail('fact add requires --kind, --claim and --evidence');
    const identity = buildFactIdentity(root, id, pane);
    const entry = appendFact(root, id, {
      by: identity.raw, kind: kind as any, claim, evidence,
      conf: (options.conf as any) ?? 'low',
    });
    if (options.json) console.log(JSON.stringify({ ok: true, id, fact: entry }, null, 2));
    else console.log(`fact ${entry.id} added to ${id}`);
    return;
  }

  if (sub === 'ls') {
    const id = positionals[1];
    if (!id) fail('fact ls <id>');
    const facts = readFacts(root, id);
    const filtered = options.kind ? facts.filter((f) => f.kind === options.kind) : facts;
    if (options.json) {
      console.log(JSON.stringify({ ok: true, id, count: filtered.length, facts: filtered }, null, 2));
    } else {
      for (const f of filtered) console.log(`${f.id} ${f.kind} ${f.conf} ${f.at}  ${f.claim}`);
      if (!filtered.length) console.log(`(no facts for ${id})`);
    }
    return;
  }

  if (sub === 'refute') {
    const id = positionals[1];
    const fid = positionals[2];
    if (!id || !fid) fail('fact refute <id> <fid> --claim <c> --evidence <e>');
    requireTask(root, id);
    const claim = options.claim;
    const evidence = options.evidence;
    if (!claim || evidence === undefined) fail('fact refute requires --claim and --evidence');
    const identity = buildFactIdentity(root, id, pane);
    const entry = appendFact(root, id, {
      by: identity.raw, kind: 'refutes', claim, evidence,
      conf: (options.conf as any) ?? 'low', ref: fid,
    });
    if (options.json) console.log(JSON.stringify({ ok: true, id, fact: entry }, null, 2));
    else console.log(`fact ${entry.id} refutes ${fid} on ${id}`);
    return;
  }

  fail(`Unknown fact subcommand: ${sub}`);
}
