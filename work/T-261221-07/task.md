---
id: T-261221-07
title: "WP-2.6: verify-capacity throttle and REWORK delta callback"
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
budget: { tier: medium, max_turns: 25 }
parent: null
skills:
  - token-economy
reuse: subagent-wp26
master_pane: t108
plan: inline
state: closed
owner: antigravity@sub-wp26#sub_wp26
worktree: D:\ai-town\.town-worktrees\T-261221-07-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-2.md` (WP-2.6), `docs/town-v2/roles-and-communication.md` (§2), and `scripts/cli/task.ts` (`ready`, `reject`).
2. Add verify-capacity throttle to `task.ts ready`: for `kind === 'build'`, count items in `work/` with state `submitted` or `verifying`; if count > 3, refuse `ready` unless `--force` is passed.
3. Update `task.ts reject` callback grammar: parse numbered/bulleted findings from `work/<id>/verify.md` `## Findings` (or indices `1..N`), and send `REWORK <id> verify.md#findings <n,m>` (pointer + indices only; fallback `REWORK <id> verify.md#findings 1` if unnumbered).
4. Add tests in `tests/task-protocol.test.ts` covering `> 3` submitted/verifying throttle, `--force` override, non-build exemption, and `REWORK <id> verify.md#findings <n,m>` callback format.

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.6), `docs/town-v2/roles-and-communication.md` (§2)
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`
- Prior tasks: T-261221-05 (WP-2.5)

## Constraints
- Edit ONLY inside your assigned worktree (`D:/ai-town/.town-worktrees/T-261221-07-builder`). NEVER edit `scripts/` or `tests/` directly in `D:/ai-town/`.
- Stay within declared scope.
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- `bun test tests/task-protocol.test.ts` exits 0 with tests for verify-capacity throttle (`> 3` + `--force`) and `REWORK` delta callback.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Budgets/handoff (WP-2.7) and drift check (WP-2.3).






