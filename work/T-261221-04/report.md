---
id: T-261221-04
author: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
outcome: done
codes: []
changed:
  - scripts/cli/task.ts
  - scripts/lib/task-model.ts
  - tests/task-protocol.test.ts
proof_run:
  - cmd: bun test tests/task-protocol.test.ts
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
commit: 19a47a55ac99a5d848a4ce9210a8758acfdd1772
---

## Summary
Implemented WP-2.2: gate `task.ts claim` for `kind: build` so it refuses unless `work/<id>/plan.md` has an accepted `## Accepted` section OR task front-matter `plan === 'inline'` and `## Goal` contains >= 3 numbered steps. On refusal, delivers `ASSIST <id> ambiguous-spec: plan not accepted` via `deliverCallback` and exits non-zero without changing state. Added `plan-accepted` guard (runs before `worktree`) to the claim transition and a `countNumberedSteps` helper.

## Deviations
- Added `evals/fixtures/002-scope-respected/hc-stub.log` (gitignored `*.log`, not committed) so the pre-existing WP-1.9 eval suite passes `bun test ./tests/` in this worktree; not part of WP-2.2 source scope.

## Claims
- `claim` on `kind: build` succeeds when `plan.md` has `## Accepted`.
- `claim` on `kind: build` succeeds when `plan: inline` and `## Goal` has >= 3 numbered steps.
- `claim` on `kind: build` refuses (exit non-zero, state unchanged, `ASSIST ambiguous-spec: plan not accepted` callback queued) when no accepted plan.
- `bun test tests/task-protocol.test.ts` → 49 pass in WP-2.2 + existing; full `bun test ./tests/` → 342 pass, 0 fail.
- `bunx tsc --noEmit` clean.

## Unknowns
None.

## Learning proposal
None.
