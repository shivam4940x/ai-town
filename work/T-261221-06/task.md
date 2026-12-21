---
id: T-261221-06
title: "WP-2.3: plan vs reality drift and bugfix test-first check"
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
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - token-economy
reuse: subagent-wp23
master_pane: t108
plan: inline
state: closed
owner: antigravity@sub-wp23#sub_wp23
worktree: D:\ai-town\.town-worktrees\T-261221-06-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-2.md` (WP-2.3) and `scripts/cli/task.ts` (`verify-pack`, `close`).
2. Add `task.ts drift <id>`: compare `work/<id>/plan.md` `## Files` paths against `git diff --name-only <base>..<commit>` in the task worktree/repo; list unplanned changed files and planned-but-untouched files. Also support writing/displaying the drift summary cleanly (`--json` and text).
3. For tasks with `bugfix: true` front-matter: require `repro_commit` in front-matter or `report.md`; check `git diff <repro_commit>..HEAD -- <test files changed in repro_commit>` is empty; otherwise emit verdict hint `reject: test edited after repro` (and fail/flag in `drift`/`verify`).
4. Add fixture repo tests in `tests/task-protocol.test.ts` covering both `drift` (unplanned + untouched files) and `bugfix: true` test-first check (clean pass vs test edited after `repro_commit`).

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.3)
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`
- Prior tasks: T-261221-04 (WP-2.2)

## Constraints
- Edit ONLY inside your assigned worktree (`D:/ai-town/.town-worktrees/T-261221-06-builder`). NEVER edit `scripts/` or `tests/` directly in `D:/ai-town/`.
- Stay within declared scope.
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- `bun test tests/task-protocol.test.ts` exits 0 with fixture repo tests for `drift` and `bugfix: true` test-first check.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Verify-capacity throttle (WP-2.6) and budgets/handoff (WP-2.7).






