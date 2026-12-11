---
name: self-learning
description: Capture and reuse durable lessons through ai-town's 4-tier memory and learning graph. Use when starting work, after fixes, decisions, discoveries, or when asked to learn, remember, improve, or avoid repeating mistakes.
related_skills: graphify
---

# Self-Learning

Turn experience into reusable memory. Use ai-town memory as the learning loop, not as a transcript.

## Loop

1. **Recall** - before acting, retrieve relevant prior knowledge. For a project task, run `bun scripts/cli/project-context.ts --project <name> --strict-freshness` and use only that project's output; then use `agent-memory` `recall`/`search` filtered by `tags: ["project:<name>"]`.
   - For cross-project recall, run `bun scripts/cli/memory-graph.ts query "<topic>"` or `explain <node>` when a graph exists; it surfaces skills, project facts, town lessons, and Tier 3 entries together. The graph is derived - confirm anything load-bearing against the source file.
   - Exit code 2 means at least one existing file was omitted because its freshness is stale, invalid, or missing. Surface the warning, do not rely on the omitted content, and proceed without that memory only when the task does not depend on it.
   - In default warn mode, a freshness **WARNING** still emits content but marks it unverified; surface the warning before relying on it.
   - A missing project folder or missing `README.md`/`notes.md` is not an error (exit 0); proceed without project memory and say so.
2. **Act** - do the task. Observe what worked, what failed, and what was surprising.
3. **Distill** - extract only durable, non-secret facts: decisions, bugfixes, patterns, preferences, incidents, constraints. Ignore transient chatter. Separate verified facts from hypotheses.
4. **Place** - choose the smallest correct tier and keep facts separate from lessons:
   - **Tier 1 Personal** (`.personal/preferences/*.md`) - user-owned preferences/identity; agents read-only.
   - **Tier 2 Project Facts** (`memory/projects/<name>/README.md` + `notes.md`) - project purpose, architecture, invariants, current state; master/ops write. Never append lessons or gotchas here.
   - **Tier 2 Town Memory** (`memory/town/LEARNINGS.md`) - durable lessons, gotchas, and improvements with symptom, root cause, prevention, and verification; every agent reads it, master/ops write it.
   - **Tier 3 Agent** (`memory/agent-memory-db/` via `agent-memory-mcp`) - reusable cross-session facts; master/ops write.
   - **Tier 4 Session** (`temp/`) - transient briefs/reports/context; never durable memory.
5. **Persist or propose** - apply the Memory Write-Gate. **Master/ops:** verify first, then update the correct tier. **Builder/scout:** do not write memory; put evidence-backed proposed learnings in the task report with the evidence, confidence, suggested tier, and tags (`project:<name>`). Only master/ops promote a proposal after confirming it against the code/tests.
   - A worker's report should include an explicit `## Learning Proposal` block. `bun scripts/cli/learning.ts review` harvests those blocks into a pending proposal; a master/ops agent then runs `bun scripts/cli/learning.ts apply <file> --role master`.
   - Every applied proposal lands in `memory/town/LEARNINGS.md`. A Tier 3 proposal also stores a compact structured entry in the shared DB.
6. **Verify** - when a learning changes behavior, prove it: rerun the relevant test/check, or record the cheapest validation. Never promote an unverified guess as a fact.

## Learning Graph

`bun scripts/cli/memory-graph.ts build` writes a derived graph (skills, project facts, town memory, preferences, Tier 3 entries) to gitignored `memory/graph/`.

- `stats`, `list --kind`, `query`, `explain`, `path`, and `journey` are read-only.
- Stale or isolated nodes are review prompts, not deletion orders.
- After durable memory changes, rebuild the graph so recall and `journey` stay accurate.

## Curator Safety

- `learning.ts review` never writes memory; it only saves a pending proposal and skips duplicates/already-applied entries.
- `learning.ts apply` requires `--role master` (or `ops`), redacts secrets, backs up the target file, and records an append-only ledger under `memory/learning/`. It appends every proposal to town memory; Tier 3 proposals also write the shared DB.
- `learning.ts rollback <ledger-id>` refuses if the target file drifted after the apply.
- `learning.ts prune` is report-only; deletion is a human/master decision.

## Tier 3 Memory Rules

- One shared DB only: `memory/agent-memory-db/`. Never create private or per-project DBs.
- Always tag `project:<name>`. Add one type tag when useful: `type:decision|bugfix|preference|pattern|proposal|incident`. Add `status:*` / `source:*` only when useful.
- **Lookup before write.** Search/recall first; prefer `update` over duplicate `store`.
- Keep entries small, factual, and evidenced. Include file paths, commands, or symptoms when they aid future retrieval.
- Never store secrets, credentials, tokens, private keys, live env values, or private production data.
- Hygiene: use `stats` periodically; use `prune` dry-run before deletion.

## Quality Bar

A learning is worth keeping when it is **durable**, **specific**, **actionable**, and **safe**. If it is uncertain, store it as a proposal/incident with caveat, or keep it in Tier 4 until verified.

## AI-Town Guardrails

- Respect the Memory Write-Gate and Single-Writer Rule.
- The Memory Write-Gate is a process policy documented here, not a technical enforcement boundary; enforcement varies by harness. Workers propose evidence-backed lessons, and only master/ops promote them after review.
- Do not promote guesses into memory as facts.
- Project memory is facts-only; lessons and improvements belong in `memory/town/LEARNINGS.md`.
- Redact sensitive values before writing reports or memory.
- Prefer small verified improvements over broad speculative memory.