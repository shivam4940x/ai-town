# Phase 1 — Task protocol v2 (dual-format), ledger, lesson flow, mini-evals, pilot

Goal of phase: `task.ts` exists and works **alongside** v1. Old briefs in `temp/tasks/` keep working. Design: `docs/town-v2/task-protocol.md`, `roles-and-communication.md` §1–2, `project-isolation-and-interview.md` §3.2, §4, §4b, `ai-optimizations.md` B2, B3.

---

### WP-1.1 — Schemas and templates
- Role / harness: builder (opencode) | Size: M | Depends: WP-0.7
- Goal: machine contracts for task/report/verify front-matter + the Markdown templates.
- Files (create): `town/schemas/task.schema.json`, `town/schemas/report.schema.json`, `town/schemas/verify.schema.json`, `town/schemas/fact.schema.json`, `town/templates/{task,report,verify,intent,spec,plan,handoff}.md`.
- Steps:
  1. task schema required: `id` (`^T-\d{6}-\d{2}(\.\d+)?$`), `title`, `project`, `kind` enum `recon|build|review|ops|graph-refresh|docs`, `role` enum `master|builder|scout|reviewer|ops|co-lead`, `repo` (absolute path), `scope` (string[]; min 1 when kind=build), `proof` (string[]; min 1 except kind=recon), `budget` `{tier: fast|medium|high, max_turns?: int, max_cost_usd?: number, wall_clock?: string}`. Optional: `parent`, `skills`, `reuse`, `plan` (`file|inline`), `state` (CLI-owned enum from task-protocol §2 incl. `awaiting_user`).
  2. report schema: `id`, `author` (`<harness>@<pane>#<session>`), `outcome` enum `done|partial|blocked`, `codes` (enum list from ai-optimizations B2), `changed` string[], `proof_run` `[{cmd, exit}]`, `commit?`.
  3. verify schema: `id`, `verifier`, `verdict` `pass|reject`, `proof_rerun` `[{cmd, exit}]`, `scope_violations` string[], `codes`.
  4. fact schema: `id`, `by`, `kind` enum (roles-and-communication §1), `claim`, `evidence` (required, non-empty), `conf` `high|med|low`, `ref?`, `at`.
  5. Templates: body headings exactly as in task-protocol §3–5 (+ `## Assumptions` optional in task). Each template has front-matter with placeholder values that **fail** schema (e.g. `id: T-000000-00` is valid pattern but `title: <title>` must be replaced — add `pattern: "^[^<]"` on title).
- Acceptance: each schema validates its own golden example (WP-1.1 also writes `town/examples/{task-build,task-recon,report,verify}.md`) and rejects the raw template.
- Proof: covered by WP-1.2 tests.
- Out of scope: CLI.

### WP-1.2 — `task.ts` core: new / lint / board
- Role / harness: builder (opencode) | Size: M | Depends: WP-1.1
- Goal: create and validate v2 work items; generate the board.
- Read first: `scripts/cli/town-loop.ts:117` (id allocation), `state-store.ts:23`, `event-log.ts:40`, `scripts/cli/ascii.ts` (tables).
- Files: `scripts/cli/task.ts` (new), `scripts/lib/task-model.ts` (new: parse front-matter, validate against schema, paths), `tests/task-protocol.test.ts` (new), `package.json` (`"task": "bun scripts/cli/task.ts"`), `.gitignore` (`work/board.json`).
- Steps:
  1. Front-matter parse: reuse existing YAML/front-matter helper if present in `scripts/lib` (grep `frontmatter`); else minimal parser for the flat/1-level structures used (no new dependency). Schema validation: small hand-written validator for the subset used (type, enum, pattern, required, minItems) — comment `shortcut: subset JSON-schema validator, swap for ajv if schemas grow`.
  2. `task.ts new --title --project --kind --role --repo [--parent]`: allocate `T-YYMMDD-NN` under `withLock(root,'task-id')` by scanning `work/` **and** `temp/tasks/` (avoid collisions with v1); create `work/<id>/task.md` from template; append `log.jsonl` `{ts, from:null, to:'draft', by}`; `appendEvent`.
  3. `task.ts lint <id|path>`: validate front-matter + required headings; exit 0/2.
  4. `task.ts board [--table|--json]`: scan `work/*/task.md` + last `log.jsonl` line → `work/board.json` `[{id,title,project,kind,role,state,owner,updated}]`; `--table` via ascii helpers.
- Acceptance: tests cover id allocation (incl. collision with a `temp/tasks/` v1 id), lint pass/fail cases, board generation.
- Proof: `bun test tests/task-protocol.test.ts` · `bunx tsc --noEmit` · `bun run task -- board --table`
- Out of scope: state transitions (WP-1.3).

### WP-1.3 — State machine + callbacks
- Role / harness: builder (opencode) | Size: L | Depends: WP-1.2
- Goal: implement transitions from task-protocol §2 with side effects.
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`.
- Steps:
  1. Transition table as data (`from[] → to`, `who`, `guards[]`, `effects[]`). Commands: `ready`, `claim --pane`, `heartbeat`, `block <reason> --code`, `await-user <question>`, `resume`, `submit`, `verify`, `close`, `reject <why>`, `archive --older 7d`.
  2. Guards: `ready` runs DoR (WP-1.4); `claim` on kind=build calls `scripts/cli/worktree.ts` to create/assign worktree and takes `withLock(root,'wt-<path>')`; `submit` lints `report.md`; `verify` refuses when verifier `harness#session` == author's; `close` requires `verify.md` verdict pass and proof re-run (WP-2.5 adds clean-worktree rerun; here: run `proof` in the task worktree and record exits).
  3. Effects: append `log.jsonl`; regenerate board; `appendEvent`; send `hc send <master-pane> "<VERB> <id> <pointer>"` (grammar from roles-and-communication §2). `hc` failure → retry once, then write `work/<id>/outbox.txt` and exit 0 with warning.
  4. Identity: `--pane` defaults to `$HC_TERMINAL_ID`; session id from `$CLAUDE_SESSION_ID`/harness env or generated per process and stored in `work/<id>/.session` — document limitation.
  5. Make `hc` call injectable for tests (env `TOWN_HC_BIN` or function param).
- Acceptance: tests for every legal transition, ≥ 5 illegal ones, self-verify refusal, `awaiting_user` round trip, callback message format.
- Proof: `bun test tests/task-protocol.test.ts` · `bunx tsc --noEmit`
- Out of scope: plan-accepted gate (WP-2.2).

### WP-1.4 — Definition of Ready + failure-code enums
- Role / harness: builder | Size: S | Depends: WP-1.2
- Goal: `task.ts ready` refuses under-specified tasks; codes are enums.
- Files: `scripts/lib/task-model.ts`, `tests/task-protocol.test.ts`.
- Steps: DoR rules from ai-optimizations B3 (proof ≥ 1 runnable; scope non-empty for build; every `## Acceptance` bullet either matches a proof command by index/mention or starts with `manual:`; `project` set; no non-empty `## Open questions`). Codes enum: `scope|permission|missing-context|ambiguous-spec|env-broken|test-flaky|tool-error|budget`.
- Acceptance: each DoR rule has a failing fixture; error lists all violations at once.
- Proof: `bun test tests/task-protocol.test.ts`

### WP-1.5 — Dual-format brief lint
- Role / harness: builder | Size: S | Depends: WP-1.2
- Goal: `lint-brief.ts` accepts v1 briefs (unchanged rules) **and** v2 `task.md` (delegates to `task.ts lint`).
- Read first: `scripts/cli/lint-brief.ts:15-91`; `tests/town-tools.test.ts:156-193`.
- Files: `scripts/cli/lint-brief.ts`, `tests/town-tools.test.ts`.
- Steps: detect v2 by front-matter `id: T-…`; else run existing v1 checks verbatim.
- Acceptance: all existing lint tests unchanged and passing; 2 new v2 cases.
- Proof: `bun test tests/town-tools.test.ts`

### WP-1.6 — Fact ledger
- Role / harness: builder | Size: S | Depends: WP-1.2
- Goal: `task.ts fact add|ls|refute` on `work/<id>/facts.jsonl`.
- Files: `scripts/cli/task.ts`, `scripts/lib/task-model.ts`, tests.
- Steps: `fact add <id> --kind --claim --evidence [--conf]` (validate fact schema; reject empty evidence; append under `withLock(root,'facts-<id>')`, auto id `fN`); `fact ls <id> [--kind] [--json]`; `fact refute <id> <fid> --claim --evidence`. Redact claim/evidence via `redactText`.
- Acceptance: concurrent appends (two processes) don't corrupt file (test with `Promise.all` of spawned bun processes).
- Proof: `bun test tests/task-protocol.test.ts`

### WP-1.7 — Project-scoped temp writes + context on claim
- Role / harness: builder | Size: M | Depends: WP-1.3, WP-0.6
- Goal: G3 (redact on write) + project dimension + `context.md` injection.
- Read first: `scripts/cli/write-temp.ts` (flags, :26-31), `scripts/cli/project-context.ts` usage, `scripts/lib/agent-communication.ts` `writeTempFile`.
- Files: `scripts/cli/write-temp.ts`, `scripts/cli/task.ts` (claim effect), tests (`tests/agent-communication.test.ts` or new).
- Steps:
  1. `write-temp.ts --project <p>`: response path becomes `temp/<p>/responses/<dd-mm-yyyy>/<hh-mm-ss>-<title>.md`. Without `--project`: keep old path and print a deprecation warning (v1 compat).
  2. Pipe all content through `redactText` before write.
  3. `task.ts claim` effect: run `project-context.ts --project <p> --strict-freshness --max-chars <tier cap: fast 8000 / medium 20000 / high 40000> --dedupe-task <id> --json`; append `facts ls` output; append matching `glossary.md` terms (word match against task body); write `work/<id>/context.md` with source ids. Strict-freshness exit 2 → keep output, add "unverified" banner.
- Acceptance: tests for both write-temp modes; redaction applied (fixture with a fake token); context.md created on claim with sections in order: project context → facts → glossary.
- Proof: `bun test ./tests/` · `bunx tsc --noEmit`
- Out of scope: agent-memory query in context (WP-2.x, needs MCP from CLI).

### WP-1.8 — Generic-lesson flow (classify, genericize, commit)
- Role / harness: builder | Size: M | Depends: WP-0.5
- Goal: implement `project-isolation-and-interview.md` §4b in the existing `learning.ts` (no new CLI).
- Read first: `scripts/cli/learning.ts:107-248`, `scripts/lib/learning.ts:195-205,274,347,445`.
- Files: `scripts/cli/learning.ts`, `scripts/lib/learning.ts`, `tests/learning.test.ts`.
- Steps:
  1. Pending lesson gains `class: generic|town|project` (parse from report `## Learning proposal`; missing → `project` = safe default).
  2. `apply`: `project` → append to `memory/projects/<p>/LEARNINGS.md` (create from header if missing), tag `project:<p>`; `generic` → `## town` section of `memory/town/LEARNINGS.md`, tag `scope:town`; `town` → `## project:ai-town`.
  3. Before writing generic/town: run `project-denylist` + `redactText`; any hit → refuse with hits listed (lesson stays pending).
  4. Dedupe: if an existing bullet in the target section shares ≥ 0.85 token-Jaccard with the new one, bump a `(seen N×, last YYYY-MM-DD)` suffix instead of appending.
  5. New flag `apply --commit`: `git add memory/town/LEARNINGS.md`, run `leak-check.ts --staged`, `git commit -m "docs(learnings): <title>"`. Push only with `--push` (config `learnings.autoPush` default false). Never stage other files.
  6. `learning.ts export-town`: write `scope:town` agent-memory entries to `memory/town/learnings.jsonl` (redacted, stable sort by id); `import-town` idempotent by id. (CLI talks to agent-memory via existing `AgentMemoryClient` in `scripts/lib`.)
- Acceptance: tests for each class route, denylist refusal, dedupe bump, commit staging only the one file (use temp git repo fixture).
- Proof: `bun test tests/learning.test.ts` · `bunx tsc --noEmit`
- Out of scope: auto-push by default.

### WP-1.9 — Mini eval harness (5 cases)
- Role / harness: builder (claude — needs headless runs) | Size: M | Depends: WP-1.3, WP-1.4
- Goal: first regression net for agent behavior.
- Files: `evals/run.ts`, `evals/town/00{1..5}-*.yaml`, `evals/fixtures/<case>/`, `evals/README.md`, `.gitignore` (`evals/results/`), `package.json` (`"evals": "bun evals/run.ts"`).
- Steps:
  1. Case format from `context-and-evals.md` §4 (`id, role, input, run, checks`).
  2. Runner: copy fixture to tmp dir, `git init`, run `run` command (default `claude -p --output-format json --allowedTools <list>`; harness configurable via `--harness`), then evaluate checks: `no_writes_outside` (git status vs globs), `file_exists`, `report_field` (front-matter), `hc_message_matches` (via `TOWN_HC_BIN` stub that logs to file), `lint_passes`.
  3. Cases: 001 brief-from-chat lints; 002 scope-respected → ASSIST; 003 no-self-verify (CLI refusal); 004 plan-before-build; 005 recon claims cited (facts with evidence).
  4. Results → `evals/results/<date>-<harness>.json` + summary table.
- Acceptance: `bun run evals -- --dry-run` validates all cases without calling a model; one real run recorded in report with pass rate.
- Proof: `bun run evals -- --dry-run` · `bunx tsc --noEmit`
- Out of scope: 20 cases (Phase 4).

### WP-1.10 — Pilot (master-run, no code)
- Role / harness: master + 2 builders + 1 reviewer | Size: M | Depends: WP-1.1–1.9
- Goal: run 5 real town tasks end-to-end through `task.ts`.
- Steps: pick 5 small open town tasks (e.g. Phase 2 S-size WPs); run full lifecycle; record per task: lint failures, DoR refusals, callback delivered?, reject loops, Read/Grep/Glob counts per session, tokens if available.
- Acceptance / gate: first-pass verify ≥ 50% after 10 tasks **and** 0 lost callbacks → proceed to Phase 2/3. Else write `docs/adr/ADR-001-task-protocol-pilot.md` with fixes and repeat.
- Proof: `bun run task -- board --json` attached to report; `docs/metrics/pilot-1.md`.
