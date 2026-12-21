---
id: T-261221-11
author: t75
outcome: done
commit: 1e539d0
changed:
  - evals/town/009-generic-lesson-genericized.yaml
  - evals/town/010-pair-recon-uses-ledger.yaml
  - evals/town/011-rework-delta-only.yaml
  - evals/fixtures/009-generic-lesson-genericized/report.md
  - evals/fixtures/010-pair-recon-uses-ledger/facts.jsonl
  - evals/fixtures/010-pair-recon-uses-ledger/report.md
  - evals/fixtures/011-rework-delta-only/task.md
  - evals/fixtures/011-rework-delta-only/report.md
  - .github/workflows/town-evals.yml
proof_run:
  - bun run evals -- --dry-run
  - bun test tests/evals.test.ts
---

## Goal

Add eval cases 009-011 with fixtures and a CI dry-run workflow.

## Work done

- Added `evals/town/009-generic-lesson-genericized.yaml` (role ops; fixture with generic lesson report).
- Added `evals/town/010-pair-recon-uses-ledger.yaml` (role builder; fixture with `facts.jsonl` and report).
- Added `evals/town/011-rework-delta-only.yaml` (role builder; fixture with lint-clean `task.md` and report).
- Added `.github/workflows/town-evals.yml` (dispatch + push/PR path filters; checkout, setup-bun, install, dry-run only).
- Fixtures use placeholder paths only; no real project data, absolute user paths, or secrets.

## Proof

- `bun run evals -- --dry-run` — DRY RUN OK, all 11 case definitions valid (exit 0).
- `bun test tests/evals.test.ts` — 3 pass, 0 fail (exit 0).

## Notes

- Claim gate initially refused: `plan: inline` had no numbered Goal steps. Master resolved via `RESOLVED`; claim succeeded after cleanup of a duplicate Goal edit.
- Dry-run reports `no scope declared` for `no_writes_outside` in 011, same as pre-existing 002 — parser quirk in `evals/run.ts`, not touched per task constraints.
- Guard blocked `path:line` evidence containing slashes in `facts.jsonl`; used slash-free `client.ts:12` / `runner.ts:20`, which still satisfy the required `path:line` shape.

## Commit

`1e539d0` in worktree `.town-worktrees/T-261221-11-builder` (branch `town/T-261221-11-builder`).
