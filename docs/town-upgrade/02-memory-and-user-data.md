# 02 — Memory, Local Storage, User Data

## Inventory: 10 places hold "memory" today

| # | Store | Format | Writer | Reader | Notes |
|---|-------|--------|--------|--------|-------|
| 1 | `memory/agent-memory-db/` | LanceDB via `agent-memory` MCP | master/ops | all | **folder is empty (0 KB) in the repo dir** → DB lives elsewhere or is unused; verify `MEMORY_DB_PATH` render |
| 2 | `memory/town/LEARNINGS.md` | markdown, 15.8 KB, 2 sections, ~30 bullets | master/ops | boot hook (last 3 lines) | **tracked in git** |
| 3 | `memory/projects/<p>/{README,notes}.md` | markdown | master/ops | `task.ts claim` → `context.md` | ignored |
| 4 | `memory/projects/<p>/LEARNINGS.md` | markdown | ? | ? | contradicts rule "lessons go to town LEARNINGS"; 4 projects have one |
| 5 | `memory/projects/<p>/{decisions,glossary}.md` | markdown | interview skill | claim | only in `_example` so far |
| 6 | `memory/learning/{ledger.jsonl,applied,pending,backups}` | JSON | `learning.ts` | `learning.ts` | 1,370-line lib |
| 7 | `memory/graph/graph.json` | JSON | `memory-graph.ts` / `learning-graph.ts` (1,067 lines) | `learning.ts:1303,1344`, `self-learning` skill | not in boot or claim path |
| 8 | `town/MISTAKES.md` | markdown | ops (manual) | boot | tracked; seeded from #2 |
| 9 | `work/<id>/facts.jsonl` | JSONL | workers | workers | per task, good |
| 10 | Harness-native memory (`~/.claude/projects/*/memory/`, etc.) | markdown | each harness | that harness only | invisible to other harnesses |

Plus `temp/events.jsonl` (75 lines) and `graphify-out/` acting as structural memory.

## Problems

1. **No single answer to "where does a lesson go?"** Five candidate homes (#2, #4, #6, #7, #8) and two indexes (DB #1, graph #7).
2. **Heavy write paths, thin readers.** #6 and #7 take ~2.4k lines of code; only `learning.ts` itself and the `self-learning` skill read them. Boot, claim and dispatch never do.
3. **Harness memory is a silo.** Claude auto-memory stores user preferences (e.g. "caveman ultra", "delegate recon") that other harnesses never see, and that duplicate `.personal/` preferences.
4. **Personal data mixed into tracked files.** `memory/town/LEARNINGS.md` is tracked; lessons are written from real project work. The leak gate only checks 4 denylist terms.
5. **User data scattered:** `.personal/` (config, profile, context), `.env`, `memory/projects/`, `temp/responses/`, harness home dirs.

## Target: 3 tiers, one home each

| Tier | Question it answers | Home | Format | Loaded |
|------|--------------------|------|--------|--------|
| **Facts** | "What is true about project P?" | `$AI_TOWN_HOME/memory/projects/<p>/` (`README.md` front-matter: stack, domain, repo; `notes.md`; `decisions.md`; `glossary.md`) | markdown | pushed on `task.ts claim` into `context.md` (exists) |
| **Lessons** | "What should agents do differently?" | `$AI_TOWN_HOME/memory/LEARNINGS.md` (scoped `## town` / `## project:<p>`) → promoted top items → `town/MISTAKES.md` (repo, generic only) | markdown | MISTAKES at boot; project section at claim |
| **Recall** | "Have we seen something like this?" | `$AI_TOWN_HOME/memory/db/` (agent-memory) | LanceDB | on demand (`recall`) |

Everything else is either an index (rebuildable → `cache/`) or deleted:

| Store | Action |
|-------|--------|
| `memory/projects/<p>/LEARNINGS.md` | merge into `## project:<p>` of the single LEARNINGS, then delete |
| `memory/learning/{applied,backups,pending}` | keep only `ledger.jsonl` (audit trail); backups → git-free `cache/`, 30-day expiry |
| `memory/graph/graph.json` + `learning-graph.ts` | derived index → move to `$AI_TOWN_HOME/cache/`, rebuild on demand; retire if `learning.ts` graph helpers stay unused by boot/claim for one release |
| harness-native memory | one-way sync: harness memory files with `type: user|feedback` → proposed edits to `$AI_TOWN_HOME/profile.md` via `learning.ts review` (reuse existing review flow). Do not mirror back |

### Lesson flow for an open-source town

```text
worker report.md  ## Learning proposal
      │  learning.ts review (exists; now scans work/)
      ▼
$AI_TOWN_HOME/memory/LEARNINGS.md        ← private, per user
      │  learning.ts export-town  (exists; generic-only + denylist gate)
      ▼
PR to repo: town/MISTAKES.md or skills/<s>/SKILL.md   ← public, reviewed
```

Rule: the repo never holds raw lessons, only promoted generic ones that went through review. This removes #2 from git.

## User data

One folder, one file per concern:

```text
$AI_TOWN_HOME/
  config.json     # roles, agents, paths, personalization (was .personal/local.config.json)
  profile.md      # identity, style, preferences (merge .personal/profile.md + preference-templates output)
  .env            # secrets/env (was repo .env)
  context/personal-context.md   # generated, rebuildable
```

- `doctor.ts` checks file mode (owner-only) on `config.json`/`.env` where the OS supports it.
- Redaction (`scripts/lib/redact.ts`) already exists; make it the only writer path for anything that may leave the machine (weekly metrics, exported lessons, PR text).
- Add `profile.md` → `defaultMode` so caveman/ponytail-style preferences live in one place, not per harness.

## Verify before acting

- Where the agent-memory DB really is: `bun scripts/cli/doctor.ts` MCP check, or inspect rendered `~/.claude.json` `MEMORY_DB_PATH`.
- Who calls the `learning.ts` graph helpers (`:1303`, `:1344`) at runtime.
