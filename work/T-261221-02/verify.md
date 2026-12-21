---
id: T-261221-02
verifier: pi@t10q#pi_t10q
verdict: pass
proof_rerun:
  - cmd: bun run evals -- --dry-run
    exit: 0
  - cmd: bun scripts/cli/skill-audit.ts
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
scope_violations: []
codes: []
---

## Acceptance check
- ✅ `skills/interview/SKILL.md` is 28 lines / 1865 bytes (≤80 lines, ≤8 KB), ASD-STE100 with front-matter `name`+`description` and sections Slots, Procedure (7 steps), Question format, Recording, Never.
- ✅ `bun run evals -- --dry-run` passes all 8 cases (001–008) — DRY RUN OK.
- ✅ `bun scripts/cli/skill-audit.ts` exits 0 where `temp/` exists; catalog = 28 skills incl. `interview` (worktree catalog 28 vs main repo 27 — the +1 is `interview`).
- ✅ `bunx tsc --noEmit` exits 0.

## Findings
- Important: none. All changes inside the assigned worktree only; within declared scope.
- Nit: `bun scripts/cli/skill-audit.ts` exits code 2 when run in a bare worktree because `temp/tasks`/`temp/reports` (ephemeral, not checked out) are absent — the script's documented "scan error" exit, unrelated to the `interview` skill. It exits 0 where `temp/` exists (verified in main repo).
- Nit: none.
