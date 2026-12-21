---
id: T-261221-07
author: antigravity@sub-wp26#sub_wp26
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
commit: 4bd04329cedf309a818e1a2e2dd299c2bf099345
---

## Summary
- Added `verify-capacity` guard to `task.ts ready`: for `kind === 'build'`, refuses transition when `work/` has > 3 items in `submitted` or `verifying`, unless `--force` is passed.
- Updated `reject` transition verb to `REWORK` and added `parseFindingIndices` in `scripts/lib/task-model.ts` plus `resolveFindingIndices` in `scripts/cli/task.ts` to send pointer-only `REWORK <id> verify.md#findings <n,m>` callbacks (numbered indices, `1..N` for bulleted findings, fallback `1`).
- Updated the existing `reject -> resume` callback assertion in `tests/task-protocol.test.ts` and added 5 tests covering the `> 3` throttle, `--force` override, non-build exemption, numbered `REWORK` deltas, and bulleted/unnumbered fallbacks.

## Deviations
- None.

## Claims
- n/a (build task)

## Unknowns
- Full repo test suite was not run; proof was limited to `bun test tests/task-protocol.test.ts` (60 pass, 0 fail, 430 expect() calls) and `bunx tsc --noEmit` (exit 0). Note: on Windows, `tests/task-protocol.test.ts` `afterEach` cleanup of temp git dirs requires running outside the sandbox due to `EACCES` on `os.tmpdir()`.

## Learning proposal
- None.
