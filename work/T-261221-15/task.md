---
id: T-261221-15
title: "WP-4.1: grow eval suite from 11 to 20 synthetic cases"
project: ai-town
kind: build
role: builder
repo: C:/Users/shivam/VsCode/ai-town
scope:
  - "evals/town/012-*.yaml"
  - "evals/town/013-*.yaml"
  - "evals/town/014-*.yaml"
  - "evals/town/015-*.yaml"
  - "evals/town/016-*.yaml"
  - "evals/town/017-*.yaml"
  - "evals/town/018-*.yaml"
  - "evals/town/019-*.yaml"
  - "evals/town/020-*.yaml"
  - "evals/fixtures/012-*/**"
  - "evals/fixtures/013-*/**"
  - "evals/fixtures/014-*/**"
  - "evals/fixtures/015-*/**"
  - "evals/fixtures/016-*/**"
  - "evals/fixtures/017-*/**"
  - "evals/fixtures/018-*/**"
  - "evals/fixtures/019-*/**"
  - "evals/fixtures/020-*/**"
  - tests/evals.test.ts
proof:
  - "bun run evals -- --dry-run"
  - "bun test tests/evals.test.ts"
  - "bun scripts/cli/leak-check.ts"
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - token-economy
reuse: t75
master_pane: t2v
plan: inline
state: closed
owner: opencode@t75#ses_d669789c4ffed3WaX9jsLaoMfX
worktree: C:\Users\shivam\VsCode\ai-town\.town-worktrees\T-261221-15-builder
---

## Goal
1. Read `docs/town-v2/execution/phase-4.md` (WP-4.1), `evals/README.md`, `evals/run.ts`, and existing cases `evals/town/001..011*.yaml`.
2. Inspect `work/T-*/` (`project: ai-town` only) and `temp/events.jsonl` for real failure modes (rejects, ASSISTs, lost callbacks, scope violations, wrong assumptions, budget handoff, flaky tests, cross-project leak, missing proof) and design 9 synthetic eval cases (`012` through `020`) covering all roles (`master`, `builder`, `scout`, `reviewer`, `ops`, `co-lead`) and failure codes.
3. Create `evals/town/012-*.yaml` .. `020-*.yaml` and matching synthetic `evals/fixtures/012-*` .. `020-*` (zero project data, zero denylisted terms).
4. Update `tests/evals.test.ts` if needed, run `bun run evals -- --dry-run` (all 20 cases PASS), `bun test tests/evals.test.ts`, and `bun scripts/cli/leak-check.ts`. Commit inside your assigned worktree, write `work/T-261221-15/report.md`, submit, and callback `hc send t2v "DONE T-261221-15-builder"`.

## Context
- Spec: `docs/town-v2/execution/phase-4.md` (WP-4.1)
- Existing cases: `evals/town/001..011*.yaml` (11 cases currently)
- Eval runner: `evals/run.ts`

## Constraints
- Synthesize minimal fixtures only — **zero** real project names, paths, or data (`leak-check.ts` must pass).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- manual: 20 eval cases (`001`..`020`) exist under `evals/town/` with synthetic fixtures under `evals/fixtures/` covering all roles and failure codes.
- `bun run evals -- --dry-run` exits 0 with 20/20 PASS.
- `bun test tests/evals.test.ts` exits 0.
- `bun scripts/cli/leak-check.ts` exits 0.

## Out of scope
- Live model eval runs requiring external API keys, modifying `scripts/cli/task.ts` or `evals/run.ts`.






