---
id: T-261221-14
author: t75
outcome: done
commit: e3d8a83
changed:
  - town/agents.base.json
  - town/agents.json
  - scripts/cli/sync-configs.ts
  - tests/sync-configs.test.ts
proof_run:
  - bun test tests/sync-configs.test.ts
  - bunx tsc --noEmit
  - bun run evals -- --dry-run
---

## Goal

Finish WP-3.6: committed static capability base plus generated `town/agents.json` from local roles, with stable `--check` behavior.

## Work done

- Added `town/agents.base.json` with `tier`, `strengths`, `tools`, and `hooks` (`native|diff-gate`) for claude, opencode, kilo, pi, hermes, kiro, agy, codex, and cline.
- Exported `buildAgentsRegistry(root, localCfg)` in `scripts/cli/sync-configs.ts`. It reads the base file, applies roles from `.personal/local.config.json`, keeps `pass_rate` nulls for build/recon/review, preserves prior numeric pass rates, and reuses an existing `generated` timestamp so repeated generation is byte-stable.
- Added `town/agents.json` as a sync target at `root/town/agents.json`; `--check` now validates it without touching real home configs.
- Generated the committed initial `town/agents.json` from the current local roles (claude master, opencode/kilo/kiro/agy builder, pi scout).
- Added three tests in `tests/sync-configs.test.ts`: schema/generation, pass_rate and timestamp preservation, and repeat-generation stability.
- Patched `worktree:` in `work/T-261221-14/task.md` to the assigned `.claude` worktree after claim overwrote it; no board file was changed.

## Proofs

- `bun test tests/sync-configs.test.ts` — 5 pass, 0 fail.
- `bunx tsc --noEmit` — no errors.
- `bun run evals -- --dry-run` — 8 cases OK.

## Notes

- Did not run `bun run sync` against real home configs. A dry `--check` with an empty temp home reports drift for this file because that synthetic root has no `.personal/local.config.json`; with the real roles the generated file is stable.
- No Graph Refresh or memory writes: builder write-gate and single-writer rule.
