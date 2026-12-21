---
id: T-261221-03
title: "WP-2.1: intent/spec/plan artifacts and accept stamps in task.ts"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - scripts/cli/task.ts
  - scripts/lib/task-model.ts
  - tests/task-protocol.test.ts
proof:
  - "bun test tests/task-protocol.test.ts"
  - "bunx tsc --noEmit"
budget: { tier: medium, max_turns: 35 }
parent: null
skills:
  - token-economy
reuse: t10h
master_pane: t108
plan: inline
state: closed
owner: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
worktree: D:\ai-town\.town-worktrees\T-261221-03-builder
---

## Goal
1. Read `docs/town-v2/sdlc-pipeline.md` (§2) and `docs/town-v2/execution/phase-2.md` (WP-2.1), plus `town/templates/{intent,spec,plan}.md`.
2. Add `task.ts intent new --project <p> --title <t>` (creates a work item `work/<id>/intent.md` from `town/templates/intent.md`, without `task.md`), `task.ts spec new <id>` (creates `work/<id>/spec.md`), and `task.ts plan new <id>` (creates `work/<id>/plan.md`).
3. Add `task.ts accept <id> <intent|spec|plan> --by <user|master-pane> [--confirm-user]`: lints required headings per template (`sdlc-pipeline.md` §2), refuses second accept if `## Accepted` already exists, appends `## Accepted\n<by> on <ISO date>`, and logs event. `--by user` requires `--confirm-user`.
4. Add tests in `tests/task-protocol.test.ts` covering create (`intent|spec|plan`), lint fail on missing heading, `--confirm-user` requirement, and accept stamp written once (second accept refused).

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.1), `docs/town-v2/sdlc-pipeline.md` (§2)
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`, `town/templates/{intent,spec,plan}.md`
- Prior tasks: T-261221-01, T-261221-02

## Constraints
- Edit ONLY inside your assigned worktree path (`worktree:` in `work/T-261221-03/task.md`). NEVER edit files directly inside `D:/ai-town/` except `work/T-261221-03/report.md`.
- Stay within declared scope (`scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- `bun test tests/task-protocol.test.ts` exits 0 with tests for create, lint fail on missing heading, `--confirm-user`, and single accept stamp.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Build claim plan-accepted gate (WP-2.2).






