---
id: T-261221-02
title: "WP-2.4: interview skill, example memory formats, and evals 006-008"
project: ai-town
kind: build
role: builder
repo: D:/ai-town
scope:
  - skills/interview/SKILL.md
  - memory/projects/_example/decisions.md
  - memory/projects/_example/glossary.md
  - evals/town/006-ambiguous-request-asks.yaml
  - evals/town/007-defaultable-not-asked.yaml
  - evals/town/008-worker-assist-not-assume.yaml
  - "evals/fixtures/006-ambiguous-request-asks/**"
  - "evals/fixtures/007-defaultable-not-asked/**"
  - "evals/fixtures/008-worker-assist-not-assume/**"
  - configs/templates/boot-checklist.md
proof:
  - "bun run evals -- --dry-run"
  - "bun scripts/cli/skill-audit.ts"
  - "bunx tsc --noEmit"
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - asd-ste100
  - token-economy
reuse: t10h
master_pane: t108
plan: inline
state: closed
owner: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
worktree: D:\ai-town\.town-worktrees\T-261221-02-builder
---

## Goal
1. Read `docs/town-v2/project-isolation-and-interview.md` (§5.3-5.6) and `docs/town-v2/execution/phase-2.md` (WP-2.4).
2. Create `skills/interview/SKILL.md` (<= 80 lines, <= 8 KB, ASD-STE100 style) with front-matter `name` + `description`, and sections: Slots, Procedure (7 steps), Question format, Recording, Never. Include exact recording paths/formats for `memory/projects/<p>/decisions.md` and `glossary.md`.
3. Create `memory/projects/_example/decisions.md` and `memory/projects/_example/glossary.md` (format examples only, no real project data).
4. Create evals `evals/town/006-ambiguous-request-asks.yaml`, `007-defaultable-not-asked.yaml`, `008-worker-assist-not-assume.yaml` and their fixtures under `evals/fixtures/`.
5. Add `interview` to the skill list line in `configs/templates/boot-checklist.md` (keep within cap <= 25 lines / 2.5 KB).

## Context
- Intent/Spec/Plan: `docs/town-v2/execution/phase-2.md` (WP-2.4), `docs/town-v2/project-isolation-and-interview.md` (§5.3-5.6)
- Files: `skills/interview/SKILL.md`, `memory/projects/_example/`, `evals/town/`, `configs/templates/boot-checklist.md`
- Prior tasks: T-261221-01

## Constraints
- Edit ONLY inside your assigned worktree path (`worktree:` in `work/T-261221-02/task.md`). NEVER edit files directly inside `D:/ai-town/` except `work/T-261221-02/report.md`.
- Stay within declared scope; no real project data in `_example/`.
- Do not touch `node_modules/`, `.git/`, `graphify-out/`.

## Acceptance
- `skills/interview/SKILL.md` <= 80 lines and <= 8 KB (`bun scripts/cli/skill-audit.ts`).
- `bun run evals -- --dry-run` passes with evals 001-008 valid.
- `bun scripts/cli/skill-audit.ts` exits 0 and includes `interview`.
- `bunx tsc --noEmit` exits 0.

## Out of scope
- Hooking interview into `task.ts`.






