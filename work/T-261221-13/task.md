---
id: T-261221-13
title: "WP-3.4: finish role cards, claim test, and sync-configs ROLE_CARD render"
project: ai-town
kind: build
role: builder
repo: C:/Users/shivam/VsCode/ai-town
scope:
  - town/roles/master.md
  - town/roles/builder.md
  - town/roles/scout.md
  - town/roles/reviewer.md
  - town/roles/ops.md
  - town/roles/co-lead.md
  - configs/herdr-core/templates/builder.md
  - configs/herdr-core/templates/scout.md
  - configs/herdr-core/templates/reviewer.md
  - configs/herdr-core/templates/ops.md
  - configs/herdr-core/templates/graph-refresh.md
  - scripts/cli/sync-configs.ts
  - tests/task-protocol.test.ts
  - tests/sync-configs.test.ts
proof:
  - "bun test ./tests/"
  - "bunx tsc --noEmit"
  - "bun run evals -- --dry-run"
worktree: C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69
budget: { tier: medium, max_turns: 30 }
parent: null
skills:
  - token-economy
reuse: t75
master_pane: t2v
plan: inline
state: verifying
owner: opencode@t75#ses_d669789c4ffed3WaX9jsLaoMfX
---

## Goal
1. Work inside existing Phase 3 worktree `C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69` (branch `worktree-agent-a9e70fce2cfc34c69`, which already has `WP-3.3`, `WP-3.7`, and `WP-3.4` wip `87790c4`). Read `docs/town-v2/execution/phase-3.md` (WP-3.4) and `docs/town-v2/roles-and-communication.md` (§4).
2. Create `town/roles/{master,builder,scout,reviewer,ops,co-lead}.md`, each <= 25 lines and <= 2.5 KB, with front-matter (`tools.allow`, `paths.write`) and sections `Identity`, `Optimize for`, `Inputs`, `Outputs`, `Never`, `Escalate`. Builder/scout `Identity` must use `{{PROJECT_STACK}}` / `{{PROJECT_DOMAIN}}` (matching `87790c4` in `task.ts claim`); master card must include interview at intake, delegate recon, decision log `work/<id>/decisions.md`, and gate message shape (`using-the-sdlc.md` §4).
3. Update `configs/herdr-core/templates/*.md` to front-matter + `{{ROLE_CARD}}` placeholder and update `scripts/cli/sync-configs.ts` (`buildHerdrTemplateTargets`) to render `{{ROLE_CARD}}` from `town/roles/<role>.md` (no duplicated text).
4. Add unit tests for `task.ts claim` role Identity / `{{PROJECT_STACK}}` / `{{PROJECT_DOMAIN}}` rendering in `tests/task-protocol.test.ts` and `{{ROLE_CARD}}` rendering in `tests/sync-configs.test.ts` (or equivalent). Commit on `worktree-agent-a9e70fce2cfc34c69` (do NOT run `bun run sync` against real home configs), write `work/T-261221-13/report.md`, and callback `hc send t2v "DONE T-261221-13-builder"`.

## Context
- Worktree to edit: `C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69` (`worktree-agent-a9e70fce2cfc34c69`)
- Prior work on branch: `f1cb8ca` (WP-3.3), `226b293` (WP-3.7), `87790c4` (WP-3.4 wip)
- Spec: `docs/town-v2/execution/phase-3.md` (WP-3.4), `docs/town-v2/roles-and-communication.md` (§4)

## Constraints
- Edit ONLY inside `C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69` (except writing `work/T-261221-13/report.md` in main repo).
- Do NOT run `bun run sync` (user home configs stay untouched).
- Each role card must be <= 25 lines and <= 2.5 KB (`doctor.ts --strict` instruction caps).
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- manual: `town/roles/{master,builder,scout,reviewer,ops,co-lead}.md` exist, each <= 25 lines and <= 2.5 KB with required sections, and `configs/herdr-core/templates/*.md` use `{{ROLE_CARD}}` rendered by `sync-configs.ts`.
- `bun test ./tests/` exits 0 (including new claim Identity + `{{ROLE_CARD}}` render tests).
- `bunx tsc --noEmit` exits 0.
- `bun run evals -- --dry-run` exits 0.

## Out of scope
- `WP-3.6` (`town/agents.base.json` / `town/agents.json`), `bun run sync` to real home configs, merging to `v2`.







