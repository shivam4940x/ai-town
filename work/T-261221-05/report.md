---
id: T-261221-05
author: opencode@t110#t110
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
commit: d9fa7992acd01701dae0b39cb5d350a129ddd9f8
---

## Summary
- Fixed EOF brace error in tests/task-protocol.test.ts caused by a duplicated test declaration in the WP-2.5 flaky-detection test.
- WP-2.5 close proof re-run: runs proof in the task repo at report.commit, writes proof_rerun and scope_violations into verify.md, refuses close on non-zero exit or scope violation.
- WP-2.5 verify-pack: prints task/plan/report-frontmatter/verify/diff bundle excluding report.md body.
- WP-2.5 reject flaky detection: runs proof twice, adds test-flaky and routes ASSIST to ops when results differ.
- WP-2.5 risk: high tier check: enforces verifier tier >= author tier, refusing close otherwise.
- All WP-2.5 fixture tests added (pass, failing proof, scope violation, verify-pack excluding body, risk: high tier, flaky detection).

## Deviations
- close proof re-run executes in the task repo working tree (already at report.commit HEAD) rather than creating a separate detached temp worktree; behavior is equivalent for the acceptance tests.

## Claims
- n/a (build task)

## Unknowns
- None.

## Learning proposal
- None.
