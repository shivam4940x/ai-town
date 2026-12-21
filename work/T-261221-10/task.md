---
id: T-261221-10
title: "WP-3.5: promote scope, memory, and graphify rules to hooks"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - scripts/cli/guard.ts
  - scripts/lib/guardrails-core.ts
  - scripts/lib/harness-hooks.ts
  - tests/guardrails.test.ts
  - docs/town-v2/execution/hook-matrix.md
proof:
  - "bun test tests/guardrails.test.ts"
  - "bunx tsc --noEmit"
  - "bun run evals -- --dry-run"
budget: { tier: medium, max_turns: 35 }
parent: null
skills:
  - token-economy
reuse: wp35-hooks
master_pane: t108
plan: inline
state: claimed
owner: opencode@t113#ses_d679446c1ffe3Wser0SMSv6MYj
worktree: D:\ai-town\.town-worktrees\T-261221-10-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-3.md` (WP-3.5), `docs/town-v2/context-and-evals.md` (§2), `scripts/cli/guard.ts` (`evaluatePreToolHook`), `scripts/lib/harness-hooks.ts`, and `scripts/lib/guardrails-core.ts` (around line 361).
2. Add current-task resolution helper: read `work/board.json` (using repo root) and find a row with `owner` matching pane `$HC_TERMINAL_ID` (format `<harness>@<pane>#<session>` or exact pane) and state `claimed|in_progress`. When NO current task exists, add NO new blocks (ad-hoc sessions unchanged).
3. Enforce active-task hooks inside `checkToolExecuteBefore` / `evaluatePreToolHook`:
   - Write/Edit/MultiEdit outside task `scope` globs (and outside `work/<id>/`, `temp/<project>/`) -> block naming the scope.
   - Read/Grep/Glob into `temp/<other-project>/` or `memory/projects/<other>/` -> block (G4 cross-project isolation).
   - `mcp__agent-memory__memory_store` / `store` without tag `project:<current>` or `scope:town` -> block; `search`/`recall` without project filter -> warn (non-blocking message).
   - Bash containing `graphify update` when current task `kind !== 'graph-refresh'` -> block.
4. Write `docs/town-v2/execution/hook-matrix.md` documenting per installed harness (`claude`, `opencode`, `kilo`, `pi`, `agy`, `cline`, `kiro`, `hermes`) which hooks fire (mark unknown as `"diff gate only"`).
5. Add unit tests in `tests/guardrails.test.ts` covering every rule above with a fixture `work/board.json` + `work/<id>/task.md`, plus the no-current-task pass-through case.

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-3.md` (WP-3.5), `docs/town-v2/context-and-evals.md` (§2)
- Files: `scripts/cli/guard.ts`, `scripts/lib/guardrails-core.ts`, `scripts/lib/harness-hooks.ts`, `tests/guardrails.test.ts`
- Prior tasks: WP-1.3, WP-1.5, WP-2.3 (note: reuse glob matching logic cleanly without importing CLI entrypoints)

## Constraints
- Edit ONLY inside your assigned worktree (`D:/ai-town/.town-worktrees/T-261221-10-builder`). NEVER edit files directly in `D:/ai-town/` except `work/T-261221-10/report.md`.
- Keep hooks fast and file-scoped (no full test runs or subprocess spawns in hook path).
- Do not break any existing guardrail tests (`tests/guardrails.test.ts`).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- Unit tests in `tests/guardrails.test.ts` cover scope write block/allow, G4 cross-project read block, memory_store tag block, memory search warn, `graphify update` block/allow for `graph-refresh`, and no-current-task passthrough (`bun test tests/guardrails.test.ts`).
- `bunx tsc --noEmit` exits 0.
- `bun run evals -- --dry-run` exits 0.
- manual: `docs/town-v2/execution/hook-matrix.md` exists and covers each installed harness (inspect matrix).

## Out of scope
- Changing `configs/herdr-core/templates/*.md` or skills (WP-3.1).


