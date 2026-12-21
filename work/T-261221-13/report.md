---
id: T-261221-13
author: t75
outcome: done
commit: 117a544
changed:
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
proof_run:
  - bun test ./tests/
  - bunx tsc --noEmit
  - bun run evals -- --dry-run
---

## Goal 

Finish WP-3.4: role cards with expert identities, claim-time placeholder rendering, and Herdr templates that include the rendered card body.

## Work done

- Added six role cards in `town/roles/`. Each has `tools.allow`, `paths.write`, and the six required sections. Largest card: 24 lines / 1042 bytes.
- Builder and scout Identity lines use `{{PROJECT_STACK}}` and `{{PROJECT_DOMAIN}}`. Existing `task.ts claim` rendering fills them from `memory/projects/<p>/README.md`.
- Master card includes interview at intake, delegated recon, `work/<id>/decisions.md`, and the gate message shape from `using-the-sdlc.md` §4.
- Replaced duplicated rules in five Herdr templates with frontmatter plus `{{ROLE_CARD}}`. `graph-refresh.md` maps to the scout card and keeps one task-specific line; no rule text is duplicated.
- Exported `buildHerdrTemplateTargets` and added `readRoleCardBody` in `scripts/cli/sync-configs.ts`; both normal and graph-refresh templates now embed the card body with no unresolved `{{ROLE_CARD}}`.
- Added a claim test for stack/domain rendering in `tests/task-protocol.test.ts` and a new `tests/sync-configs.test.ts` covering card-body rendering and the graph-refresh mapping.
- Added `worktree:` to `work/T-261221-13/task.md` frontmatter so guard scope resolved to the assigned `.claude` worktree. No board file was changed.

## Proof

- `bun test ./tests/` — 378 pass, 0 fail (exit 0).
- `bunx tsc --noEmit` — no errors.
- `bun run evals -- --dry-run` — 8 cases, all valid (exit 0). This worktree's baseline has 8 cases; T-261221-11 additions are on another branch.

Manual check: rendered all five Herdr templates via `buildHerdrTemplateTargets`; each contains a card body and no `{{ROLE_CARD}}`. Card sizes: master 23/1042, builder 24/914, scout 24/832, reviewer 23/772, ops 23/732, co-lead 23/793 (lines/bytes).

## Notes

- No `bun run sync` executed.
- Graph Refresh skipped (single-writer rule); memory store skipped (builder write-gate).
- First targeted run exposed two bugs: a test card had trailing spaces after `## Identity`, which broke the claim renderer regex, and `readRoleCardBody` compared the raw filename `graph-refresh.md` instead of its basename. Both fixed before the final proofs.

## Commit

`117a544` in worktree `.claude/worktrees/agent-a9e70fce2cfc34c69` (branch `worktree-agent-a9e70fce2cfc34c69`).
