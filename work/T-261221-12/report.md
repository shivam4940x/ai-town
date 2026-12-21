---
id: T-261221-12
author: t75
outcome: done
commit: cbe822f
changed:
  - scripts/lib/learning.ts
  - scripts/cli/learning.ts
  - scripts/cli/verify-task.ts
  - tests/learning.test.ts
  - .gitignore
proof_run:
  - bun test tests/learning.test.ts
  - bun test ./tests/
  - bunx tsc --noEmit
---

## Goal

Make legacy readers scan `work/` task reports and the archived legacy reports without moving any existing files.

## Work done

- `scripts/lib/learning.ts`: `reviewLearningReportsUnlocked` now builds its file list from `temp/reports/`, one-level `work/T-*/report.md` directories, and `work/_archive/legacy/reports/*.md`; missing directories are skipped. Returned `source` stays `temp/reports`; no other function changed. Doc comment updated.
- `scripts/cli/learning.ts`: help text now names `temp/reports`, `work/T-*/report.md` and `work/_archive/legacy/reports`.
- `scripts/cli/verify-task.ts`: brief and report lookup fall back to `work/_archive/legacy/tasks` and `work/_archive/legacy/reports` once each; error messages unchanged.
- `tests/learning.test.ts`: added two tests that read an identical proposal from `work/T-261299-01/report.md` and `work/_archive/legacy/reports/010-demo.md`, asserting one entry, no skips, `learn-` id, project `demo`, tier 2, confidence `high`.
- `.gitignore`: added `work/_archive/legacy/`; removed an accidental duplicate of the existing `work/` lines.

## Proof

- `bun test tests/learning.test.ts` — 18 pass, 0 fail (exit 0).
- `bun test ./tests/` — 373 pass, 0 fail (exit 0).
- `bunx tsc --noEmit` — no errors.

## Notes

- No files in `temp/tasks`, `temp/reports` or `temp/plans` were moved, copied or deleted.  Archive detection is read-only only.
- First proof run failed: the doc comment used `work/T-*/report.md`, whose `*/` closed the comment early. Changed to `work/T-<id>/report.md`; all three proofs then passed.
- Graph Refresh skipped (single-writer rule); memory store skipped (builder write-gate).

## Commit

`cbe822f` in worktree `.town-worktrees/T-261221-12-builder` (branch `town/T-261221-12-builder`).
