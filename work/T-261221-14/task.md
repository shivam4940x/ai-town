---
id: T-261221-14
title: "WP-3.6: capability registry town/agents.base.json and generated agents.json"
project: ai-town
kind: build
role: builder
repo: C:/Users/shivam/VsCode/ai-town
scope:
  - town/agents.base.json
  - town/agents.json
  - scripts/cli/sync-configs.ts
  - tests/sync-configs.test.ts
proof:
  - "bun test tests/sync-configs.test.ts"
  - "bunx tsc --noEmit"
  - "bun run evals -- --dry-run"
worktree_prev: C:\Users\shivam\VsCode\ai-town\.town-worktrees\T-261221-14-builder
worktree: C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69
budget: { tier: fast, max_turns: 25 }
parent: null
skills:
  - token-economy
reuse: t75
master_pane: t2v
plan: inline
state: submitted
owner: opencode@t75#ses_d669789c4ffed3WaX9jsLaoMfX
---

## Goal
1. Work inside existing Phase 3 worktree `C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69` (branch `worktree-agent-a9e70fce2cfc34c69`, after `117a544`). Read `docs/town-v2/execution/phase-3.md` (WP-3.6), `town/STATUS.md` (WP-3.6 shape), and `scripts/cli/sync-configs.ts`.
2. Create committed `town/agents.base.json` with static `tier`, `strengths`, `tools`, `hooks` (`native|diff-gate`) per supported harness (`claude`, `opencode`, `kilo`, `pi`, `hermes`, `kiro`, `agy`, `codex`, `cline`).
3. Update `scripts/cli/sync-configs.ts` so `sync-configs` generates `town/agents.json` (and `--check` validates it) combining `.personal/local.config.json` `roles` + `town/agents.base.json` into shape `{"generated": "<iso>", "agents": {"<harness>": {"roles": [...], "tier": "fast|medium|high", "strengths": [...], "tools": [...], "hooks": "native|diff-gate", "pass_rate": {"<kind>": null}}}}`, preserving any existing `pass_rate` values if `town/agents.json` already exists. Also generate initial `town/agents.json` in the worktree.
4. Add schema + generation tests in `tests/sync-configs.test.ts`. Commit on `worktree-agent-a9e70fce2cfc34c69` (do NOT run `bun run sync` against real home configs), write `work/T-261221-14/report.md`, submit, and callback `hc send t2v "DONE T-261221-14-builder"`.

## Context
- Worktree to edit: `C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69` (`worktree-agent-a9e70fce2cfc34c69`)
- Required JSON shape (agreed with Phase 4 `town-metrics.ts` / `task.ts suggest`): `{"generated": "<iso>", "agents": {"<harness>": {"roles": [...], "tier": "fast|medium|high", "strengths": [...], "tools": [...], "hooks": "native|diff-gate", "pass_rate": {"<kind>": number|null}}}}`

## Constraints
- Edit ONLY inside `C:/Users/shivam/VsCode/ai-town/.claude/worktrees/agent-a9e70fce2cfc34c69` (except writing `work/T-261221-14/report.md` in main repo).
- Do NOT run `bun run sync` against real home configs.
- Do not touch `node_modules/`, `.git/`, `graphify-out/`, or `memory/`.

## Acceptance
- manual: `town/agents.base.json` and `town/agents.json` exist with the agreed schema, and `sync-configs.ts` generates and checks `town/agents.json`.
- `bun test tests/sync-configs.test.ts` exits 0.
- `bunx tsc --noEmit` exits 0.
- `bun run evals -- --dry-run` exits 0.

## Out of scope
- Populating `pass_rate` from metrics (`WP-4.2`, already on `v2-wp4-metrics`), merging to `v2`.




