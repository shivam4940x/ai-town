---
id: T-261221-08
title: "WP-2.7: heartbeat budget enforcement and handoff resume"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - scripts/cli/task.ts
  - scripts/lib/task-model.ts
  - tests/task-protocol.test.ts
  - configs/herdr-core/templates/builder.md
proof:
  - "bun test tests/task-protocol.test.ts"
  - "bunx tsc --noEmit"
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - token-economy
reuse: subagent-wp27
master_pane: t108
plan: inline
state: closed
owner: antigravity@sub-wp27#sub_wp27
worktree: D:\ai-town\.town-worktrees\T-261221-08-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-2.md` (WP-2.7), `scripts/cli/town-loop.ts` (heartbeat lines 493-557), `town/templates/handoff.md`, and `configs/herdr-core/templates/builder.md`.
2. Enhance `task.ts heartbeat <id> --turns <n> [--tokens <n>] [--cost <usd>]`: store metrics in `log.jsonl`; at >= 80% of any configured `budget` limit (`max_turns`, `max_tokens`, `max_cost_usd`), print `HANDOFF REQUIRED` and set `handoff_required: true` in front-matter; at >= 100%, transition to `blocked` with code `budget` and deliver `ASSIST <id> budget`.
3. Add `task.ts handoff <id>`: validate `work/<id>/handoff.md` has headings (`State`, `Next step`, `Open questions`, `Files touched`, `Facts added`) and deliver `HANDOFF <id> work/<id>/handoff.md`; update `claim` (`writeTaskContext`) so any existing `work/<id>/handoff.md` is injected FIRST in `work/<id>/context.md`.
4. Add one concise line to `configs/herdr-core/templates/builder.md` telling workers to heartbeat every ~10 turns (keep file <= 25 lines / 2.5 KB).
5. Add tests in `tests/task-protocol.test.ts` for 80% `HANDOFF REQUIRED` flag, 100% `budget` block + `ASSIST`, `task.ts handoff` validation, and `handoff.md` injection order in `context.md`.

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.7)
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`, `configs/herdr-core/templates/builder.md`
- Prior tasks: T-261221-01..05

## Constraints
- Edit ONLY inside your assigned worktree (`D:/ai-town/.town-worktrees/T-261221-08-builder`). NEVER edit `scripts/`, `tests/`, or `configs/` directly in `D:/ai-town/`.
- Stay within declared scope.
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- `bun test tests/task-protocol.test.ts` exits 0 with tests for 80% flag, 100% block, handoff validation, and handoff injection order.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Phase 3 role-card migration (`town/roles/`).






