# Task Protocol v2 — giving, taking, reporting, closing

Today a task is a prose brief with 16 header fields, a hand-edited status line, and a chat callback. v2 makes the contract explicit: **front-matter for machines, Markdown body for reasoning, one CLI for state changes.**

## 1. IDs

- Format: `T-YYMMDD-NN` (e.g. `T-261220-03`). Allocated by `task.ts new` (atomic, uses lock in `scripts/lib`).
- Sub-tasks: `T-261220-03.2`. Parent link is implicit in the ID and explicit in front-matter.
- Role is **not** part of the ID. One work item may pass through scout → builder → reviewer; each gets its own section in the folder, not a new ID.

## 2. State machine

```text
draft ──► ready ──► claimed ──► in_progress ──► submitted ──► verifying ──► closed
                       │              │              │             │
                       └──────────────┴──► blocked ◄─┘             └──► rejected ──► in_progress
                                                                     (max 2 loops, then ASSIST to human)

any state ──► awaiting_user ──► (previous state)   # human gate pending; stale > 24h → master re-pings user; not a dead pane
```

| Transition | Who | Command | Side effect |
|-----------|-----|---------|-------------|
| → draft | master | `task.ts new --title ... [--parent]` | folder + `task.md` from template |
| draft → ready | master | `task.ts ready <id>` | schema lint must pass |
| ready → claimed | worker | `task.ts claim <id> --pane $HC_TERMINAL_ID` | owner (harness + session id) recorded; for `build`, calls `worktree.ts` to assign a worktree and takes its writer lock via `withLock` (`scripts/lib/state-store.ts`) |
| → in_progress | worker | implicit on first heartbeat | |
| → blocked | worker | `task.ts block <id> "<reason>"` | sends `ASSIST` via `hc send` automatically |
| → submitted | worker | `task.ts submit <id>` | `report.md` schema lint; sends `DONE` via `hc send` |
| → verifying | verifier | `task.ts verify <id>` | refuses if verifier harness+session == author's (pane ids get reused; panes are not identity) |
| → closed / rejected | verifier | `task.ts close <id>` / `reject <id> "<why>"` | `verify.md` required; `close` itself re-runs `proof` in a clean worktree at `commit:` and computes `git diff --name-only` vs `scope` — reported exit codes and `changed:` are never trusted; re-checks verifier ≠ author and verifier tier ≥ author tier |
| closed → archived | ops/cron | `task.ts archive --older 7d` | moves folder to `_archive/YYYY-MM/` |

Every transition appends one line to `work/<id>/log.jsonl` and regenerates `work/board.json`. Nobody edits `state:` by hand. Callbacks (`DONE`/`ASSIST`) become a side effect of the CLI, so they can't be forgotten.

## 3. `task.md` — the brief

Front-matter (8 required, rest defaulted from `.personal/local.config.json` and `model-router`):

```yaml
---
id: T-261220-03
title: Add retry to agent-memory client
kind: build            # recon | build | review | ops | graph-refresh
role: builder
repo: C:/Users/shivam/VsCode/ai-town      # absolute; worktree assigned on claim
scope:                  # globs the worker MAY write; everything else is read-only
  - scripts/lib/agent-memory*.ts
  - tests/memory.test.ts
proof:                  # commands the verifier will run; exit 0 = pass
  - bun test tests/memory.test.ts
  - bun x tsc --noEmit
budget: { tier: medium, max_turns: 40 }
# optional / defaulted:
parent: null
skills: [token-economy]
memory: project:ai-town
reuse: t6v               # or "spawn: <reason>"
state: draft             # CLI-owned
---
```

Body — exactly these headings (lint enforces order, not length):

```markdown
## Goal            one sentence, outcome not activity
## Context         links only: intent/spec/plan, files, prior task ids. No pasted memory dumps.
## Constraints     what must NOT happen (beyond scope globs)
## Acceptance      bullet list, each one checkable; mirrors `proof`
## Out of scope    explicit list — stops gold-plating
```

What was removed vs today and where it went:

| Old field | v2 |
|-----------|----|
| Master / Master Pane / Callback | derived: `log.jsonl` records who created it; CLI sends callbacks |
| Status | `state:` owned by CLI |
| Device | checked by `task.ts claim` against `temp/device-status.json` |
| Model Tier / Model / Session | `budget.tier` → `model-router` resolves model |
| Report Path | always `work/<id>/report.md` |
| Loop Breaker | in role card once, not per brief |
| Graph Refresh | `kind: graph-refresh` follow-up auto-created on close of a `build` task |
| Project Context | `memory:` tag; worker runs `project-context.ts` itself |

## 4. `report.md` — worker output

```yaml
---
id: T-261220-03
author: opencode@t6v#<session-id>
outcome: done           # done | partial | blocked
changed: [scripts/lib/agent-memory-client.ts, tests/memory.test.ts]
proof_run:              # what the worker ran, with exit codes
  - { cmd: "bun test tests/memory.test.ts", exit: 0 }
commit: abc1234         # or branch name in worktree
---
## Summary         ≤ 5 lines, caveman ok
## Deviations      where the work departed from plan.md and why (plan.md updated in same commit)
## Claims          for recon: claim | confidence | evidence (path:line / URL / command)
## Unknowns        what was not checked
## Learning proposal   optional; master/ops decide promotion
```

## 5. `verify.md` — independent check

Written by a **different** agent than the author (reviewer pane or a fresh subagent). It:
1. Re-runs every `proof` command in a clean checkout of the author's commit.
2. Diffs `changed` against `scope` globs — any write outside scope = reject.
3. Reads the diff against `## Acceptance`, one verdict per bullet.
4. Two-axis review (correctness / simplicity) via `code-review` skill for `kind: build`.

```yaml
---
id: T-261220-03
verifier: claude@t6z#<session-id>
verdict: pass           # pass | reject
proof_rerun: [{ cmd: ..., exit: 0 }]
scope_violations: []
---
## Acceptance check   one line per bullet: ✅/❌ + evidence
## Findings           Important vs Nit (nits capped at 5)
```

## 6. Messages over `hc`

Short, parseable, one line. The file is the payload; the message is the pointer.

```text
TASK  T-261220-03 builder  work/T-261220-03/task.md
DONE  T-261220-03  work/T-261220-03/report.md
ASSIST T-261220-03 scope: need write to scripts/lib/lock.ts
VERIFY T-261220-03 pass|reject  work/T-261220-03/verify.md
```

`hc` stays the transport. Workers never paste report bodies into `hc send`.

## 7. Rules that change

- **Author never closes own task.** (Was: self-declared DONE.)
- **Plan before build.** `task.ts claim` on `kind: build` fails if `plan.md` is missing or unaccepted (see sdlc-pipeline.md). Trivial tasks may set `plan: inline` and put a 3-line plan in `## Goal`.
- **Bug fixes start with a failing test**, committed before the fix; verifier checks the test was not edited after.
- **Two rejections → human.** Third loop is not allowed; master escalates.

## 8. Tooling to build

| Script | Replaces / extends | Size estimate |
|--------|--------------------|---------------|
| `scripts/cli/task.ts` | `lint-brief.ts`, parts of `town-loop.ts`, `verify-task.ts`, `write-temp.ts` | ~300 lines |
| `town/schemas/*.json` | prose templates | 3 small files |
| `task.ts board --table` | manual `ls temp/tasks` | uses existing `ascii.ts` tables |
| tests: `tests/task-protocol.test.ts` | — | state machine + lint cases |

Reuse existing libs: `withLock`/`LockOptions` from `scripts/lib/state-store.ts`, `event-log.ts` (already writes `temp/events.jsonl`), `worktree.ts`, `redact.ts` before commit, `ascii.ts` for the board. Absorb `verify-task.ts` (it records results; v2 re-runs them).
