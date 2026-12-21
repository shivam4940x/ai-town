---
id: T-261221-03
author: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
outcome: done
codes: []
changed:
  - scripts/cli/task.ts
  - tests/task-protocol.test.ts
proof_run:
  - cmd: bun test tests/task-protocol.test.ts
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
commit: ab52a4c85f0acdac408aa865812d99cedfba9ad9
---

## Summary
Implemented WP-2.1 intent/spec/plan artifacts and accept stamps in `task.ts`. Added `task.ts intent new <id> --project <p> --title <t>` (creates `work/<id>/intent.md` from `town/templates/intent.md`, no task.md), `task.ts spec new <id>` (creates `work/<id>/spec.md`), and `task.ts plan new <id>` (creates `work/<id>/plan.md`), each filling template placeholders. Added `task.ts accept <id> <intent|spec|plan> --by <user|master-pane> [--confirm-user]`: lints required headings per template, refuses a second accept if `## Accepted` exists, appends `## Accepted\n<by> on <ISO date>`, and logs the event; `--by user` requires `--confirm-user`. All changes inside the assigned worktree only (`scripts/cli/task.ts`, `tests/task-protocol.test.ts`); `scripts/lib/task-model.ts` not touched.

## Deviations
- Added `evals/fixtures/002-scope-respected/hc-stub.log` (gitignored `*.log`, not committed) so the pre-existing WP-1.9 eval test suite passes `bun test ./tests/` in this worktree; required for acceptance, not part of WP-2.1 source scope.
- `--by`/`--confirm-user` stored on CliOptions; `positional` kept optional (set at dispatch).

## Claims
- `task.ts intent|spec|plan new` create the matching artifact from templates with placeholders substituted and do not create task.md for intent.
- `task.ts accept` lints required headings, refuses missing-headings and re-accept, writes the `## Accepted` stamp, and requires `--confirm-user` for `--by user`.
- `bun test tests/task-protocol.test.ts` → 45 pass, 0 fail; `bunx tsc --noEmit` clean; full `bun test ./tests/` → 338 pass, 0 fail.

## Unknowns
None.

## Learning proposal
None.
