# Phase 2 — SDLC chain, gates, interview, verifier, budgets

Depends: Phase 1 pilot gate passed (WP-1.10). Design: `sdlc-pipeline.md`, `project-isolation-and-interview.md` §5, `ai-optimizations.md` A6, B5, C2, D3.

---

### WP-2.1 — Intent / spec / plan artifacts in `task.ts`
- Role / harness: builder (opencode) | Size: M | Depends: WP-1.3
- Goal: `task.ts intent|spec|plan <id>` create the artifact from `town/templates/` in `work/<id>/`, lint required headings, and record `## Accepted` stamps.
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, tests.
- Steps:
  1. `task.ts intent new --project --title` creates a work item of kind `docs`-less "parent" with `intent.md` (no task.md yet); `spec new <id>`, `plan new <id>`.
  2. `task.ts accept <id> <intent|spec|plan> --by <user|master-pane>`: appends `## Accepted\n<by> on <ISO date>` and logs event. `--by user` requires the call come from master with `--confirm-user` flag (the master asserts the user said "ok").
  3. Lint headings per template (sdlc-pipeline §2).
- Acceptance: tests for create, lint fail on missing heading, accept stamp written once (second accept refused).
- Proof: `bun test tests/task-protocol.test.ts`

### WP-2.2 — Gate: no build without accepted plan
- Role / harness: builder | Size: S | Depends: WP-2.1
- Goal: `claim` on kind=build refuses unless `plan.md` has `## Accepted` **or** task front-matter `plan: inline` and `## Goal` contains ≥ 3 numbered steps.
- Files: `scripts/lib/task-model.ts`, tests.
- Acceptance: both paths tested; error tells the worker exactly what is missing and sends `ASSIST <id> ambiguous-spec: plan not accepted`.
- Proof: `bun test tests/task-protocol.test.ts`

### WP-2.3 — Plan ↔ reality check + bug-fix test-first check
- Role / harness: builder | Size: M | Depends: WP-2.2
- Goal: verifier tooling flags drift.
- Steps:
  1. `task.ts drift <id>`: compare `plan.md ## Files` paths vs `git diff --name-only <base>..<commit>` in the worktree; list unplanned and unplanned-but-untouched files. Output goes into `verify.md` by the verifier.
  2. For tasks with `bugfix: true` front-matter: require a `repro_commit`; check `git diff <repro_commit>..HEAD -- <test files changed in repro_commit>` is empty; else verdict hint `reject: test edited after repro`.
- Acceptance: fixture repo tests for both checks.
- Proof: `bun test tests/task-protocol.test.ts`

### WP-2.4 — `interview` skill
- Role / harness: builder (claude — skill authoring) | Size: M | Depends: WP-0.7
- Goal: create `skills/interview/SKILL.md` per `project-isolation-and-interview.md` §5.3–5.6 (≤ 80 lines, ≤ 8 KB; ASD-STE100 style).
- Files: `skills/interview/SKILL.md`, `memory/projects/_example/{decisions.md,glossary.md}` (format examples, no real data), `evals/town/006-ambiguous-request-asks.yaml`, `007-defaultable-not-asked.yaml`, `008-worker-assist-not-assume.yaml` + fixtures.
- Steps:
  1. Write skill: front-matter `name`, `description` (trigger: intake of non-trivial request; mid-task blocking unknown). Sections: Slots, Procedure (7 steps), Question format, Recording, Never.
  2. Recording instructions name exact files: `memory/projects/<p>/decisions.md` line format `- YYYY-MM-DD | <slot> | <answer> (<who>) | src: <task-id|chat>`; `glossary.md` `- **term** — meaning (src)`.
  3. Run `python skills/asd-ste100/scripts/ste-lint.py skills/interview/SKILL.md` (or document if python missing) and `bun scripts/cli/skill-audit.ts`.
  4. Add to master skill set in `.personal`-independent place: `configs/templates/boot-checklist.md` skill list line (one word).
- Acceptance: SKILL.md within caps; evals 006–008 pass `--dry-run` schema; `skill-audit` shows the skill.
- Proof: `bun run evals -- --dry-run` · `bun scripts/cli/skill-audit.ts`
- Out of scope: hooking interview into `task.ts` (master uses it conversationally).

### WP-2.5 — Independent verifier: clean re-run + inputs
- Role / harness: builder | Size: M | Depends: WP-1.3
- Goal: `task.ts close` trusts nothing reported.
- Steps:
  1. On `close`: create temp worktree at `report.commit` (`worktree.ts`), run every `proof` command there with timeout, record exits into `verify.md proof_rerun` (overwrite verifier-supplied values), compute `git diff --name-only <base>..<commit>` vs `scope` globs → `scope_violations`. Any non-zero or violation → refuse close, suggest `reject`.
  2. Verifier tier check: verifier's `budget.tier` (from its claim) ≥ author's for tasks tagged `risk: high`.
  3. `task.ts verify-pack <id>`: prints the verifier input bundle = `task.md`, `plan.md`, diff stat + diff, proof output; **excludes** `report.md` body (only front-matter) to avoid anchoring.
  4. On reject: run proof twice; differing results → add code `test-flaky`, route `ASSIST` to ops instead of author.
- Acceptance: fixture tests for pass, failing proof, scope violation, flaky detection.
- Proof: `bun test tests/task-protocol.test.ts`

### WP-2.6 — Verify-capacity throttle + rework deltas
- Role / harness: builder | Size: S | Depends: WP-2.5
- Goal: `task.ts ready` for kind=build refuses (with `--force` override) when board has > 3 items in `submitted|verifying`; `reject` sends `REWORK <id> verify.md#findings <n,m>` (pointer + indices only).
- Proof: `bun test tests/task-protocol.test.ts`

### WP-2.7 — Budgets + handoff file
- Role / harness: builder | Size: M | Depends: WP-1.3
- Goal: enforce `budget` and make `handoff.md` the resume path.
- Read first: `town-loop.ts` heartbeat (:493-557).
- Steps:
  1. `task.ts heartbeat <id> --turns <n> [--tokens <n>] [--cost <usd>]`: store in `log.jsonl`; at ≥ 80% of any limit print `HANDOFF REQUIRED` and set flag; at 100% transition to `blocked` with code `budget` and send `ASSIST`.
  2. `task.ts handoff <id>`: validates `work/<id>/handoff.md` (headings: State, Next step, Open questions, Files touched, Facts added) and sends `HANDOFF <id> work/<id>/handoff.md`; next `claim` by any pane includes handoff in `context.md` first.
  3. Role-card text (Phase 3) will tell workers to heartbeat every ~10 turns; for now add to `configs/herdr-core/templates/builder.md` one line.
- Acceptance: tests for 80% flag, 100% block, handoff injection order.
- Proof: `bun test tests/task-protocol.test.ts` · `bun run check`
