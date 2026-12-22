# 01 — Folder Structure

## Evidence (2026-12-22)

| Dir | Files | Size | Tracked | Note |
|-----|-------|------|---------|------|
| `temp/` | 822 | 7.5 MB | 0 | `responses/` 442, `reports/` 174, `tasks/` 150 (v1), `plans/` 14; **project files at root** (`*-diff.txt`, `all-db-openapi.json`, `schema-dump.txt`, `HANDOFF_*.md`, `SUMMARY_BACKEND.md`) |
| `graphify-out/` | 183 | 26.8 MB | 0 | dated snapshot folders + cache |
| `plugins/` | 162 | 3.0 MB | 162 | mostly `plugins/egm` incl. an Astro `site/` |
| `scripts/` | 62 | 1.0 MB | 62 | 22.3k lines, 28 CLIs |
| `skills/` | 57 | 0.7 MB | 57 | `asd-ste100` 263 KB, `spec-kit` 160 KB |
| `memory/` | 24 | 0.2 MB | 7 | projects, town, learning, graph, empty `agent-memory-db/` |
| `work/` | 15 | 34 KB | 1 | only `work/README.md` tracked |
| `.specify/` | 21 | 149 KB | 21 | spec-kit scaffold; only referenced by `skills/spec-kit/` |
| `sessions/` | — | — | — | documented in `AGENTS.md` history, does not exist |

`.gitignore` carries ~30 rules, most of them hiding local state that lives inside the repo dir.

## Problems

1. **Code and state share one tree.** Every new state folder needs a new `.gitignore` rule and a leak-gate update. One missed rule leaks user data into an open-source repo.
2. **`temp/` split never landed in practice.** `AGENTS.md` says `temp/<project>/<type>/dd-mm-yyyy/...`, but only `temp/town/` exists; everything else is flat `temp/{tasks,reports,responses,plans}` plus project dumps at `temp/` root.
3. **No expiry.** `temp/` only grows. `task.ts archive --older 7d` covers `work/`, nothing covers `temp/`.
4. **Generated output in the source tree:** `graphify-out/`, `work/board.json`, `town/agents.json`, `evals/results/`.
5. **Third-party scaffolds at top level:** `.specify/` (21 files) and `plugins/egm/site/` add weight to scans and to the repo for one optional skill.

## Target layout

```text
ai-town/                      # REPO = code only, everything tracked
  AGENTS.md  README.md  LICENSE  package.json  bun.lock
  town/                       # rules, boot, roles, schemas, templates, glossary (static)
  skills/                     # shared skills
  plugins/                    # optional plugins (egm without site/ → separate repo or release asset)
  configs/                    # harness templates
  scripts/{cli,lib,adapters}/
  evals/{town,fixtures}/      # results go to $AI_TOWN_HOME
  tests/
  docs/                       # architecture.md + adr/ only

$AI_TOWN_HOME/                # STATE = per user, never in git (default ~/.ai-town/)
  config.json                 # was .personal/local.config.json
  profile.md                  # was .personal/profile.md
  .env
  memory/
    db/                       # agent-memory LanceDB
    town/LEARNINGS.md         # local lessons (see 02 for export flow)
    projects/<p>/             # README.md, notes.md, decisions.md, glossary.md
  work/<id>/                  # task folders + board.json
  work/_archive/YYYY-MM/
  temp/<project>/<type>/...   # scratch, expires
  cache/graphify/<repo>/      # was graphify-out/
  logs/events.jsonl           # was temp/events.jsonl
  worktrees/                  # was .town-worktrees/
```

Resolution rule (one function in `scripts/lib/common.ts`, next to `getRootDir`): `getHomeDir() = $AI_TOWN_HOME ?? ~/.ai-town`. All writers of state call it; all readers of code call `getRootDir()`.

### Why `work/` moves out

The v2 design said `work/` should be committed. The repo now ignores `work/*` (open-source decision). That makes `work/` pure local state, so it belongs in the data home. Tasks that **should** be public (town development) can be exported deliberately (`task.ts export <id>` → `docs/adr/` or a PR description), not committed by default.

## Migration map

| Old | New | Notes |
|-----|-----|-------|
| `.personal/local.config.json` | `$AI_TOWN_HOME/config.json` | keep reading old path for one release |
| `.personal/profile.md`, `.personal/context/` | `$AI_TOWN_HOME/profile.md`, `.../context/` | |
| `.env` | `$AI_TOWN_HOME/.env` | `.env.example` stays in repo |
| `memory/agent-memory-db/` | `$AI_TOWN_HOME/memory/db/` | update `mcp/mcp.json` `MEMORY_DB_PATH` template var |
| `memory/projects/*` (except `_example`) | `$AI_TOWN_HOME/memory/projects/` | `_example` stays in repo as template under `town/templates/project/` |
| `memory/learning/`, `memory/graph/` | see 02 (retire or move to `cache/`) | |
| `work/` | `$AI_TOWN_HOME/work/` | `work/README.md` → `town/` docs |
| `temp/` | `$AI_TOWN_HOME/temp/` | do the WP-3.2 archive move at the same time |
| `temp/events.jsonl` | `$AI_TOWN_HOME/logs/events.jsonl` | |
| `graphify-out/` | `$AI_TOWN_HOME/cache/graphify/<repo>/` | per repo, not per town |
| `.town-worktrees/` | `$AI_TOWN_HOME/worktrees/` | |
| `evals/results/` | `$AI_TOWN_HOME/evals/results/` | |
| `.specify/` | delete or move under `skills/spec-kit/assets/` | only the skill references it |

After the move, `.gitignore` shrinks to `node_modules/`, `*.log`, OS files.

## `temp/` policy (until and after the move)

- Every write goes through `write-temp.ts` (already project-scoped + redacted). Forbid raw writes to `temp/` root with a guard rule (hook exists for scope; add "temp root" case).
- Expire: `temp/**` older than 14 days → delete; `temp/<p>/reports` older than 30 days → `work/_archive` or delete. One `doctor.ts --fix-temp` or a `task.ts archive` extension.
- Move today's project dumps at `temp/` root to `temp/<project>/scratch/` once, then enforce.

## Risks

- Every CLI that builds paths from `getRootDir()` + `temp|memory|work` must change. Grep count before starting: `git grep -n "'temp'\|'memory'\|'work'" scripts | wc -l`.
- Harness configs render `{{AI_TOWN_ROOT}}/memory/...`; add `{{AI_TOWN_HOME}}` to `renderTemplate` in `sync-configs.ts`.
- Do it in one release with a read-old-path fallback and a `bootstrap.ts --migrate-home` step; never delete old paths automatically.
