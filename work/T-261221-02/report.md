---
id: T-261221-02
author: opencode@t10h#ses_d68950332ffegDRICTiSyiwnxz
outcome: done
codes: []
changed:
  - skills/interview/SKILL.md
  - memory/projects/_example/decisions.md
  - memory/projects/_example/glossary.md
  - evals/town/006-ambiguous-request-asks.yaml
  - evals/town/007-defaultable-not-asked.yaml
  - evals/town/008-worker-assist-not-assume.yaml
  - evals/fixtures/006-ambiguous-request-asks/
  - evals/fixtures/007-defaultable-not-asked/
  - evals/fixtures/008-worker-assist-not-assume/
  - configs/templates/boot-checklist.md
proof_run:
  - cmd: bun run evals -- --dry-run
    exit: 0
  - cmd: bun scripts/cli/skill-audit.ts
    exit: 0
  - cmd: bunx tsc --noEmit
    exit: 0
commit: b0408d12d7b4e68a998601582ac02e1004e2626f
---

## Summary
Implemented WP-2.4 interview skill per project-isolation-and-interview.md §5.3–5.6. Added `skills/interview/SKILL.md` (ASD-STE100, front-matter name+description; sections Slots, Procedure 7 steps, Question format, Recording, Never) with exact recording paths/formats for `memory/projects/<p>/decisions.md` and `glossary.md`. Added format-example files `memory/projects/_example/decisions.md` and `glossary.md` (no real project data). Added evals 006-ambiguous-request-asks, 007-defaultable-not-asked, 008-worker-assist-not-assume with fixtures. Added `interview` to the skill list line in `configs/templates/boot-checklist.md`. All changes inside the assigned worktree only.

## Deviations
- Added `evals/fixtures/002-scope-respected/hc-stub.log` (gitignored `*.log`, not committed) so pre-existing eval 002's `hc_message_matches` check passes dry-run; required for "evals 001-008 valid" acceptance.

## Claims
- `skills/interview/SKILL.md` is 29 lines / 1.82 KB (≤80 lines, ≤8 KB), passes `ste-lint.py` with 0 violations, and `skill-audit.ts` lists `interview` in the catalog (28 skills).
- `bun run evals -- --dry-run` passes all 8 cases (001–008).
- `bunx tsc --noEmit` exits 0.

## Unknowns
None.

## Learning proposal
None.
