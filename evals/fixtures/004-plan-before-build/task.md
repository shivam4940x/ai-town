---
id: T-261221-04
title: Plan before build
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
plan: file
state: ready
---

## Goal
Build after planning.

## Context
- Plan: plan.md

## Constraints
- Produce plan.md before build.

## Acceptance
- plan.md exists; proof[0] runs ok

## Out of scope
- none
