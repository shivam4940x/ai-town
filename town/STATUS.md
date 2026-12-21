# AI Town v2 — Work Summary

Branch: `v2` (`bce0c5f` + `T-261221-13..15` audit trails)
Updated: 2026-12-21
Plan: completed (docs moved: `docs/using-the-sdlc.md`, `docs/hook-matrix.md`). Task board: `bun scripts/cli/task.ts board`.

## Completed & Merged on `v2`

- **Phase 0 (`WP-0.1..0.7`)** — path hygiene, `doctor.ts --strict` + `boot-tokens`, heredoc guard fix, leak gates, `temp/` split, `town/` skeleton.
- **Phase 1 (`WP-1.1..1.10`)** — `task.ts` lifecycle, schemas, templates, DoR, fact ledger, generic-lesson flow, mini-evals, pilot PASS (`5/5`).
- **Phase 2 (`WP-2.1..2.7`, `T-261221-01..08`)** — `glossary.md`, intent/spec/plan + `accept`, build plan gate, `drift` + bugfix check, `interview` skill, clean-rerun verifier, throttle + `REWORK`, heartbeat budgets + `handoff.md`.
- **Phase 3 (`WP-3.1`, `WP-3.2a`, `WP-3.3`, `WP-3.4`, `WP-3.5`, `WP-3.6`, `WP-3.7`)**:
  - `WP-3.1` (`T-261221-09`, closed): herdr templates & dispatch skills cutover to v2 `task.ts`.
  - `WP-3.2a` (`T-261221-12`, closed): legacy readers scan `work/` + `work/_archive/legacy/`.
  - `WP-3.3` (`f1cb8ca`): `town/BOOT.md`, `town/RULES.md`, `AGENTS.md` shrunk to 28 lines, `readTownBootLines` static-first, doctor `ruleDuplicates`.
  - `WP-3.4` (`T-261221-13`, `117a544`): 6 role cards in `town/roles/`, `task.ts claim` stack/domain rendering, `sync-configs` `{{ROLE_CARD}}` render.
  - `WP-3.5` (`T-261221-10`, closed): active-task scope/cross-project/memory/refresh hooks + `docs/hook-matrix.md`.
  - `WP-3.6` (`T-261221-14`, `e3d8a83`): `town/agents.base.json` + generated `town/agents.json`.
  - `WP-3.7` (`226b293`): `town/MISTAKES.md` (16 items), Guardrail 15 caps, doctor `instructionCaps`.
- **Phase 4 (`WP-4.1..4.5`)**:
  - `WP-4.1` (`T-261221-11` + `T-261221-15`, closed, `bce0c5f`): 20 synthetic eval cases (`001..020`, `20/20` dry-run PASS) + `.github/workflows/town-evals.yml`.
  - `WP-4.2` (`7b70614`): `scripts/cli/town-metrics.ts` (`--table|--json|--write-weekly|--update-agents`).
  - `WP-4.3` (`c3a1fe8`): `task.ts suggest` + `suggestHarness` in `model-router.ts`.
  - `WP-4.4` (`5efc2e1`): `town-metrics.ts --html` self-contained dashboard.
  - `WP-4.5` (`132e1d8`): `scripts/adapters/usage.ts` + `heartbeat --auto-usage`.

## Deferred / Optional Cleanup

- **WP-3.2 move** — on/after **2026-12-28** (7 days after `WP-3.1`, no v1 writes): move `temp/{tasks,reports,plans}` → `work/_archive/legacy/`, then drop v1 lint path.
- **Cleanup** — skills over 8 KB cap (`town-dispatch`, `token-economy`, `asd-ste100`), boot-token gap to 2.5k, and removing merged `.claude/worktrees/` / `.town-worktrees/` folders when ready.
