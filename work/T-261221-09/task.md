---
id: T-261221-09
title: "WP-3.1: cutover herdr templates and dispatch skills to v2"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - configs/herdr-core/templates/builder.md
  - configs/herdr-core/templates/scout.md
  - configs/herdr-core/templates/reviewer.md
  - configs/herdr-core/templates/ops.md
  - configs/herdr-core/templates/graph-refresh.md
  - skills/town-dispatch/SKILL.md
  - skills/herdr-master/SKILL.md
  - configs/templates/boot-checklist.md
proof:
  - "bun run check"
  - "bun run evals -- --dry-run"
  - "bun test tests/no-hardcoded-paths.test.ts tests/guardrails.test.ts"
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - asd-ste100
  - token-economy
reuse: wp31-cutover
master_pane: t108
plan: inline
state: submitted
owner: opencode@t112#ses_d67944864ffecnG9uq5MQoKIC5
worktree: D:\ai-town\.town-worktrees\T-261221-09-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-3.md` (WP-3.1), `docs/town-v2/roles-and-communication.md` (§2-4), `configs/herdr-core/templates/*.md`, `skills/town-dispatch/SKILL.md`, `skills/herdr-master/SKILL.md`, and `configs/templates/boot-checklist.md`.
2. Update all 5 `configs/herdr-core/templates/*.md` so workers expect `TASK <id> work/<id>/task.md`, use `task.ts claim|heartbeat|submit|verify|close|reject|block`, and report back via `task.ts` callbacks; keep a 1-line note that v1 briefs in `temp/tasks/` are legacy, read-only. Respect guardrail caps (<= 25 lines / <= 2.5 KB per template) and keep `{{AI_TOWN_ROOT}}` / `{{TOOLING_WORKFLOW}}` / `{{*_CMD}}` placeholders intact.
3. Update `skills/town-dispatch/SKILL.md` (replace v1 brief template with link to `town/templates/task.md` + `task.ts new|ready|claim|submit|verify|close`), `skills/herdr-master/SKILL.md` (dispatch steps use `task.ts`), and `configs/templates/boot-checklist.md` (add 1-line v2 task protocol pointer, keep <= 25 lines / <= 2.5 KB).
4. Record before/after `bun run evals -- --dry-run` results in `work/T-261221-09/report.md` and run all proof commands inside the worktree. (Do NOT run `bun run sync` from inside the worktree — master will sync after cherry-picking to `v2`.)

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-3.md` (WP-3.1)
- Baseline evals before WP-3.1: `evals/results/2026-12-21-claude-dryrun.json` (8/8 PASS)
- Prior tasks: WP-1.10 pilot gate PASS (`docs/metrics/pilot-1.md`)

## Constraints
- Edit ONLY inside your assigned worktree (`D:/ai-town/.town-worktrees/T-261221-09-builder`). NEVER edit files directly in `D:/ai-town/` except `work/T-261221-09/report.md`.
- Preserve `{{AI_TOWN_ROOT}}` and template placeholders (no hardcoded drive paths).
- Do NOT overwrite user home configs (`bun run sync`) from inside the worktree; run `bun scripts/cli/sync-configs.ts --check` only if validating, noting master runs `bun run sync` post-merge. Wait: `bun run check` checks home configs against main repo, so run `bun test tests/no-hardcoded-paths.test.ts tests/guardrails.test.ts` and `bun run evals -- --dry-run` inside worktree, and verify `bun run check` passes cleanly after checking template caps (or note pre-sync drift if templates changed).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- manual: All 5 Herdr templates, `skills/town-dispatch/SKILL.md`, `skills/herdr-master/SKILL.md`, and `configs/templates/boot-checklist.md` point to `task.ts` and `work/<id>/task.md` with 1-line legacy `temp/tasks/` note (inspect diff).
- `bun run check` exits 0 (or confirms only expected unsynced template diff prior to master `bun run sync`).
- `bun run evals -- --dry-run` exits 0 with 8/8 cases valid.
- `bun test tests/no-hardcoded-paths.test.ts tests/guardrails.test.ts` exits 0.

## Out of scope
- Legacy archiving (WP-3.2), `town/BOOT.md` / `town/RULES.md` rewrite (WP-3.3), role cards (WP-3.4).




