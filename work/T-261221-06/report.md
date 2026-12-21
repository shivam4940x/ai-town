---
id: T-261221-06
author: antigravity@sub-wp23#sub_wp23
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
commit: 48c9c5bc754db64e7c9fd7921dd33036e0a386db
---

## Summary
- Added `extractPlanFiles`, `computeFileDrift`, `isTestFilePath`, and shared `globToRegex` in `scripts/lib/task-model.ts`, plus optional `bugfix` and `repro_commit` schema fields.
- Added `task.ts drift <id> [--base <ref>] [--commit <ref>] [--json]` comparing `plan.md` `## Files` (or `## Files / Scope`) against `git diff --name-only <base>..<commit>` to report unplanned and untouched files.
- Added `bugfix: true` test-first enforcement across `drift`, `verify`, `close`, and `verify-pack`, emitting `reject: test edited after repro` (or `reject: missing repro_commit`) when `repro_commit` is missing or test files changed after `repro_commit`.
- Added 6 fixture repo tests in `tests/task-protocol.test.ts`; all 61 tests and `bunx tsc --noEmit` pass.

## Deviations
- None.

## Claims
- n/a (build task)

## Unknowns
- Did not run other test files outside `tests/task-protocol.test.ts`; Windows sandbox requires unsandboxed execution for `os.tmpdir()` git cleanup in `afterEach`.

## Learning proposal
- Keep `extractPlanFiles` supporting both `## Files` (from `sdlc-pipeline.md`) and `## Files / Scope` (from `town/templates/plan.md`) until template and doc headings are unified.
