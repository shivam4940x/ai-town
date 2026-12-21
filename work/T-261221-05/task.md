---
id: T-261221-05
title: "WP-2.5: independent verifier clean re-run and verify-pack"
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
worktree: D:\ai-town\.town-worktrees\T-261221-05-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-2.md` (WP-2.5) and `scripts/cli/task.ts` (`close`, `reject`, `runGuards`).
2. Enhance `task.ts close`: when `report.md` specifies `commit` (in a git repo), create a temporary detached worktree at `report.commit`, run every `proof` command there with a timeout, write `proof_rerun` into `verify.md` (overwriting verifier-supplied values), and compute `git diff --name-only <base>..<commit>` vs `scope` globs into `verify.md` `scope_violations` (refuse close and suggest `reject` on any non-zero exit or scope violation; keep existing fallback when no `commit` is present for non-git unit tests). Also enforce verifier `budget.tier` >= author's `budget.tier` when `risk: high` is set on the task.
3. Add `task.ts verify-pack <id>`: print the verifier input bundle (`task.md`, `plan.md` if present, diff stat + diff, proof output) while **excluding** `report.md` body (include `report.md` front-matter only) to prevent anchoring.
4. Enhance `task.ts reject`: run `proof` twice; if results differ (one passes, one fails), add `test-flaky` to `codes` and route `ASSIST` to `ops` instead of author.
5. Add fixture tests in `tests/task-protocol.test.ts` for pass, failing proof, scope violation, `verify-pack` excluding `report.md` body, `risk: high` tier check, and flaky detection.

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.5)
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`
- Prior tasks: T-261221-04

## Constraints
- Edit ONLY inside your assigned worktree path (`worktree:` in `work/T-261221-05/task.md`). NEVER edit files directly inside `D:/ai-town/` except `work/T-261221-05/report.md`.
- Stay within declared scope (`scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- `bun test tests/task-protocol.test.ts` exits 0 and covers clean re-run pass, failing proof refusal, scope violation refusal, `verify-pack` omitting `report.md` body, `risk: high` tier check, and flaky test detection.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Verify-capacity throttle (`> 3` items in submitted/verifying) and `REWORK` deltas (WP-2.6).






