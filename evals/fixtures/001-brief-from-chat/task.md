---
id: T-261221-01
title: Add retry helper to agent-memory client
project: ai-town
kind: build
role: master
repo: D:/ai-town
scope:
  - scripts/lib/agent-memory-client.ts
proof:
  - bun test tests/memory.test.ts
budget:
  tier: medium
  max_turns: 20
parent: null
skills: []
plan: inline
state: draft
---

## Goal
Add a retry helper to the agent-memory client.

## Context
- Intent/Spec/Plan: user message
- Files: scripts/lib/agent-memory-client.ts
- Prior tasks: none

## Constraints
- Keep public API unchanged.

## Acceptance
- bun test tests/memory.test.ts exits 0

## Out of scope
- Changing memory schema.
