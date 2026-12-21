---
id: T-261221-01
title: "Add town/glossary.md and context glossary test"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - town/glossary.md
  - tests/task-protocol.test.ts
proof:
  - "bun test tests/task-protocol.test.ts"
  - "bunx tsc --noEmit"
budget: { tier: medium, max_turns: 20 }
parent: null
skills:
  - token-economy
reuse: t10h
master_pane: t108
plan: inline
state: closed
owner: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
worktree: D:\ai-town\.town-worktrees\T-261221-01-builder
---

## Goal
1. Inspect `glossaryTerms` in `scripts/cli/task.ts` to verify the exact Markdown format expected for `town/glossary.md`.
2. Create `town/glossary.md` defining core town v2 terms (`task.ts`, `DoR`, `worktree`, `fact ledger`, `handoff`, `ASSIST`, `board`, `scope`).
3. Add a test in `tests/task-protocol.test.ts` verifying `claim` injects matching `town/glossary.md` terms into `work/<id>/context.md`.

## Context
- Intent/Spec/Plan: inline (WP-1.10 pilot task 1; fixes WP-1.7 deviation)
- Files: `scripts/cli/task.ts`, `town/glossary.md`, `tests/task-protocol.test.ts`
- Prior tasks: WP-1.7

## Constraints
- Stay within declared scope (`town/glossary.md`, `tests/task-protocol.test.ts`).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.
- Commit your changes inside your assigned worktree and record `commit: <sha>` in `work/T-261221-01/report.md`.

## Acceptance
- `town/glossary.md` exists and defines core town v2 terms matching `glossaryTerms` parser (`bun test tests/task-protocol.test.ts`).
- `bun test tests/task-protocol.test.ts` exits 0 and covers `context.md` glossary matching.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Changing `scripts/cli/task.ts` or `scripts/lib/task-model.ts`.






