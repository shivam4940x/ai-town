# Town Upgrade Review — 2026-12-22

Scope: review of `ai-town` (branch `main` @ `46a2fae`, after the v2 merge) for AI-optimization: folder structure, file structure, local storage, agent memory, user data. **Review only — nothing implemented.** This folder is excluded from git via `.git/info/exclude` (local only), because it names local paths and project names.

## Method (token-cheap)

Numbers first, reads last. About 8 shell calls of `find`/`wc`/`du`/`git ls-files`/`git grep`, plus `doctor.ts boot-tokens` and `leak-check.ts`. No whole-file reads of code; only directory inventories, line/byte counts, `.gitignore`, and targeted `grep` hits. Every claim below cites the command output it came from.

## Headline

The repo mixes three things that have different owners and lifecycles:

| Kind | Owner | Lifecycle | Today lives in |
|------|-------|-----------|----------------|
| **Code** (scripts, skills, templates, schemas) | the open-source project | versioned, reviewed | repo (tracked) |
| **Local state** (config, memory, tasks, logs, caches) | one user on one machine | mutable, private | repo dir, hidden by 25+ `.gitignore` rules |
| **Dev history of the town itself** (v2 plans, status, pilot metrics) | the maintainers | write-once | repo (tracked) |

Almost every problem found comes from that mix: leak risk, `.gitignore` sprawl, `temp/` bloat (822 files, 7.5 MB), project data next to town code, and stale planning docs loaded by agents.

**The one change that unlocks the rest:** move all local state out of the repo into one data home (`$AI_TOWN_HOME`, default `~/.ai-town/`). The repo becomes pure code; `git pull` is always safe; leaks become structurally hard instead of gate-dependent.

## Top recommendations (ranked by impact ÷ effort)

| # | Recommendation | Impact | Effort | Doc |
|---|----------------|--------|--------|-----|
| 1 | Split code vs state: `$AI_TOWN_HOME` for config, memory, work, temp, caches | High | M | [01](01-folder-structure.md) |
| 2 | Untrack session/dev state: `town/STATUS.md`, `town/agents.json(.bak)`, `docs/metrics/pilot-1.md`, user path in `docs/town-v2/*` | High | S | [04](04-open-source-hygiene.md) |
| 3 | One memory model: 3 tiers (facts / lessons / recall DB), retire `memory/learning/*` + `memory/graph/` duplication | High | M | [02](02-memory-and-user-data.md) |
| 4 | Cap and expire `temp/` (442 response logs, 174 reports, 150 v1 tasks; project dumps at `temp/` root) | Med | S | [01](01-folder-structure.md) |
| 5 | Retire v1 tooling after WP-3.2: `town-loop.ts`, `verify-task.ts`, `lint-brief.ts`, `write-temp.ts`, `report.ts`, `town-status.ts` | Med | M | [03](03-files-scripts-docs.md) |
| 6 | Collapse `docs/town-v2/` (130 KB plans, now shipped) into one `docs/architecture.md` + ADRs | Med | S | [03](03-files-scripts-docs.md) |
| 7 | Bring plugin skills under the size cap (EGM skills 13–29 KB each, cap 8 KB) | Med | M | [05](05-token-economy.md) |
| 8 | Drop `pnpm-lock.yaml` (bun is the runtime; two lockfiles drift) | Low | XS | [03](03-files-scripts-docs.md) |
| 9 | Stop logging every user reply to `temp/responses/` by default (442 files, never read back) | Med | XS | [05](05-token-economy.md) |
| 10 | Make `graphify-out/` (26.8 MB) and caches live under `$AI_TOWN_HOME/cache/` | Low | S | [01](01-folder-structure.md) |

## Files

- [01-folder-structure.md](01-folder-structure.md) — target layout, code vs state split, migration map.
- [02-memory-and-user-data.md](02-memory-and-user-data.md) — memory stores inventory (10 found), consolidation, user data and privacy.
- [03-files-scripts-docs.md](03-files-scripts-docs.md) — CLI overlap, docs pruning, generated files, lockfiles.
- [04-open-source-hygiene.md](04-open-source-hygiene.md) — what is tracked but should not be, leak gates.
- [05-token-economy.md](05-token-economy.md) — boot cost, skill sizes, write volume, cheap wins.

## Not checked

- Runtime behavior of each CLI (no tests run; read-only review).
- Content of `memory/town/LEARNINGS.md` line by line (only size and section count).
- Per-harness behavior outside Claude Code.
- `plugins/egm/site/` purpose beyond size.
