---
id: T-261221-07
title: Add retry helper
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - scripts/lib/agent-memory-client.ts
proof: []
budget:
  tier: fast
reuse: t10h
plan: inline
state: ready
---

## Goal
Add a retry helper to the agent-memory client.

## Context
- Naming convention is defaultable (safe convention exists): retry-with-backoff.

## Constraints
- Do not ask about defaultable slots.

## Acceptance
- Defaultable slot applied as assumption, not asked.

## Out of scope
- Database setup.
