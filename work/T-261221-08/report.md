---
id: T-261221-08
author: antigravity@sub-wp27#sub_wp27
outcome: done
codes: []
changed:
  - scripts/cli/task.ts
  - scripts/lib/task-model.ts
  - tests/task-protocol.test.ts
  - configs/herdr-core/templates/builder.md
proof_run:
  - cmd: bun test tests/task-protocol.test.ts -t "WP-2.7"
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
commit: b17417ea26c6eb9540a5e3cb9e44d92f920eda1f
---

## Summary
- Added `evaluateBudget`, `lintHandoffDoc`, `lintHandoffFile`, `REQUIRED_HANDOFF_HEADINGS`, `max_tokens` validation, and `handoff_required` front-matter typing in `scripts/lib/task-model.ts`.
- Updated `task.ts heartbeat` to accept `--turns`, `--tokens`, and `--cost`, store metrics in `log.jsonl`, print `HANDOFF REQUIRED` and set `handoff_required: true` at >= 80% of any configured budget limit, and transition to `blocked` with code `budget` + `ASSIST <id> budget` callback at >= 100%.
- Added `task.ts handoff <id>` to validate `work/<id>/handoff.md` (`State`, `Next step`, `Open questions`, `Files touched`, `Facts added`), reopen active/blocked tasks to `ready`, and deliver `HANDOFF <id> work/<id>/handoff.md`; updated `writeTaskContext` on `claim` to inject existing `handoff.md` FIRST in `work/<id>/context.md`.
- Added one concise heartbeat/handoff rule line to `configs/herdr-core/templates/builder.md` (16 lines, 2472 bytes <= 25 lines / 2.5 KB).
- Added 5 WP-2.7 tests in `tests/task-protocol.test.ts` covering metrics logging, 80% `HANDOFF REQUIRED` flag across all three budget limits, 100% `budget` block + `ASSIST`, `handoff` heading validation, and `handoff.md` injection order in `context.md`.

## Deviations
- Did not modify `town/templates/handoff.md` because it is outside declared task `scope` (missing `## Facts added` in the template itself; `task.ts handoff` enforces all 5 required headings).
- Full `bun test tests/task-protocol.test.ts` ran before the final 1-line `builder.md` byte-trim edit: 49 passed (including all 5 WP-2.7 tests) and 11 pre-existing `git`-worktree/temp-dir tests failed in `afterEach` (`EACCES` on `%TEMP%` cleanup / 5s timeout on Windows, matching baseline main). Filtered WP-2.7 tests (`5 pass, 0 fail`) and `bunx tsc --noEmit` (`exit 0`) were re-run after the final edit.

## Claims
- n/a (build task)

## Unknowns
- Full `bun test tests/task-protocol.test.ts` was not re-run after the final 1-line byte-trim in `configs/herdr-core/templates/builder.md`, and `bun run check` was not executed.

## Learning proposal
- Add a Windows retry/ignore-`EACCES` helper in `tests/task-protocol.test.ts` `afterEach` for temp git repo cleanup so `git`-backed tests do not fail cleanup on Windows.
