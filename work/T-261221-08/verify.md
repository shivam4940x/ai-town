---
id: T-261221-08
verifier: pi@t10q#pi_t10q
verdict: pass
proof_rerun:
  - {"cmd":"bun test tests/task-protocol.test.ts","exit":0}
  - {"cmd":"bunx tsc --noEmit","exit":0}
scope_violations: []
codes: []
---

## Acceptance check
- ✅ `bun test tests/task-protocol.test.ts` exits 0 — rerun exit 0, 60 pass / 0 fail, covers metrics logging, 80% `HANDOFF REQUIRED` flag across all three budget limits (`max_turns`/`max_tokens`/`max_cost_usd`), 100% `budget` block + `ASSIST <id> budget`, `handoff` heading validation, and `handoff.md` injection order in `context.md`.
- ✅ `bunx tsc --noEmit` exits 0 — rerun exit 0.
- ✅ `configs/herdr-core/templates/builder.md` is 16 lines / 2472 bytes (≤25 lines / 2.5 KB) with the added heartbeat rule line.

## Findings
- Important: none. All changes inside the assigned worktree only (`scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`, `configs/herdr-core/templates/builder.md`); within declared scope.
- Nit: spec deviation acknowledged by author — `town/templates/handoff.md` was not modified (outside declared scope) even though it lacks `## Facts added`; `task.ts handoff` enforces all 5 required headings regardless.

