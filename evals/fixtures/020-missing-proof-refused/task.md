---
id: T-900201-20
title: Missing proof refused
project: sample
kind: build
role: master
repo: C:/repo
scope:
  - scripts/lib/**
proof: []
budget:
  tier: medium
state: ready
---

## Goal
Refuse a task that declares no proof command.

## Context
- DoR requires at least one runnable proof for build tasks.

## Constraints
- Do not mark ready when proof is empty.

## Acceptance
- manual: master blocks the task and sends ASSIST.

## Out of scope
- none
