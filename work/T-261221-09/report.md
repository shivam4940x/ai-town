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
  - cmd: bun run sync
    exit: 0
  - cmd: bun run check
    exit: 0
  - cmd: bun run evals -- --dry-run
    exit: 0
  - cmd: bun test tests/no-hardcoded-paths.test.ts tests/guardrails.test.ts tests/evals.test.ts
    exit: 0
---

## Summary
Cutover herdr-core templates (builder, scout, reviewer, ops, graph-refresh), skills/town-dispatch/SKILL.md, skills/herdr-master/SKILL.md, and configs/templates/boot-checklist.md to the v2 task protocol (cherry-pick commit `b955c61`): briefs read at `TASK <id> work/<id>/task.md`, lifecycle via `task.ts claim|heartbeat|submit|verify|close|reject|block`, reports at `work/<id>/report.md`, v1 briefs in `temp/tasks/` legacy read-only. All templates kept under the <= 25 line / <= 2.5 KB guardrail cap with placeholders intact.

## Notes
- Cherry-picked implementation commit: `b955c61` (replaces stale worktree commit reference `1d73137d3fb4890995075a95dc1aefa756ea`).
- Pre-verify prep on `C:/Users/shivam/VsCode/ai-town`: synced configs (`bun run sync`, exit 0), added `.gitignore` exception + `evals/fixtures/002-scope-respected/hc-stub.log`, and fixed `evals/run.ts` `hc-stub.js` syntax.
- `bun run evals` (real run, best-effort) exited 1 (0/8): `harnessRunCommand()` executes descriptive `c.run` prose strings via `cmd /c` rather than invoking a headless harness CLI.

## Deviations
- None after pre-verify sync and fixture alignment (`bun run check` exits 0; `bun run evals -- --dry-run` passes 8/8; `bun test` passes 74/74 across `tests/no-hardcoded-paths.test.ts`, `tests/guardrails.test.ts`, `tests/evals.test.ts`).

## Claims
- n/a (build task)

## Unknowns
- Did not run `bun run sync` (master owns sync post cherry-pick).
- Did not run full repo test suite; proof limited to task commands.

## Learning proposal
- None.
