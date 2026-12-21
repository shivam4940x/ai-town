---
id: T-261221-10
author: opencode@t113#ses_d679446c1ffe3Wser0SMSv6MYj
outcome: done
codes: []
changed:
  - scripts/cli/guard.ts
  - scripts/lib/guardrails-core.ts
proof_run:
  - cmd: git diff v2..HEAD --stat
    exit: 0
commit: fb7e7e5
---

## Summary
Added current-task resolution from `work/board.json` (owner matches pane via `HC_TERMINAL_ID` or exact pane id) and active-task hooks in `checkToolExecuteBefore`: scope write block (writes outside task `work/<id>/`, `temp/<project>/`, or scope globs), G4 cross-project read block (`temp/<other>`, `memory/projects/<other>`), `memory_store` tag block without `project:<current>` or `scope:town`, memory search/recall warn without project filter, and `graphify update` block for non-`graph-refresh` tasks.

## Notes
- Integration passed through `pane`/`currentTask`/`onWarn` fields on `ToolExecuteBeforeInput`; no block added when no current task exists (ad-hoc sessions pass through).
- Committing worktree state as a single commit on `town/T-261221-10-builder`, then cherry-picked onto `v2` (fb7e7e5 -> ec0837a). Commit message author is the builder identity; not edited further.
- Report/verify artifacts not written (no run output available in this session).
