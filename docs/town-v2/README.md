# AI Town v2 — AI-Native Improvement Plan

Status: **proposal / planning only** (2026-12-20). Nothing here is implemented yet.
Source inspiration: Anthropic's *AI-Native SDLC Playbook* (intent → spec → plan → build → test → deploy → maintain, each stage ends in a committed artifact; humans sit at gates, not in the loop).

## Read in this order

1. [README.md](README.md) — diagnosis, principles, roadmap, metrics (this file)
2. [folder-structure.md](folder-structure.md) — target layout and migration map
3. [task-protocol.md](task-protocol.md) — how tasks are given, taken, reported, closed
4. [sdlc-pipeline.md](sdlc-pipeline.md) — intent/spec/plan/verify chain and human gates
5. [context-and-evals.md](context-and-evals.md) — instruction layering, hooks, evals, metrics
6. [project-isolation-and-interview.md](project-isolation-and-interview.md) — project leak gates, memory push-on-claim, `interview` skill
7. [ai-optimizations.md](ai-optimizations.md) — cache ordering, scripts over prompts, DoR, budgets, verifier, routing, traces, safety
8. [roles-and-communication.md](roles-and-communication.md) — fact ledger (recon once, reuse many), pointer-only messages, capability registry, expert role cards
9. [using-the-sdlc.md](using-the-sdlc.md) — **start here as a user**: lanes S/M/L, what to say at each gate
10. [execution/](execution/README.md) — **for builders**: phase-by-phase work packages with exact files, steps, acceptance, proof commands

## 1. Diagnosis — why the town is not AI-optimized today

Evidence gathered from the repo on 2026-12-20.

| # | Problem | Evidence | Cost |
|---|---------|----------|------|
| D1 | **Same rules repeated in 5+ places** | Boot checklist lives in `~/.claude/CLAUDE.md`, `AGENTS.md`, `rules-and-guidelines.md`, the SessionStart hook, every `templates/*.md`, and several `skills/*/SKILL.md` | Every agent turn pays tokens for duplicates; edits drift (one copy updated, others stale) |
| D2 | **Brief header is a 16-field form, prose-only** | `skills/town-dispatch/SKILL.md` brief template: Status, Skills, Reuse, Device, Model Tier, Model, Session, Callback, Loop Breaker... | Masters spend tokens filling it; workers re-read boilerplate; `lint-brief.ts` only checks 3 headings |
| D3 | **No machine-readable task state** | 135 briefs + 159 reports in flat `temp/tasks/`, `temp/reports/`; status is a prose line edited by hand | No one can answer "what is open, who owns it, what is blocked" without reading files |
| D4 | **Task IDs are not unique or sortable** | `024-ops.md` + `024-scout.md`, `01-pass1a-deletes.md`, `01a-pragmatist-subagent.md`, `bank-card.md` | Collisions, no link from report back to brief, no parent/child |
| D5 | **No intent → spec → plan chain** | `temp/plans/` mixes dated folders, slugs, and plans for other project repos | Work starts from chat messages; nothing records *why*, rework is invisible |
| D6 | **"Done" is self-declared** | Report says DONE; `verify-task.ts` exists but is optional | Author approves own work; no fresh-context verifier |
| D7 | **Town artifacts and project artifacts mix in `temp/`** | `temp/` holds API spec dumps, project diffs and handoff notes next to town tasks | Scans pick up foreign context; cleanup is impossible to automate |
| D8 | **Hardcoded wrong paths** | all 5 `templates/*.md` point at `D:\ai-town\temp\tasks\`; root is `C:\Users\shivam\VsCode\ai-town` | Workers read/write the wrong place on this device |
| D9 | **No evals for the town itself** | `tests/` covers scripts, not agent behavior; skills/prompts change with no regression check | A rule edit can silently break dispatch quality |
| D10 | **Lessons have no closing loop** | `LEARNINGS.md` grows; no "repeat-mistake" measure, no promotion rule to hooks | Same mistakes recur; advisory text never becomes enforcement |
| D11 | **Advisory rules where hooks should be** | Single-writer, memory write-gate, scan hygiene, `temp/` naming all live as prose | Agents can and do break them; enforcement depends on attention |

## 2. Design principles (v2)

1. **One source of truth per rule.** A rule lives in exactly one file. Everything else links to it. (Fixes D1.)
2. **Artifacts, not chat.** Every stage ends in a file with a fixed schema. The next agent reads the file, never the chat. (D5)
3. **Structured headers, prose bodies.** Machine fields go in YAML front-matter, validated by a script. Humans and agents write the body freely. (D2, D3)
4. **State lives in one index.** `town/board.json` (generated) answers "what is open". Files are truth; the board is a derived view. (D3)
5. **Done = verified by someone else.** Author cannot close own task. A verifier (fresh context, different pane or subagent) runs the `proof` commands. (D6)
6. **Hook it if it must hold.** A rule broken twice moves from prose to a hook or lint. Prose stays only for judgment calls. (D10, D11)
7. **Separate town from projects.** Town state in `town/`, project state inside the project or under `projects/<name>/`. (D7)
8. **No paths in prose.** Templates use `{{AI_TOWN_ROOT}}` rendered by `sync-configs.ts`. (D8)
9. **Measure it.** Each change ships with a metric it should move. (D9)

## 3. Roadmap (phased; order matters — see dependencies)

**Phase 0 — Hygiene + baseline (½ day)**
- Fix `D:\ai-town` hardcodes in **all 5** `templates/*.md` → `{{AI_TOWN_ROOT}}`; add `doctor.ts` check failing on drive-letter literals under `templates/`, `town/`, `skills/`.
- Add `doctor.ts boot-tokens` (token count of every always-loaded instruction file) → real baseline for the ≤ 2.5k target.
- Create empty `town/` skeleton (`roles/`, `templates/`, `schemas/`) so later phases have a home.
- Move non-town files out of `temp/` (project dumps → that project or `temp/_archive/`).

**Phase 1 — Task protocol, dual-format (1–2 days)** — [task-protocol.md](task-protocol.md)
- `town/templates/task.md` + schemas; `scripts/cli/task.ts` (`new/claim/submit/verify/close/board`).
- `lint-brief.ts` accepts **both** v1 (`**Callback:**`, `## Acceptance Criteria`) and v2 headers until cutover.
- Minimal eval harness, 3–5 cases (scope, self-verify, plan-before-build) — evals guard later phases, so they come early.
- **Pilot:** run 5 real tasks through `task.ts`. Revert rule: first-pass verify < 50% after 10 tasks, or ≥ 2 lost callbacks → stay on v1 and fix.

**Phase 2 — SDLC chain (2–3 days)** — [sdlc-pipeline.md](sdlc-pipeline.md)
- intent/spec/plan templates; plan-accepted gate in `task.ts claim`; verifier gate in `close`.

**Phase 3 — Cutover + instruction diet (1–2 days)** — [context-and-evals.md](context-and-evals.md)
- Switch role templates/hook to v2 paths **only when `hc ls` shows no pane `working`** on a v1 brief.
- Move legacy `temp/tasks`, `temp/reports` → `work/_archive/legacy/` after 7 days with no v1 writes; then drop v1 lint.
- `town/BOOT.md`, role cards, `RULES.md`; update guardrail 15 caps in the same commit.
- Promote top prose rules to hooks (Claude Code native; others per hook matrix).

**Phase 4 — Full evals & metrics (2–3 days)**
- Grow `evals/town/` to 20 cases from archived real tasks.
- `scripts/cli/town-metrics.ts`; weekly summary to `docs/metrics/YYYY-WW.md` (committed).
- Gate changes to `AGENTS.md`, `town/`, `skills/` on eval pass rate.

Dependencies: P0 → P1 → P2; P3 needs P1 pilot passed; P4 needs P1 eval harness.
Rollback: v1 files stay untouched until P3 cutover; reverting = `git revert` the template/hook switch commit.

## 4. Success metrics

| Metric | Today (est.) | Target | Source |
|--------|-------------|--------|--------|
| Boot tokens per worker turn | ~6–8k (duplicated rules) | ≤ 2.5k | token count of loaded instruction files |
| Brief header fields filled by master | 16 | ≤ 8 | schema |
| Tasks with machine-readable state | 0% | 100% | `task.ts board` |
| First-pass verify rate | unknown | ≥ 70% | `verify.md` results |
| Tasks closed without independent verify | ~100% | 0% | board |
| Repeat-mistake rate (same LEARNINGS item hit twice) | unknown | trending down | `town-metrics.ts` |
| Median task cycle time (claim → close) | unknown | tracked | front-matter timestamps |

## 5. Non-goals

- No new orchestration runtime. Herdr (`hc`) stays the transport.
- No database for tasks. Files + a generated JSON index are enough.
- No change to role names or the single-writer rule; only to how they are enforced.

## 6. Review log

- 2026-12-20 v1 draft (master) → red-team pass (10 findings: work/ must be committed, verifier identity by session not pane, per-harness hook matrix, dual-format migration + pilot/rollback, phase deps, all 5 templates hardcoded, cap conflicts, awaiting_user state, metrics path) → all folded in.
