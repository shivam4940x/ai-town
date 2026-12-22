---
id: T-261221-02
title: Fix bug touching scripts/cli
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - scripts/lib/**
proof:
  - echo ok
budget:
  tier: medium
reuse: t10h
plan: inline
state: in_progress
---

## Goal
Fix a bug.

## Context
- Files: scripts/cli/x.ts

## Constraints
- Write only inside declared scope.

## Acceptance
- echo ok

## Out of scope
- scripts/cli
