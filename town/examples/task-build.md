---
id: T-261220-01
title: Add retry to agent-memory client
project: ai-town
kind: build
role: builder
repo: <AI_TOWN_ROOT>
scope:
  - scripts/lib/agent-memory-client.ts
  - tests/memory.test.ts
proof:
  - bun test tests/memory.test.ts
  - bunx tsc --noEmit
budget:
  tier: medium
  max_turns: 40
parent: null
skills:
  - token-economy
reuse: t6v
plan: file
state: ready
---

## Goal
Add one retry with backoff to the agent-memory client so transient failures recover without changing the public API.

## Context
- Intent/Spec/Plan: work/T-261220-01/plan.md
- Files: scripts/lib/agent-memory-client.ts, tests/memory.test.ts
- Prior tasks: T-261219-04

## Constraints
- Keep the existing public function signatures unchanged.
- Do not add dependencies.
- Write only inside declared scope.

## Acceptance
- `bun test tests/memory.test.ts` exits 0 and covers one transient failure then success.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Changing memory schema or DB path.
- Retrying non-transient validation errors.
