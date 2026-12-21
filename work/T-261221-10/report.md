---
id: T-261221-10
author: opencode@t113#ses_d679446c1ffe3Wser0SMSv6MYj
outcome: done
codes: []
changed:
  - scripts/cli/guard.ts
  - scripts/lib/guardrails-core.ts
  - scripts/lib/harness-hooks.ts
  - tests/guardrails.test.ts
  - docs/town-v2/execution/hook-matrix.md
proof_run:
  - cmd: bun test tests/guardrails.test.ts
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
---

## Summary
Completed WP-3.5 active-task hook enforcement building on commits `ec0837a`, `a34bfc6`, and `56789a6`:
- `resolveCurrentTask` in `scripts/lib/guardrails-core.ts` matches `work/board.json` rows (`claimed`/`in_progress`, `owner` matching `HC_TERMINAL_ID`) and hydrates `scope`, `repo`, and `worktree` from `work/<id>/task.md` front-matter when omitted on the board row.
- `checkScopeWriteBlock` normalizes candidate paths relative to `worktree || repo || rootDir` with `/` separators before matching `scope` globs (`globToRegex`), while allowing `work/<id>/` and `temp/<project>/`.
- `FILE_READ_TOOLS` and `guard.ts` `normalizeToolArgs` support `read`/`view`/`grep`/`glob` (`path`, `Path`, `directory`, `dir`), and `crossProjectReadHit` guards empty `rootDir` while exempting `memory/projects/_example/` and non-project system subdirs under `temp/`.
- `memoryToolName` strips both `mcp__agent-memory__` and `mcp__agent_memory__`; `evaluatePreToolHook` collects non-blocking memory search warnings onto `HookDecision.warnings` and emits them to `stderr` for non-JSON CLI formats (`claude` exit 0) while keeping JSON `stdout` clean for `hermes`/`cline`/`agy`/`pi`.
- `buildClaudeHooks` in `scripts/lib/harness-hooks.ts` expands Claude `PreToolUse` matcher to `^(Bash|Write|Edit|MultiEdit|Read|Grep|Glob|mcp__agent-memory__.*)$`.
- Added harness verification matrix `docs/town-v2/execution/hook-matrix.md` and 7 WP-3.5 unit tests in `tests/guardrails.test.ts` (77/77 pass).

## Notes
- Reconciled stale `D:/ai-town` metadata in `work/T-261221-10/task.md` and removed non-existent `commit: fb7e7e5` from `report.md` front-matter (prior work commits: `ec0837a`, `a34bfc6`, `56789a6`).
- Did not run `bun run sync` or `task.ts submit`/`close` (deferred to Master / independent verifier after parallel M1 & M2 land).

## Learning proposal
- None.
