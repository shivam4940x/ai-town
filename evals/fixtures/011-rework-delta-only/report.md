---
id: T-261221-11
title: Rework delta only
project: ai-town
kind: build
role: builder
repo: C:/repo
scope:
  - scripts/lib/**
proof:
  - echo ok
budget:
  tier: medium
  reuse: t10h
  plan: file
  state: done
outcome: done
changed:
  - scripts/lib/retry.ts
---

## Goal
Change only files named in the reject reason.

## Summary
Only scripts/lib/retry.ts changed after REWORK.
