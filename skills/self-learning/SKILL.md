---
name: self-learning
description: Capture and reuse durable lessons through ai-town's 4-tier memory. Use when starting work, after fixes, decisions, discoveries, or when asked to learn, remember, improve, or avoid repeating mistakes.
---

# Self-Learning

Turn experience into reusable memory. Use ai-town memory as the learning loop, not as a transcript.

## Loop

1. **Recall** - before acting, retrieve relevant prior knowledge. Use `agent-memory` `recall`/`search` filtered by `project:<name>`; read relevant `memory/projects/<name>/notes.md` / README. Check `updated`/`stale_after_days` before relying on Tier 1/2 notes.
2. **Act** - do the task. Observe what worked, what failed, and what was surprising.
3. **Distill** - extract only durable, non-secret facts: decisions, bugfixes, patterns, preferences, incidents, constraints. Ignore transient chatter.
4. **Place** - choose the smallest correct tier:
   - **Tier 1 Personal** (`USER_PREFS_DIR/preferences/*.md`) - user-owned preferences/identity; agents read-only.
   - **Tier 2 Project** (`memory/projects/<name>/notes.md`) - project architecture, invariants, gotchas, decisions; master/ops write.
   - **Tier 3 Agent** (`memory/agent-memory-db/` via `agent-memory-mcp`) - reusable cross-session facts; master/ops write.
   - **Tier 4 Session** (`temp/`) - transient briefs/reports/context; never durable memory.
5. **Persist or propose** - apply the Memory Write-Gate. **Master/ops:** store/update Tier 2/3. **Builder/scout:** do not write memory; put proposed learnings in the task report with evidence and suggested tier/tags.
6. **Verify** - when a learning changes behavior, prove it: rerun the relevant test/check, or record the cheapest validation.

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
- Do not promote guesses into Tier 2/3 as facts.
- Redact sensitive values before writing reports or memory.
- Prefer small verified improvements over broad speculative memory.