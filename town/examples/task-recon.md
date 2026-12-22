---
id: T-261220-02
title: Locate agent-memory retry logic and test command
project: ai-town
kind: recon
role: scout
repo: <AI_TOWN_ROOT>
scope:
  - scripts/lib/**
  - tests/**
proof: []
budget:
  tier: fast
  max_turns: 15
parent: T-261220-01
skills:
  - graphify
reuse: spawn: no idle scout pane
plan: inline
state: ready
---

## Goal
Find the agent-memory client entry points, current error handling, and the smallest proof command for memory tests.

## Context
- Intent/Spec/Plan: work/T-261220-01/task.md
- Files: scripts/lib/agent-memory-client.ts, tests/memory.test.ts
- Prior tasks: none

## Constraints
- Read-only; do not write source files.
- Record evidence as path:line or command+exit.

## Acceptance
- Facts include client location, retry/error behavior, and test command with evidence.
- Unknowns list anything not checked.

## Out of scope
- Implementing fixes.
- Editing tests or production code.
