# AI Town v2 — Work Summary

Branch: `v2` (`9495eff` + uncommitted `WP-3.1` / `WP-3.5` updates)
Updated: 2026-12-21

## Completed & Closed

### Phase 0 — Hygiene, Baseline & Leak Gates (`WP-0.1`..`WP-0.7`, `baad4f5`)
- Removed hardcoded drive-letter paths from role templates; added `tests/no-hardcoded-paths.test.ts`.
- Added `doctor.ts --strict` and `doctor.ts boot-tokens`; recorded baseline in `docs/metrics/baseline-2026-12.md`.
- Fixed `guardrails-core.ts` false positives on quoted/heredoc command text.
- Added town leak gates (`scripts/lib/project-denylist.ts`, `scripts/cli/leak-check.ts`, `.githooks/pre-commit`, `doctor.ts` check).
- Split `temp/` by project (`temp/town/migrations/2026-12-temp-split.md`).
- Created `town/` skeleton, `docs/adr/README.md`, and `docs/metrics/.gitkeep`.

### Phase 1 — Task Protocol v2 (`WP-1.1`..`WP-1.10`, `baad4f5`, `93c3f57`)
- Added `town/schemas/*.json`, `town/templates/*.md`, and `town/examples/*.md`.
- Implemented `scripts/cli/task.ts` and `scripts/lib/task-model.ts` (`new/lint/board/ready/claim/heartbeat/block/await-user/resume/submit/verify/close/reject/archive`), Definition of Ready checks, failure-code enums, dual-format `lint-brief.ts`, and `facts.jsonl` fact ledger.
- Updated `write-temp.ts` (project-scoped + redaction) and `task.ts claim` (`work/<id>/context.md` injection).
- Implemented generic-lesson flow in `learning.ts` (`generic|town|project`, denylist gate, Jaccard dedupe, `apply --commit`, `export-town`/`import-town`).
- Added mini-eval harness (`evals/run.ts`, `evals/town/001..005`) and passed `WP-1.10` pilot (`docs/metrics/pilot-1.md`: 5/5 first-pass verify, 0/15 lost callbacks).

### Phase 2 — SDLC Chain, Verifier & Budgets (`WP-2.1`..`WP-2.7`, `T-261221-01`..`08` closed)
- Added `town/glossary.md` (`f25cc9c` / `T-261221-01`).
- `WP-2.1` (`15df7ff` / `T-261221-03`): `intent/spec/plan` artifacts and `accept` stamps in `task.ts`.
- `WP-2.2` (`e432083` / `T-261221-04`): gated `build` claim on accepted `plan.md` or inline numbered steps.
- `WP-2.3` (`1465e5c` / `T-261221-06`): `task.ts drift` plan-vs-diff check and `bugfix: true` test-first check.
- `WP-2.4` (`96f6c20` / `T-261221-02`): `skills/interview/SKILL.md`, `memory/projects/_example/{decisions,glossary}.md`, and evals `006..008`.
- `WP-2.5` (`c9daeab` / `T-261221-05`): independent verifier clean-worktree `proof` re-run on `close`, `verify-pack`, flaky detection, and risk tier check.
- `WP-2.6` (`7b00176` / `T-261221-07`): verify-capacity throttle (`> 3` in `submitted|verifying`) and `REWORK` pointer delta callback.
- `WP-2.7` (`6fb8f0d` / `T-261221-08`): heartbeat budget enforcement (80% handoff flag, 100% block) and `handoff.md` resume injection.

## In Progress (Uncommitted, Paused)

- **WP-3.1 (`T-261221-09` — `verifying`)**:
  - Committed (`b955c61`): cutover of `configs/herdr-core/templates/*.md`, `skills/town-dispatch/SKILL.md`, `skills/herdr-master/SKILL.md`, and `configs/templates/boot-checklist.md` to v2 `task.ts` protocol.
  - Working tree: eval `002` fixture fix (`evals/run.ts`, `evals/fixtures/002-scope-respected/hc-stub.log`, `.gitignore`) and `pi` `work/T-261221-09/verify.md` (`verdict: pass`).
  - Left: `task.ts close T-261221-09` + commit.
- **WP-3.5 (`T-261221-10` — `claimed`)**:
  - Committed (`ec0837a`, `a34bfc6`): active-task resolution and hook rules in `scripts/lib/guardrails-core.ts` and `scripts/cli/guard.ts`.
  - Working tree: hook/test updates (`scripts/cli/guard.ts`, `scripts/lib/guardrails-core.ts`, `scripts/lib/harness-hooks.ts`, `tests/guardrails.test.ts`), `docs/town-v2/execution/hook-matrix.md`, and `work/T-261221-10/{task.md,report.md}`.
  - Left: commit, `task.ts submit`, independent verify, `task.ts close`.

## Remaining (Not Started)

- **Phase 3**: `WP-3.2` (7-day legacy archive), `WP-3.3` (`town/BOOT.md`, `town/RULES.md`, shrink `AGENTS.md`/entries, `ruleDuplicates`), `WP-3.4` (`town/roles/*.md`), `WP-3.6` (`town/agents.json`), `WP-3.7` (`town/MISTAKES.md`, Guardrail 15 caps).
- **Phase 4**: `WP-4.1..4.5` (20 evals + CI workflow, `town-metrics.ts`, `task.ts suggest`, `--html` dashboard, adapter `usage()`).
