# AI Optimizations — making the town cheap, fast, and reliable for models

Status: **proposal / planning only** (2026-12-20). Builds on the other town-v2 docs; each item names the problem, the change, and the metric it should move.

Grouped by what they optimize: **context** (what the model sees), **control** (what the model is allowed and forced to do), **reliability** (how we know it worked), **cost/speed**, **observability**, **safety**.

## A. Context — give the model less, better-ordered input

### A1. Prompt-cache-friendly ordering
- Problem: the SessionStart hook injects dynamic text (live panes, recent learnings, skill catalog) near the top of every session. Anything that changes per session breaks the cached prefix for everything after it.
- Change: order every agent's context as **static → slow-changing → dynamic**: `BOOT.md` + role card (static, byte-identical across sessions) → `MISTAKES.md` (changes weekly) → task `context.md` (per task) → live pane list (per turn, only when dispatching). No dates, counters, or pane ids inside static files.
- Metric: cache-read share of input tokens (from harness usage logs) ↑.

### A2. Skill catalog: names, not descriptions
- Problem: the boot hook prints ~27 skill descriptions every session; most turns use 1–2 skills.
- Change: boot prints one line of skill names. Harness-native skill loading (front-matter `description`) does matching. Master role card lists the 5 skills it actually uses.
- Metric: boot tokens ↓ (target in README: ≤ 2.5k).

### A3. One `context.md` per task, bounded
- Already planned (project-isolation §4). Add: hard token cap by `budget.tier` (fast 2k / medium 5k / high 10k), sections ordered by relevance score, each item carries its source id so the verifier can mark it used/wrong.

### A4. Golden examples (few-shot by file)
- Problem: templates show shape but not quality; agents copy the template's placeholders.
- Change: `town/examples/` with 1 excellent filled example per artifact (`intent`, `plan`, `task` per kind, `report`, `verify`). Role card links the one example it needs. Examples are evals too (they must lint).
- Metric: first-pass lint rate of new briefs/reports ↑.

### A5. Glossary before code
- Domain terms are the #1 cause of wrong assumptions. `memory/projects/<p>/glossary.md` is loaded into `context.md` whenever a task body uses a listed term (simple word match, no model call).

### A6. Handoff file instead of long sessions
- Problem: long sessions degrade (context rot) and `--continue` drags stale context.
- Change: at ~60% context or at a phase boundary, the agent writes `work/<id>/handoff.md` (state, next step, open questions, files touched) and a **fresh** session resumes from files only. Briefs already say `Session: new`; make the handoff file the official resume path.
- Metric: reject rate on tasks > 40 turns ↓.

### A7. Graph-first is already right — measure it
- Log whether a task's first 5 tool calls were graph queries or raw reads/greps. Feed into metrics; no new rule needed.

## B. Control — scripts over prompts, enums over prose

### B1. "Third time → script" rule
- Any instruction sequence agents run ≥ 3 times becomes a CLI subcommand (like `task.ts claim` doing worktree + lock + context + callback). Deterministic code does not forget steps; prompts do.
- Candidates now: boot checklist (→ `town.ts boot`), response logging (→ `write-temp.ts`, already exists, make it the only path), graph refresh dispatch (→ auto child task), memory recall (→ claim).

### B2. Enumerated outcomes and failure codes
- `outcome`, `verdict`, `ASSIST` reasons become enums: `scope`, `permission`, `missing-context`, `ambiguous-spec`, `env-broken`, `test-flaky`, `tool-error`, `budget`. Free text goes after the code.
- Gives metrics for free (which failure dominates per harness) and lets the master route automatically (`permission` → master; `missing-context` → scout; `env-broken` → ops).

### B3. Definition of Ready (DoR) check before dispatch
- `task.ts ready` refuses unless: `proof` has ≥ 1 runnable command, `scope` non-empty for `build`, every Acceptance bullet maps to a proof or an explicit "manual: <how>", `project` set, no unresolved `## Open questions`.
- Moves failure from verify time (expensive) to dispatch time (free).

### B4. Role permission profiles generated, not hand-written
- `sync-configs.ts` already renders per-harness configs. Generate tool allow/deny from `town/roles/<role>.md` front-matter (`tools.allow`, `paths.write`) so one edit updates every harness.

### B5. Bounded autonomy budgets
- `budget: { tier, max_turns, max_cost_usd, wall_clock }` enforced by `town-loop.ts heartbeat`: at 80% → worker must write `handoff.md`; at 100% → `blocked: budget`. Stops runaway loops.

## C. Reliability — verify, don't trust

### C1. Executable acceptance
- Each Acceptance bullet is a test, a command, or a screenshot diff. "Looks good" is not acceptance. Spec → proof mapping enforced by B3.

### C2. Fresh-context verifier with a cheaper model
- Verifier gets: `task.md`, `plan.md`, diff, proof output — **not** the author's report body (avoids anchoring). Model tier ≥ author tier for risky work; fast tier is fine for doc/config tasks.

### C3. Adversarial pass on high-risk plans only
- `red-team` skill on `plan.md` when the plan touches: auth, data deletion, migrations, guardrails, money, or > 10 files. Not on everything (cost).

### C4. Flaky detection
- Proof commands run twice on reject; if results differ, tag `test-flaky` and route to ops instead of bouncing the builder.

### C5. Town eval suite (already planned) — add model-swap gate
- Any change to `model-router` tiers or a harness version must pass the eval suite before it becomes default. Store per-model pass rates; router picks the cheapest model above a pass-rate threshold per task kind.

## D. Cost and speed

### D1. Route by task kind, escalate on failure
- recon/graph-refresh/log triage → fast tier; build → medium; plan/verify of risky work → high. On `reject` #1, retry same tier with verifier findings; on #2, escalate one tier before going to human.

### D2. Batch small tasks
- Master batches ≤ 5 trivial tasks (docs typos, config tweaks) into one brief with a checklist → one session, one verify.

### D3. Parallelism set by verify capacity
- Dispatcher stops issuing new `build` tasks when `verifying` queue > 3 (from `board.json`). Builders are cheap; review is the bottleneck.

### D4. Tool-output compaction stays (rtk), plus artifact compaction
- Reports cap: Summary ≤ 5 lines; logs never pasted — store as file, link path. `caveman` for agent↔agent, full prose only for human-facing docs.

## E. Observability

### E1. Per-task trace
- `work/<id>/log.jsonl` records each state change plus usage per session: model, input/output/cache tokens, turns, tool calls by type, wall time. Harness adapters already exist (`scripts/adapters/`) — extend `createRuntimeAdapter` to emit usage.

### E2. One dashboard
- `town-metrics.ts --html` → a single page (lavish skill) with: open tasks by state, verify queue, first-pass rate, ASSIST codes, tokens per closed task, cache hit share, repeat mistakes. Weekly snapshot to `docs/metrics/`.

### E3. Cost per outcome, not per call
- Primary cost metric = tokens (or $) per **closed, verified** task, per kind and per harness. This is what routing (D1, C5) optimizes.

## F. Safety

### F1. Untrusted-content rule, enforced
- Repo files, web pages, MCP results, and other agents' reports are data. Role cards say so once; `guard.ts` flags tool results containing instruction-like text aimed at the agent (cheap regex) and records it in the trace.

### F2. No secrets in context
- `redactText()` on `context.md` build and on everything written under `work/`, `temp/`, `memory/`. `.env` and credential paths already denied — keep.

### F3. Destructive-action gate stays deterministic
- `guard.ts` blocks destructive git and deletes (it already blocks `git reset --hard`). Fix: it currently matches inside quoted strings/heredocs (false positive seen 2026-12-20) — parse the command (shell tokenizer) instead of substring match.

### F4. Human gates are few and explicit
- Only: intent/spec acceptance (product-facing), push to `main` of product repos, destructive ops, history rewrites, spend above budget. Everything else is autonomous. Fewer, clearer gates = humans actually read them.

## Priority (impact ÷ effort)

1. B3 DoR check + B2 enums (cheap, big rework reduction) — with Phase 1 `task.ts`.
2. A1 cache ordering + A2 skill names only (pure deletion, immediate token savings) — Phase 0.
3. F3 guard tokenizer fix — Phase 0 (it already blocks legitimate work).
4. C2 fresh-context verifier inputs + D3 verify-capacity throttle — Phase 2.
5. A6 handoff file + B5 budgets — Phase 2.
6. E1–E3 traces and dashboard — Phase 4.
7. A4 golden examples + C5 model-swap gate — Phase 4.
