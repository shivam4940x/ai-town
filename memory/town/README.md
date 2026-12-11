---
updated: 2026-12-02
stale_after_days: 30
---

# Town Memory

Town memory is the shared learning layer for every agent in ai-town. It holds durable lessons, gotchas, and improvements that can help any project.

## Boundary

- **Project memory** (`memory/projects/<name>/`) holds facts about that project only: purpose, stack, architecture, commands, current state, and outstanding work.
- **Town memory** (`memory/town/`) holds what was learned: symptoms, root causes, prevention steps, and process improvements. Entries keep a `project:<name>` tag when they came from a specific project so they remain attributable, but they are shared with all agents.
- **Agent memory DB** (`memory/agent-memory-db/`) is the structured semantic index. Learning proposals always land in `LEARNINGS.md`; a Tier 3 proposal also writes a compact entry to the DB for recall.

All agents may read every memory tier. Only `master` and `ops` may write town memory or the shared DB.

## Layout

- `LEARNINGS.md` - durable lessons and improvements, grouped by `## project:<name>` or `## town`.
- Keep entries short and evidence-backed. Do not store secrets, credentials, or private production data.

## Commands

```bash
bun scripts/cli/learning.ts review
bun scripts/cli/learning.ts apply memory/learning/pending/<file>.json --role master
bun scripts/cli/memory-graph.ts build
```
