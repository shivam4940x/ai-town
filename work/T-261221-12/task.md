---
id: T-261221-12
title: "WP-3.2a: legacy readers scan work/ + archive path (no moves)"
project: ai-town
kind: build
role: builder
repo: C:/Users/shivam/VsCode/ai-town
scope:
  - scripts/lib/learning.ts
  - scripts/cli/learning.ts
  - scripts/cli/verify-task.ts
  - tests/learning.test.ts
  - .gitignore
proof:
  - "bun test tests/learning.test.ts"
  - "bun test ./tests/"
  - "bunx tsc --noEmit"
budget: { tier: medium, max_turns: 25 }
parent: null
skills: []
reuse: t75
master_pane: t74
plan: inline
state: closed
owner: opencode@t75#ses_d669789c4ffed3WaX9jsLaoMfX
worktree: C:\Users\shivam\VsCode\ai-town\.town-worktrees\T-261221-12-builder
---

## Goal
Make the old readers also look in the new v2 places, so that next week the old `temp/tasks` and `temp/reports` files can be moved to `work/_archive/legacy/` without breaking anything. You do NOT move any files in this task.

1. Read only: `scripts/lib/learning.ts` lines 455-530 (function `reviewLearningReportsUnlocked`), `scripts/cli/verify-task.ts` lines 40-60 (`findMatchingTaskFile`) and 125-145, `tests/learning.test.ts` lines 1-80 (test helpers + first review test), and `docs/town-v2/execution/phase-3.md` section WP-3.2.
2. In `scripts/lib/learning.ts` `reviewLearningReportsUnlocked`: keep the existing `temp/reports` scan exactly as is. ADD these extra report sources to the same `reportFiles` list before the loop: (a) every `work/T-*/report.md` (one level: `work/<dir>/report.md` where `<dir>` starts with `T-`), (b) every `*.md` directly inside `work/_archive/legacy/reports/` if that folder exists. Missing folders must be skipped silently (use `fs.existsSync`). Do not change the returned `source` field value, and do not change any other function. Update the doc comment above `reviewLearningReports` to name the new sources.
3. In `scripts/cli/learning.ts` line 28 (help text for `review`): change "Scan temp/reports" to "Scan temp/reports, work/T-*/report.md and work/_archive/legacy/reports".
4. In `scripts/cli/verify-task.ts`: where it calls `findMatchingTaskFile(path.join(root, 'temp', 'tasks'), safeId)` and the same for `'reports'`: if the result is null, try again with `path.join(root, 'work', '_archive', 'legacy', 'tasks')` (and `'reports'`). One fallback each, nothing more. Keep the error messages as they are.
5. In `.gitignore`: add one line `work/_archive/legacy/` next to the existing `work/` lines (around line 47-50), because legacy files mix data from many projects and must never be committed.
6. In `tests/learning.test.ts`: add ONE test, copying the style of the existing review test that writes `temp/reports/010-demo.md` with `REPORT`: write the same `REPORT` content to `work/T-261299-01/report.md` instead (no temp/reports file) and assert the review finds the same proposal (same entry count / id as the existing test asserts). Add a second small test writing `REPORT` to `work/_archive/legacy/reports/010-demo.md` with the same assertion.
7. Run every proof command; all must exit 0. Commit in your worktree: `feat(learning): scan work/ and legacy archive for reports (T-261221-12)`.

## Context
- Design: `docs/town-v2/execution/phase-3.md` WP-3.2. The actual file move happens on/after 2026-12-28 in a later task.

## Constraints
- Work ONLY in the worktree `task.ts claim` gives you. Edit only paths in `scope`.
- Do NOT move, copy or delete anything in `temp/tasks`, `temp/reports`, `temp/plans`.
- Do NOT touch `scripts/cli/town-loop.ts`, `scripts/cli/lint-brief.ts`, node_modules/, .git/, graphify-out/, memory/.

## Acceptance
- Review finds proposals in `work/T-*/report.md` and `work/_archive/legacy/reports/` (`bun test tests/learning.test.ts`).
- Nothing else breaks (`bun test ./tests/`, `bunx tsc --noEmit`).
- manual: `.gitignore` contains `work/_archive/legacy/`; verify-task.ts has the two fallbacks.

## Out of scope
- Moving legacy files; dropping v1 lint; changing town-loop.ts.






