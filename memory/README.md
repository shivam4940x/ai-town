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
| **1 — Personal** | `<AI_TOWN_ROOT>/.personal/preferences/*.md` | User only | All agents (read-only) | Long-lived / stable |
| **2 — Project** | `memory/projects/<name>/notes.md` | `master` / `ops` | All agents | Per-project, evolves over time |
| **3 — Agent** | `memory/agent-memory-db/` (LanceDB via `agent-memory-mcp`, one shared DB) | `master` / `ops` | All agents | Persistent, tagged by project |
| **4 — Session** | `.personal/context/personal-context.md`, `temp/tasks/`, `temp/reports/` | All agents | All agents | Ephemeral (gitignored) |

---

## Tier 1 — Personal Preferences

**Path:** `<AI_TOWN_ROOT>/.personal/preferences/` (default) or `$AI_TOWN_USER_DIR/preferences/`

Loaded by `scripts/adapters/context-provider.ts` → rendered to `.personal/context/personal-context.md` by `bun scripts/sync-configs.ts`.

**Files (sanitized tracked templates in `configs/preference-templates/`, scaffolded by `bun scripts/bootstrap.ts` into `.personal/preferences/` without overwriting existing user files):**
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
> **Write-gate policy:** Only `master` or `ops` roles may write to `memory/projects/`; `builder` and `scout` are read-only. This policy applies town-wide, but the checked-in OpenCode guardrail technically enforces it only in OpenCode. Enforcement in other harnesses varies; never assume it is technically enforced everywhere.

**When using the shared `agent-memory-db/`:** Always tag every `store` call with `project:<name>` and filter `search` by `tags: ["project:<name>"]` to prevent cross-project contamination.

**Reading project context:** `bun scripts/project-context.ts --project <name>` prints a read-only projection of only that project's `README.md` and `notes.md`, plus the exact `project:<name>` lookup instruction. It rejects invalid names and any symlink/path escape, flags stale or invalid freshness metadata, and bounds output size. A missing project folder is not an error: the CLI prints a no-memory projection and exits 0. Freshness warnings are emitted once in the Markdown/JSON stdout payload (stderr is reserved for actual errors). Task briefs must include only this output - never personal preferences or neighboring project notes.

**Strict recall for task briefs:** add `--strict-freshness`. Existing files whose freshness is stale, invalid, or missing are marked omitted and their content is withheld from both Markdown and JSON; fresh files remain available. The CLI exits 2 when at least one file was omitted, and 0 for valid context, a missing project folder, or missing files. The default mode remains warn-only and keeps content for backward compatibility.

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
| `.personal/context/personal-context.md` | Rendered personal context from Tier 1 (re-generated by `bun run sync`) |
| `temp/tasks/<id>-<role>.md` | Task briefs dispatched via Herdr or manually |
| `temp/reports/<id>-<role>.md` | Agent completion reports |
| `temp/responses/<dd-mm-yyyy>/<hh-mm-ss>[-title].md` | User-facing response log (all harnesses) |

Session files are transient and cleared between task cycles. The guardrail plugin's compaction hook (`ctx.session.hook("compaction")` in OpenCode v2) injects active task briefs and modified file lists into session recovery context.

---

## Learning Graph (Derived View)

`bun scripts/memory-graph.ts build` projects the memory above into a local graph:

| Source | Node kind |
|--------|-----------|
| `skills/*/SKILL.md` | `skill` |
| `memory/projects/<name>/{README,notes}.md` | `project` |
| `.personal/preferences/*.md` | `preference` |
| Tier 3 `agent-memory-mcp` entries | `agent-memory` |

Edges come from explicit `related_skills`/`related` frontmatter, `[[wikilinks]]`, and lexical similarity between node bodies. The graph is **derived, read-only, and never a source of truth**: rebuilding it cannot change memory.

```bash
bun scripts/memory-graph.ts build            # write memory/graph/{graph.json,GRAPH_REPORT.md}
bun scripts/memory-graph.ts stats
bun scripts/memory-graph.ts list --kind skill
bun scripts/memory-graph.ts query "image paths"
bun scripts/memory-graph.ts explain skill:self-learning
bun scripts/memory-graph.ts path self-learning graphify
bun scripts/memory-graph.ts journey --days 14
```

`memory/graph/` is gitignored. Tier 3 reads are best-effort: if `agent-memory-mcp` is unavailable the build still succeeds and records a warning.

---

## Learning Curator (Proposal → Apply)

The curator turns evidence into durable memory without letting a report write wherever it wants.

1. **Review** - `bun scripts/learning.ts review` scans recent `temp/reports/*.md` for explicit `## Learning Proposal` blocks and writes a pending JSON file under `memory/learning/pending/`. It never writes Tier 2/3.
2. **Apply** - `bun scripts/learning.ts apply memory/learning/pending/<file>.json --role master` validates the role (`master`/`ops` only), redacts secrets/paths, skips duplicates, backs up the target, and appends a ledger entry. A fully applied proposal moves to `memory/learning/applied/`; use `--dry-run` to preview.
3. **Reject** - `bun scripts/learning.ts reject memory/learning/pending/<file>.json --reason "why"` moves a proposal to `memory/learning/rejected/` without touching memory, keeping an audit trail.
4. **Rollback / prune** - `bun scripts/learning.ts rollback <ledger-id>` restores a Tier 2 file only when it has not drifted. `bun scripts/learning.ts prune` lists stale/isolated memory and deletes nothing.

Proposal template inside a report:

```markdown
## Learning Proposal
- **Trigger:** failure
- **Project scope:** `project:<name>`
- **Symptom:** what went wrong
- **Evidenced root cause:** verified cause
- **Prevention:** the specific change or check
- **Verification:** command or test that proves it
- **Confidence:** high | medium | low
```

Tier 2 entries append under `## Learnings & Gotchas` in that project's `notes.md`. Tier 3 entries (`Suggested tier: 3`, or project scope `global`) are stored through `agent-memory-mcp` with `project:<name>` tags. `memory/learning/` is gitignored except that it should be backed up alongside the DB if it matters.

---

## Freshness Check Rule

Before an agent acts on a Tier 1 or Tier 2 file, it should:
1. Read the `updated:` date from YAML frontmatter.
2. Compute `days_since_update = today - updated`.
3. If `days_since_update > stale_after_days`, output a stale warning and ask the user to confirm before proceeding.

`bun scripts/project-context.ts --project <name>` performs this check for Tier 2 files (`README.md` and `notes.md`) and prints a clear warning for stale, invalid, or missing `updated:` metadata. Add `--strict-freshness` for task briefs to withhold omitted files (exit 2 when any are omitted). `bun scripts/doctor.ts` reports stale Tier 1/Tier 2 files as warnings, and `bun scripts/scan-conflicts.ts` reports them as `memory-freshness-stale` conflicts for preflight visibility; both include project `README.md` as well as `notes.md`.

---

## Integrity & Placement Checks

- **Single canonical DB:** only `memory/agent-memory-db/` is allowed. Doctor/scan-conflicts fail on stray `agent-memory-db/` directories elsewhere in the repo.
- **No isolated project DBs:** project folders under `memory/projects/<name>/` should use Markdown notes and the shared tagged DB; do not create `memory/projects/<name>/agent-memory-db/`.
- **Placement test:** put stable user preferences in Tier 1, project decisions/gotchas in Tier 2, reusable cross-session facts in Tier 3 with `project:<name>` tags, and transient handoffs in Tier 4 `temp/`.
- **Boundary check:** never store secrets, credentials, tokens, or private production data in any memory tier; redact before storing/reporting.

## Zero New Databases

> [!NOTE]  
> AI Town intentionally uses **no new databases**. Structured memory is plain Markdown (`notes.md`, `preferences/*.md`) or the existing `agent-memory-mcp` LanceDB store. The learning graph and curator add only derived JSON/JSONL/Markdown files under gitignored `memory/graph/` and `memory/learning/`, so the system stays portable, inspectable, and Git-friendly.

---

## Project Template

Copy `memory/projects/_example/` when onboarding a new project:
```powershell
Copy-Item -Recurse "memory/projects/_example" "memory/projects/<your-project>"
```

Then update `notes.md` with your project's initial context and set `updated:` to today's date.
