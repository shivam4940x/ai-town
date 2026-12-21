---
id: T-261221-04
title: "WP-2.2: gate build claim on accepted plan or inline steps"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - scripts/lib/task-model.ts
  - scripts/cli/task.ts
  - tests/task-protocol.test.ts
proof:
  - "bun test tests/task-protocol.test.ts"
  - "bunx tsc --noEmit"
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - token-economy
reuse: t10h
master_pane: t108
plan: inline
state: closed
owner: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
worktree: D:\ai-town\.town-worktrees\T-261221-04-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-2.md` (WP-2.2) and `scripts/cli/task.ts` (`runGuards` for `claim`).
2. Add a guard on `claim` for `kind === 'build'`: refuse unless `work/<id>/plan.md` exists with a non-empty `## Accepted` section OR task front-matter `plan === 'inline'` and `## Goal` contains >= 3 numbered steps (e.g. `1.`, `2.`, `3.`).
3. On refusal, deliver `ASSIST <id> ambiguous-spec: plan not accepted` via `deliverCallback` and exit non-zero with a clear error telling the worker exactly what is missing.
4. Add tests in `tests/task-protocol.test.ts` for both accepted-plan (`plan.md` with `## Accepted`) and `plan: inline` (>= 3 numbered steps) paths, plus refusal + `ASSIST` callback when missing (and update any existing `build` claim test fixtures if they lacked `plan: inline` / 3 steps).

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.2)
- Files: `scripts/lib/task-model.ts`, `scripts/cli/task.ts`, `tests/task-protocol.test.ts`
- Prior tasks: T-261221-03 (WP-2.1)

## Constraints
- Edit ONLY inside your assigned worktree path (`worktree:` in `work/T-261221-04/task.md`). NEVER edit files directly inside `D:/ai-town/` except `work/T-261221-04/report.md`.
- Stay within declared scope (`scripts/lib/task-model.ts`, `scripts/cli/task.ts`, `tests/task-protocol.test.ts`).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- `bun test tests/task-protocol.test.ts` exits 0 and covers accepted `plan.md`, `plan: inline` with >= 3 numbered steps, and refusal with `ASSIST <id> ambiguous-spec: plan not accepted`.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Plan vs reality drift check (WP-2.3).






