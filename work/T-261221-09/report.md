---
id: T-261221-09
author: opencode@t112#ses_d67944864ffecnG9uq5MQoKIC5
outcome: done
codes: []
changed:
  - configs/herdr-core/templates/builder.md
  - configs/herdr-core/templates/graph-refresh.md
  - configs/herdr-core/templates/ops.md
  - configs/herdr-core/templates/reviewer.md
  - configs/herdr-core/templates/scout.md
  - configs/templates/boot-checklist.md
  - skills/herdr-master/SKILL.md
  - skills/town-dispatch/SKILL.md
proof_run:
  - cmd: bun run check
    exit: 1
  - cmd: bun run evals -- --dry-run
    exit: 1
  - cmd: bun test tests/no-hardcoded-paths.test.ts tests/guardrails.test.ts
    exit: 0
commit: 1d73137d3fb4890995075a95dc1aefa756ea
---

## Summary
Cutover herdr-core templates (builder, scout, reviewer, ops, graph-refresh), skills/town-dispatch/SKILL.md, skills/herdr-master/SKILL.md, and configs/templates/boot-checklist.md to the v2 task protocol: briefs read at `TASK <id> work/<id>/task.md`, lifecycle via `task.ts claim|heartbeat|submit|verify|close|reject|block`, reports at `work/<id>/report.md`, v1 briefs in `temp/tasks/` legacy read-only. All templates kept under the <= 25 line / <= 2.5 KB guardrail cap with placeholders intact.

## Deviations
- `bun run check` exits 1 due to expected pre-sync drift (home configs + synced herdr template copies in C:\Users\shiva\AppData\Roaming\herdr-core\templates not yet synced); no worktree source drift. Master runs `bun run sync` after cherry-picking to `v2`.
- `bun run evals -- --dry-run` case 002 fails on hc_message_matches ('hc-stub.log not found'): pre-existing evals/fixtures/002-scope-respected fixture gap, outside task scope and not caused by these edits (evals/ untouched). Other 7 cases pass.

## Claims
- n/a (build task)

## Unknowns
- Did not run `bun run sync` (master owns sync post cherry-pick).
- Did not run full repo test suite; proof limited to task commands.

## Learning proposal
- None.
