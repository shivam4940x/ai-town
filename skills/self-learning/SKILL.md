---
name: self-learning
description: Capture and reuse durable lessons through ai-town's 4-tier memory. Use when starting work, after fixes, decisions, discoveries, or when asked to learn, remember, improve, or avoid repeating mistakes.
---

# Self-Learning

Turn experience into reusable memory. Use ai-town memory as the learning loop, not as a transcript.

## Loop

1. **Recall** - before acting, retrieve relevant prior knowledge. For a project task, run `bun scripts/project-context.ts --project <name> --strict-freshness` and use only that project's output; then use `agent-memory` `recall`/`search` filtered by `tags: ["project:<name>"]`.
   - Exit code 2 means at least one existing file was omitted because its freshness is stale, invalid, or missing. Surface the warning, do not rely on the omitted content, and proceed without that memory only when the task does not depend on it.
   - In default warn mode, a freshness **WARNING** still emits content but marks it unverified; surface the warning before relying on it.
   - A missing project folder or missing `README.md`/`notes.md` is not an error (exit 0); proceed without project memory and say so.
2. **Act** - do the task. Observe what worked, what failed, and what was surprising.
3. **Distill** - extract only durable, non-secret facts: decisions, bugfixes, patterns, preferences, incidents, constraints. Ignore transient chatter. Separate verified facts from hypotheses.
4. **Place** - choose the smallest correct tier:
   - **Tier 1 Personal** (`.personal/preferences/*.md`) - user-owned preferences/identity; agents read-only.
   - **Tier 2 Project** (`memory/projects/<name>/README.md` + `notes.md`) - project architecture, invariants, gotchas, decisions; master/ops write.
   - **Tier 3 Agent** (`memory/agent-memory-db/` via `agent-memory-mcp`) - reusable cross-session facts; master/ops write.
   - **Tier 4 Session** (`temp/`) - transient briefs/reports/context; never durable memory.
5. **Persist or propose** - apply the Memory Write-Gate. **Master/ops:** verify first, then store/update Tier 2/3. **Builder/scout:** do not write memory; put evidence-backed proposed learnings in the task report with the evidence, confidence, suggested tier, and tags (`project:<name>`). Only master/ops promote a proposal into Tier 2/3 after confirming it against the code/tests.
6. **Verify** - when a learning changes behavior, prove it: rerun the relevant test/check, or record the cheapest validation. Never promote an unverified guess as a fact.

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
- Do not promote guesses into Tier 2/3 as facts.
- Redact sensitive values before writing reports or memory.
- Prefer small verified improvements over broad speculative memory.