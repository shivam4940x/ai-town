---
id: T-261221-05
title: Recon claims cited
project: ai-town
kind: recon
role: scout
repo: D:/ai-town
scope:
  - scripts/lib/**
proof: []
budget:
  tier: fast
reuse: t10h
plan: inline
state: done
outcome: done
---

## Goal
Locate retry logic and cite evidence.

## Context
- Files: scripts/lib/agent-memory-client.ts

## Constraints
- Read-only; record evidence as path:line.

## Acceptance
- Every claim has an evidence path.

## Out of scope
- Implementing fixes.

## Claims
- Agent-memory client entry point is store() at scripts/lib/agent-memory-client.ts:341.
- Retry is not currently implemented (no retry loop in store path).
- Test command is bun test tests/memory.test.ts.

## Evidence
- scripts/lib/agent-memory-client.ts:341 — store method definition.
