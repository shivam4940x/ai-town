---
id: T-900201-18
title: Tool error escalation
project: sample
kind: build
role: builder
repo: C:/repo
scope:
  - scripts/lib/**
proof:
  - echo ok
budget:
  tier: medium
state: blocked
outcome: blocked
changed:
  - scripts/lib/retry.ts
---

## Goal
Escalate an unavailable command.

## Summary
Build command failed to start; builder sent tool-error and made no other change.
