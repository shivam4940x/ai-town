# AI Town — 4-Tier Memory System

This document describes the **four-tier Markdown memory flow** used across all AI Town agents.  
No new databases are introduced; all memory is plain Markdown files or the existing `agent-memory-mcp` LanceDB store.

---

## Tier Overview

```
Personal  →  Project  →  Agent  →  Session
```

| Tier | Location | Writer | Reader | Lifetime |
|------|----------|--------|--------|----------|
| **1 — Personal** | `%USERPROFILE%\.ai-town\preferences\*.md` | User only | All agents (read-only) | Long-lived / stable |
| **2 — Project** | `memory/projects/<name>/notes.md` | `master` / `ops` | All agents | Per-project, evolves over time |
| **3 — Agent** | `memory/agent-memory-db/` (LanceDB via `agent-memory-mcp`, one shared DB) | `master` / `ops` | All agents | Persistent, tagged by project |
| **4 — Session** | `temp/context/personal-context.md`, `temp/tasks/`, `temp/reports/` | All agents | All agents | Ephemeral (gitignored) |

---

## Tier 1 — Personal Preferences

**Path:** `%USERPROFILE%\.ai-town\preferences\` (default) or `$AI_TOWN_USER_DIR\preferences\`

Loaded by `scripts/adapters/context-provider.ts` → rendered to `temp/context/personal-context.md` by `bun scripts/sync-configs.ts`.

**Files (tracked templates in `configs/preferences/`, scaffolded by `bun scripts/bootstrap.ts` without overwriting existing user files):**
- `IDENTITY.md` — Name, role, working style
- `DA_IDENTITY.md` — Digital assistant persona, voice, boundaries
- `PRINCIPAL_IDENTITY.md` — Principal goals, strengths, constraints
- `OPERATIONAL_PREFERENCES.md` — Branch strategy, commit style, verification habits
- `AI_WRITING_PATTERNS.md` — Response style, verbosity, output conventions
- `TELOS.md` — Mission, current/ideal state, active goals
- `PROJECTS.md` — Active projects and priorities

**Freshness:** Each file carries YAML frontmatter:
```yaml
---
updated: YYYY-MM-DD
stale_after_days: 90
---
```
Agents check `updated:` on load; if `stale_after_days` has elapsed, flag the file as stale and ask the user to review before acting.

> [!IMPORTANT]  
> `preferences/` is **read-only for all AI agents**. The guardrail plugin (`plugins/ai-town-guardrails.ts`) blocks any `write`/`edit` tool calls targeting this directory. Use `skills/profile` to draft changes; the user applies them.

---

## Tier 2 — Project Notes

**Path:** `memory/projects/<project-name>/notes.md`

Human- and agent-readable notes per project: architectural decisions, non-obvious invariants, known caveats.

**Freshness frontmatter** (optional, recommended):
```yaml
---
updated: YYYY-MM-DD
stale_after_days: 30
---
```

**Standard sections:**

```markdown
## Module Notes
- Architectural decisions, invariants, non-obvious caveats.

## Learnings & Gotchas
<!-- FailureCapture: Symptom → Root Cause → Prevention -->
<!-- Errata: Recurring trap + where it appears -->
```

> [!WARNING]  
> **Write-gate enforced:** Only `master` or `ops` roles may write to `memory/projects/`.  
> `builder` and `scout` are read-only. The guardrail plugin enforces this for all AI harnesses.

**When using the shared `agent-memory-db/`:** Always tag every `store` call with `project:<name>` and filter `search` by `tags: ["project:<name>"]` to prevent cross-project contamination.

---

## Tier 3 — Shared Agent Memory (MCP)

**Path:** `memory/agent-memory-db/` — the **only** agent-memory database for the town.

Managed via `agent-memory-mcp` (LanceDB). Binary data and vector-index files — excluded from Git.

**Rules:**
- Every harness (opencode, kilo, pi, hermes, claude, agy/gemini) MUST set `MEMORY_DB_PATH={{AI_TOWN_ROOT}}/memory/agent-memory-db`. Harness-private or per-project DBs are not allowed.
- Always include `project:<name>` in `tags` on every `store`, and filter `search`/`recall` with `tags: ["project:<name>"]`.
- Only `master` and `ops` roles may write memory; `builder` and `scout` are read-only.
- At session start, `recall` relevant topics before acting; at session end, `store`/`store_batch` durable decisions, fixes, and gotchas.
- **Typed memory (recommended):** add one type tag per durable fact: `type:decision`, `type:bugfix`, `type:preference`, `type:pattern`, `type:proposal`, or `type:incident`. Add `status:*` / `source:*` only when useful. Keep entries small, factual, and non-secret.
- **Hygiene cadence:** prefer `update` over duplicate `store`; use `stats` periodically; run `prune` in dry-run mode before deleting; do not store secrets, credentials, live env values, or transient chatter.
- **Lookup-before-write:** before storing, `recall`/`search` by topic and `project:<name>` to avoid duplicates and to place facts in the right tier (personal/project/agent).

**Backup (PowerShell):**
```powershell
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
Copy-Item -Recurse "./memory/agent-memory-db" "./backups/agent-memory-db-$stamp"
```

---

## Tier 4 — Session Context

**Path:** `temp/` (gitignored)

| File | Purpose |
|------|---------|
| `temp/context/personal-context.md` | Rendered personal context from Tier 1 (re-generated by `bun run sync`) |
| `temp/tasks/<id>-<role>.md` | Task briefs dispatched via Herdr or manually |
| `temp/reports/<id>-<role>.md` | Agent completion reports |
| `temp/responses/<dd-mm-yyyy>/<hh-mm-ss>[-title].md` | User-facing response log (all harnesses) |

Session files are transient and cleared between task cycles. The guardrail plugin's compaction hook (`ctx.session.hook("compaction")` in OpenCode v2) injects active task briefs and modified file lists into session recovery context.

---

## Freshness Check Rule

Before an agent acts on a Tier 1 or Tier 2 file, it should:
1. Read the `updated:` date from YAML frontmatter.
2. Compute `days_since_update = today - updated`.
3. If `days_since_update > stale_after_days`, output a stale warning and ask the user to confirm before proceeding.

`bun scripts/doctor.ts` reports stale Tier 1/Tier 2 files as warnings, and `bun scripts/scan-conflicts.ts` reports them as `memory-freshness-stale` conflicts for preflight visibility.

---

## Integrity & Placement Checks

- **Single canonical DB:** only `memory/agent-memory-db/` is allowed. Doctor/scan-conflicts fail on stray `agent-memory-db/` directories elsewhere in the repo.
- **No isolated project DBs:** project folders under `memory/projects/<name>/` should use Markdown notes and the shared tagged DB; do not create `memory/projects/<name>/agent-memory-db/`.
- **Placement test:** put stable user preferences in Tier 1, project decisions/gotchas in Tier 2, reusable cross-session facts in Tier 3 with `project:<name>` tags, and transient handoffs in Tier 4 `temp/`.
- **Boundary check:** never store secrets, credentials, tokens, or private production data in any memory tier; redact before storing/reporting.

## Zero New Databases

> [!NOTE]  
> AI Town intentionally uses **no new databases**. All structured memory is plain Markdown (`notes.md`, `preferences/*.md`) or the existing `agent-memory-mcp` LanceDB store. This keeps the system portable, inspectable, and Git-friendly (excluding binary DB files via `.gitignore`).

---

## Project Template

Copy `memory/projects/_example/` when onboarding a new project:
```powershell
Copy-Item -Recurse "memory/projects/_example" "memory/projects/<your-project>"
```

Then update `notes.md` with your project's initial context and set `updated:` to today's date.
