# 03 — Files, Scripts, Docs

## Scripts: 28 CLIs, 22.3k lines

Largest: `task.ts` 1,889 · `learning.ts` (lib) 1,370 · `sync-configs.ts` 1,097 · `guardrails-core.ts` 1,080 · `learning-graph.ts` 1,067 · `ascii-ui.ts` 952 · `watchdog.ts` 900 · `task-model.ts` 876 · `doctor.ts` 873.

### Overlap after v2

| v1 / overlapping CLI | v2 replacement | Action |
|----------------------|----------------|--------|
| `town-loop.ts` (586 lines, `temp/town-state.json`) | `task.ts` + `work/board.json` | delete after WP-3.2 move |
| `verify-task.ts` | `task.ts verify/close` | delete after WP-3.2 |
| `lint-brief.ts` (v1+v2 dual) | `task.ts lint` | delete after WP-3.2 (plan already says "drop v1 lint") |
| `report.ts`, `write-temp.ts` | `task.ts` writes `work/<id>/report.md` | keep `write-temp.ts` only if `temp/` survives (see 01) |
| `town-status.ts` | `task.ts board` + `town-metrics.ts --table` | merge into `town-metrics.ts status` |
| `memory-graph.ts` + `learning-graph.ts` | read only by `learning.ts` + `self-learning` skill | move output to cache; retire if unused (see 02) |
| `self-improvement-loop.sh` | `town-auto` skill + `learning.ts` | check callers; likely delete |
| `watchdog.ts` (900) | `task.ts` stale detection in `town-metrics.ts` | check what it still watches; fold or delete |

Rule to adopt: a CLI with no caller in `skills/`, `configs/`, `package.json`, `tests/`, or `town/` for 30 days is a delete candidate. `skill-audit.ts` exists; add a `cli-audit` mode next to it rather than a new tool.

### Split `task.ts`

1,889 lines in one CLI is the main token sink when an agent must read it. Split by command group, keep one entry:

```text
scripts/cli/task.ts            # argv → dispatch only
scripts/lib/task/{lifecycle,gates,verify,facts,suggest,drift}.ts
```

No behavior change; the agent then reads ~300 lines instead of ~1,900.

## Docs: 147 KB tracked

| Path | Size | State | Action |
|------|------|-------|--------|
| `docs/town-v2/*.md` (10 files) | ~95 KB | **implemented**; README still says "proposal / planning only, nothing implemented" | collapse into `docs/architecture.md` (≤ 300 lines: what exists, how it fits) + `docs/adr/000N-*.md` for each real decision (work dir, verifier identity, dual-format cutover, hook matrix) |
| `docs/town-v2/execution/phase-*.md` | ~41 KB | done work packages | move to `docs/adr/history/` or delete; git history keeps them |
| `docs/town-v2/execution/hook-matrix.md` | 6 KB | living reference | move to `docs/reference/hook-matrix.md` |
| `docs/metrics/pilot-1.md` | 4.5 KB | personal dev metric | untrack (see 04) |
| `town/STATUS.md` | — | session handoff | untrack → `$AI_TOWN_HOME/STATUS.md` |
| `docs/architecture/intent-runbooks.md`, `docs/lavish.md`, `docs/INSTALLATION.md` | 13 KB | user docs | keep; link from README |

Agents should never need `docs/` at boot. Point skills at `docs/architecture.md` sections by anchor, not at the v2 plan set.

## `town/` hygiene

- `town/agents.json` is **generated** by `sync-configs.ts` from local config but **tracked**, and `town/agents.json.ai-town.bak` is tracked too. Track only `agents.base.json`; write the generated file to `$AI_TOWN_HOME/agents.json` (or gitignore it).
- `town/roles/.gitkeep`, `town/schemas/.gitkeep`, `town/templates/.gitkeep`, `town/examples/.gitkeep` sit next to real files → delete.
- `town/templates/local.config.example.json` duplicates the root example config mentioned in `AGENTS.md` history → keep one.

## Root

- `pnpm-lock.yaml` + `bun.lock`: bun is the only runtime (`package.json` scripts all `bun …`, no `packageManager` field). Delete `pnpm-lock.yaml`; add `"packageManager": "bun@<ver>"`.
- `proxy.log` at root (ignored by `*.log`) → write to `$AI_TOWN_HOME/logs/`.
- `THIRD_PARTY_NOTICES.md` fine; check it lists `plugins/egm` and `.specify` origins.

## Plugins

`plugins/egm` is 3 MB / 162 files, including an Astro `site/` with its own `package.json`. The town needs only `plugins/egm/skills/*` and adapters. Move `site/` to its own repo or a release branch; keep skills + adapters.
