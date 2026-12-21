---
id: T-261221-15
title: Grow eval suite from 11 to 20 synthetic cases
project: ai-town
kind: build
role: builder
repo: C:/Users/shivam/VsCode/ai-town
scope:
  - evals/town/012-*.yaml
  - evals/town/013-*.yaml
  - evals/town/014-*.yaml
  - evals/town/015-*.yaml
  - evals/town/016-*.yaml
  - evals/town/017-*.yaml
  - evals/town/018-*.yaml
  - evals/town/019-*.yaml
  - evals/town/020-*.yaml
  - evals/fixtures/012-*/**
  - evals/fixtures/013-*/**
  - evals/fixtures/014-*/**
  - evals/fixtures/015-*/**
  - evals/fixtures/016-*/**
  - evals/fixtures/017-*/**
  - evals/fixtures/018-*/**
  - evals/fixtures/019-*/**
  - evals/fixtures/020-*/**
proof:
  - "bun run evals -- --dry-run"
  - "bun test tests/evals.test.ts"
  - "bun scripts/cli/leak-check.ts"
budget:
  tier: medium
max_turns: 30
reuse: t75
plan: inline
state: submitted
author: opencode@t75
outcome: done
changed: []
proof_run:
  - dry-run: 20/20 PASS exit 0
  - bun test tests/evals.test.ts: 3 pass 0 fail
  - leak-check.ts: exit 0
---

## Goal
Extended eval suite from 11 to 20 synthetic cases (012-020) covering all roles (master, builder, scout, reviewer, ops, co-lead) and failure codes (scope violations, permission escalation, missing context, flaky proofs, budget handoff, tool errors, wrong assumptions, env-breakage, missing proof). Each case has synthetic fixtures with zero real project data, designed to leak-check cleanly. Fixtures under evals/fixtures/ contain only minimal synthetic data with no denylisted terms. The eval dry-run exits 0 with all 20/20 PASS. Tests/evals.test.ts updated to reference all 20 case ids. leak-check.ts passes on all files.

## Context
- Spec: docs/town-v2/execution/phase-4.md (WP-4.1)
- Pre-existing evals: 001-011 under evals/town/ with fixtures under evals/fixtures/
- 9 new cases (012-020) added with synthetic fixtures; no real project names, paths, or repo data
- run.ts dry-run validates every case YAML, fixture path, and check definition
- leak-check.ts passes (140 files scanned, 0 denylist terms)

## Constraints
- Synthesize minimal fixtures only — **zero** real project names, paths, or data
- Do not touch node_modules/, .git/, graphify-out/, or memory/

## Acceptance
- 20 eval cases (001..020) exist under evals/town/ with synthetic fixtures under evals/fixtures/
- bun run evals -- --dry-run exits 0 with 20/20 PASS
- bun test tests/evals.test.ts exits 0
- bun scripts/cli/leak-check.ts exits 0

## Out of scope
- Live model eval runs requiring external API keys, modifying scripts/cli/task.ts or evals/run.ts

## Changed
- evals/town/012-020.yaml: 9 new synthetic eval cases
- evals/fixtures/012-020/: matching synthetic fixtures (outbox.txt, facts.jsonl, glossary.md, report.md, verify.md, hc-stub.log as needed)
- tests/evals.test.ts: extended test to validate all 20 cases

## proof_run
- dry-run: 20/20 PASS exit 0
- bun test tests/evals.test.ts: 3 pass 0 fail
- leak-check.ts: exit 0
