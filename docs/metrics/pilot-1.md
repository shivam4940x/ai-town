# Pilot 1 Report — `WP-1.10` (`task.ts` end-to-end)

- **Date:** 2026-12-21
- **Branch:** `v2` (no merge to `main`)
- **Harnesses:** Master (`antigravity@t108`), Builder (`opencode@t10h` / `t110`), Reviewer (`pi@t10q`)
- **Mode:** Sequential (1 builder + 1 independent reviewer)

## Tasks Run

| ID | Title | Lint / DoR Refusals | Callbacks (`CLAIM`, `DONE`, `CLOSE`) | Reject Loops | First-Pass Verify | Commit on `v2` |
|----|-------|---------------------|--------------------------------------|--------------|-------------------|----------------|
| `T-261221-01` | Add `town/glossary.md` + context glossary test | 0 | 3 / 3 delivered | 0 | pass | `f25cc9c` |
| `T-261221-02` | `WP-2.4`: `interview` skill, `_example/`, evals `006-008` | 0 | 3 / 3 delivered | 0 | pass | `96f6c20` |
| `T-261221-03` | `WP-2.1`: `intent/spec/plan` artifacts + `accept` stamps | 0 | 3 / 3 delivered | 0 | pass | `15df7ff` |
| `T-261221-04` | `WP-2.2`: gate build `claim` on accepted plan / inline steps | 0 | 3 / 3 delivered | 0 | pass | `e432083` |
| `T-261221-05` | `WP-2.5`: verifier clean re-run, `verify-pack`, flaky detect | 0 | 3 / 3 delivered | 0 | pass | `c9daeab` |

## Gate Summary

- **First-pass verify rate:** 5 / 5 (**100%**, gate requires >= 50%)
- **Lost callbacks:** 0 / 15 (**0 lost**, gate requires 0)
- **Verdict:** **PASS** — proceed with remaining Phase 2 (`WP-2.3`, `WP-2.6`, `WP-2.7`) and Phase 3 (`WP-3.1..3.7`).

## Board Snapshot (`bun run task -- board --json`)

```json
{
  "ok": true,
  "path": "work/board.json",
  "count": 5,
  "rows": [
    {
      "id": "T-261221-01",
      "title": "Add town/glossary.md and context glossary test",
      "project": "ai-town",
      "kind": "build",
      "role": "builder",
      "state": "closed",
      "owner": "opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz",
      "updated": "2026-12-21T08:19:07.105Z"
    },
    {
      "id": "T-261221-02",
      "title": "WP-2.4: interview skill, example memory formats, and evals 006-008",
      "project": "ai-town",
      "kind": "build",
      "role": "builder",
      "state": "closed",
      "owner": "opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz",
      "updated": "2026-12-21T08:33:01.278Z"
    },
    {
      "id": "T-261221-03",
      "title": "WP-2.1: intent/spec/plan artifacts and accept stamps in task.ts",
      "project": "ai-town",
      "kind": "build",
      "role": "builder",
      "state": "closed",
      "owner": "opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz",
      "updated": "2026-12-21T08:49:19.143Z"
    },
    {
      "id": "T-261221-04",
      "title": "WP-2.2: gate build claim on accepted plan or inline steps",
      "project": "ai-town",
      "kind": "build",
      "role": "builder",
      "state": "closed",
      "owner": "opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz",
      "updated": "2026-12-21T09:04:42.593Z"
    },
    {
      "id": "T-261221-05",
      "title": "WP-2.5: independent verifier clean re-run and verify-pack",
      "project": "ai-town",
      "kind": "build",
      "role": "builder",
      "state": "closed",
      "owner": "opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz",
      "updated": "2026-12-21T10:47:46.819Z"
    }
  ]
}
```

## Pilot Observations & Friction Found

1. **Long-lived `opencode` session DCP loop (`T-261221-05`):** Reusing `t10h` across ~8 sequential tasks pushed context to 535.5K tokens (51%) and triggered a `<dcp-system-reminder>` max-context loop. Rotating to a fresh `opencode` pane (`t110`) recovered cleanly in 1 turn. **Action:** rotate builder panes every 2-3 tasks or per WP.
2. **Primary checkout edits vs worktree (`T-261221-01`):** `t10h` initially edited `D:\ai-town` directly alongside the worktree until explicitly constrained. **Action:** reinforce `scope`/worktree lock checks in `guard.ts` (Phase 3).
3. **Gitignored test fixtures in worktrees (`T-261221-02..04`):** `evals/fixtures/002-scope-respected/hc-stub.log` matched `*.log` in `.gitignore`, so fresh worktrees lacked it during `evals --dry-run`.
4. **Bare-worktree `skill-audit.ts` exit 2 (`T-261221-02`):** `skill-audit.ts` exits 2 when `temp/tasks` / `temp/reports` are absent in a fresh worktree.
5. **`WP-2.5` `close` worktree isolation:** `T-261221-05` runs `close` proof re-runs in the task working tree rather than creating a separate detached temp worktree at `report.commit` (flagged as nit in `verify.md`; tighten in follow-up).
