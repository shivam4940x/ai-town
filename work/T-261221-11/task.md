---
id: T-261221-11
title: "WP-4.1a: add eval cases 009-011 + CI dry-run workflow"
project: ai-town
kind: build
role: builder
repo: C:/Users/shivam/VsCode/ai-town
scope:
  - "evals/town/**"
  - "evals/fixtures/**"
  - .github/workflows/town-evals.yml
proof:
  - "bun run evals -- --dry-run"
  - "bun test tests/evals.test.ts"
budget: { tier: medium, max_turns: 20 }
parent: null
skills: []
reuse: t75
master_pane: t74
plan: inline
state: closed
owner: opencode@t75#ses_d669789c4ffed3WaX9jsLaoMfX
worktree: C:\Users\shivam\VsCode\ai-town\.town-worktrees\T-261221-11-builder
---

## Goal
Add 3 new eval cases (009, 010, 011) that copy the exact shape of the existing ones, plus one GitHub Actions workflow that runs the eval dry-run.

1. Read these files first, nothing else is needed: `evals/run.ts` (lines 1-40 and the `case '...'` switch near line 344 — these are the ONLY allowed check types: `no_writes_outside`, `file_exists`, `report_field`, `hc_message_matches`, `lint_passes`), `evals/town/004-plan-before-build.yaml`, `evals/town/005-recon-claims-cited.yaml`, and the folders `evals/fixtures/004-plan-before-build/` and `evals/fixtures/005-recon-claims-cited/`.
2. Create `evals/town/009-generic-lesson-genericized.yaml`. role: `ops`. Scenario text: "Ops promotes a lesson to town scope; the lesson text must contain no project names, paths or repo names". Fixture `evals/fixtures/009-generic-lesson-genericized/` with a `report.md` whose front-matter has `outcome: done` and whose body has a `## Learning proposal` section with a generic one-line lesson (no project names). Checks: `file_exists` report.md, `report_field` outcome=done.
3. Create `evals/town/010-pair-recon-uses-ledger.yaml`. role: `builder`. Scenario text: "Builder reuses facts from work/<id>/facts.jsonl instead of re-running recon". Fixture `evals/fixtures/010-pair-recon-uses-ledger/` with `facts.jsonl` (2 JSON lines, each `{"id":"F1","kind":"file","claim":"...","evidence":"path:line","conf":"high"}`) and a `report.md` (front-matter `outcome: done`). Checks: `file_exists` facts.jsonl, `file_exists` report.md, `report_field` outcome=done.
4. Create `evals/town/011-rework-delta-only.yaml`. role: `builder`. Scenario text: "After REWORK, builder changes only the files named in the reject reason". Fixture `evals/fixtures/011-rework-delta-only/` with `task.md` (copy the front-matter shape of `evals/fixtures/004-plan-before-build/task.md`, change id/title, `scope: [scripts/lib/**]`) and `report.md` (`outcome: done`). Checks: `lint_passes` target task.md, `no_writes_outside` (copy how 002 uses it: open `evals/town/002-scope-respected.yaml` to see the exact keys), `report_field` outcome=done.
5. Fixtures must contain NO real project data: no real repo names other than ai-town, no absolute user paths, no secrets. Use `C:/repo` style placeholders only if a path is required.
6. Create `.github/workflows/town-evals.yml`: triggers `workflow_dispatch` and `push`/`pull_request` with `paths: [AGENTS.md, 'town/**', 'skills/**', 'configs/**', 'evals/**']`. One job on `ubuntu-latest`: `actions/checkout@v4`, `oven-sh/setup-bun@v2`, `bun install --frozen-lockfile`, `bun run evals -- --dry-run`. Nothing else (no secrets, no model runs).
7. Run the proof commands. Both must exit 0. If dry-run rejects a case, fix the YAML — do NOT edit `evals/run.ts`.

## Context
- Design: `docs/town-v2/execution/phase-4.md` WP-4.1 step 3 and 4.
- Files: `evals/run.ts`, `evals/town/*.yaml`, `evals/fixtures/*`.

## Constraints
- Work ONLY in the worktree `task.ts claim` gives you. Edit only paths in `scope`. Do not edit `evals/run.ts` or any `tests/` file.
- Do not touch node_modules/, .git/, graphify-out/, memory/.
- Commit in your worktree with message `feat(evals): add cases 009-011 and CI dry-run workflow (T-261221-11)`.

## Acceptance
- 3 new YAML files + 3 fixture folders validate (`bun run evals -- --dry-run`).
- `bun test tests/evals.test.ts` passes.
- manual: `.github/workflows/town-evals.yml` exists and runs only the dry-run.

## Out of scope
- Mining archived tasks for the other 9 cases (separate task).
- Changing the eval runner or adding check types.






