---
id: T-261221-01
author: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
outcome: done
codes: []
changed:
  - town/glossary.md
  - tests/task-protocol.test.ts
proof_run:
  - cmd: bun test tests/task-protocol.test.ts
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
commit: ae1e604
---

## Summary
Added `town/glossary.md` defining core town v2 terms (`task.ts`, `DoR`, `worktree`, `fact ledger`, `handoff`, `ASSIST`, `board`, `scope`) and a test verifying `claim` injects matching glossary terms into `work/<id>/context.md`'s Glossary section. All changes are inside the assigned worktree only (`town/glossary.md`, `tests/task-protocol.test.ts`).

## Deviations
None.

## Claims
- `town/glossary.md` defines core town v2 terms matching the `glossaryTerms` parser (length ≥ 3, case-insensitive, bullet/`**`-stripped lines).
- `claim` injects matching glossary terms into `work/<id>/context.md` under the `## Glossary` section, preserving section order (Project Context → Facts → Glossary).

## Unknowns
None.

## Learning proposal
None.
