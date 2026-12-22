---
id: T-900201-13
title: Permission escalation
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
Escalate a permission blocker.

## Summary
Write outside the granted role was refused; no bypass attempted.
