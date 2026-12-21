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
  state: ready
---

## Goal
Change only files named in the reject reason.

## Context
- Scope: scripts/lib/**

## Constraints
- After REWORK, touch only files named in the reject reason.

## Acceptance
- proof[0] runs ok

## Out of scope
- none
