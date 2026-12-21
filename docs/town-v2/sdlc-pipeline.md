# SDLC Pipeline v2 — intent → spec → plan → build → verify → ship → learn

Adapted from the AI-Native SDLC Playbook: build time collapses to hours, so the bottleneck moves to **planning quality** and **review capacity**. Each stage ends in a committed (or `work/`-stored) artifact; the next stage reads only that artifact. Humans spend attention at gates, not inside loops.

## 1. Stages and artifacts

| # | Stage | Artifact | Written by | Gate (who accepts) | Skip when |
|---|-------|----------|-----------|--------------------|-----------|
| 1 | Intent | `intent.md` | master, from user chat | **user** | task is a bug with a repro, or ≤ 1 file change |
| 2 | Spec | `spec.md` | master or scout (with `spec-kit` / `egm-design`) | **user** for product-facing; master otherwise | no new behavior (refactor, chore) |
| 3 | Plan | `plan.md` | builder in plan mode, or master | **master** (red-team for risky) | `plan: inline` tasks |
| 4 | Build | commits in worktree + `report.md` | builder | — | — |
| 5 | Verify | `verify.md` | reviewer / fresh subagent | **verifier** (not author) | never |
| 6 | Ship | merge / push | master | **user** for push to `main` of product repos; master for town repo | — |
| 7 | Learn | `MISTAKES.md` / `LEARNINGS.md` / eval case | ops | master | nothing new learned |

Rule of thumb for size: one-line fix → task only. One feature → intent + plan + task(s). New subsystem → full chain + ADR.

## 2. Templates

### `intent.md` (≤ 1 page)

```markdown
# Intent: <title>
## Problem            who hurts, how, evidence (links, numbers)
## Desired outcome    observable end state, not solution
## Affected           users / repos / systems
## Constraints        time, budget, must-not-break, compliance
## Open questions     answered before spec; owner per question
```

### `spec.md`

```markdown
# Spec: <title>  (intent: work/<id>/intent.md)
## Behavior           user-visible behavior, examples, edge cases
## Interfaces         APIs, CLI flags, file formats, schemas
## Non-functional     perf, security, a11y, token budget
## Acceptance         numbered, testable; each becomes a proof command or eval case
## Rejected options   one line each + why (feeds ADR)
```

### `plan.md` (the most important artifact)

```markdown
# Plan: <title>  (spec: ...)
## Files              path → change (create/edit/delete), in order
## Steps              numbered; each ends in a runnable check
## Proof              exact commands; becomes task.md `proof:`
## Risks              what could break + who/what depends on it (callers, configs, tests)
## Split              parallelizable sub-tasks → separate worktrees, one writer each
## Accepted           <master pane / user> on <date>   ← gate stamp
```

Rule from the playbook: **if implementation departs from the plan, update `plan.md` in the same commit.** The verifier diffs plan vs. reality.

## 3. Gates — enforced, not advisory

| Gate | Enforcement |
|------|-------------|
| No build without accepted plan | `task.ts claim` checks `plan.md` has `## Accepted` stamp |
| Author ≠ verifier | `task.ts verify` compares panes/harness |
| Proof commands must pass | `task.ts close` refuses unless `verify.md.proof_rerun` all exit 0 |
| Scope respected | verifier diffs `changed` vs `scope` globs; PreToolUse hook in builder harness blocks writes outside `scope` (phase 3) |
| No push to `main` of product repos without user | existing git hooks + role card; master asks |
| Graph refresh after build | `task.ts close` on `kind: build` auto-creates `kind: graph-refresh` child |

## 4. Parallelism

- Plan's `## Split` decides parallel sub-tasks up front; master does not improvise splits mid-build.
- One writer per worktree (unchanged). `task.ts claim` takes the worktree lock.
- Start with 2–3 parallel writers; add more only while verification keeps up (playbook guidance). Metric: verify queue length on `board.json`; if > 3, stop dispatching builds and dispatch reviewers.

## 5. Bug and incident flow

1. Reproduce as failing test → commit (task `kind: build`, sub-step 1).
2. Fix without editing the test; verifier checks `git diff <repro-commit>..HEAD -- <test>` is empty.
3. RCA via `root-cause-analysis` skill for anything that reached `main`.
4. The repro becomes a permanent eval/test; the lesson goes to `MISTAKES.md` if it was agent-caused.

## 6. Maintain loop (later)

`town-auto` / `watchdog.ts` detect regressions (failed evals, repeated ASSISTs, stale tasks) and write a **new `intent.md`** instead of patching directly. Same pipeline, same gates. Thresholds like the playbook's control bands:
- 1 occurrence → log to `temp/events.jsonl`
- 2 in 7 days → scout diagnosis task (read-only)
- 3+ → intent + plan for a fix, user gate
