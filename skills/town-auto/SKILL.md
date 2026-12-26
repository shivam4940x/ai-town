---
name: town-auto
description: End-to-end autonomous execution loop for AI Town Master. Analyzes tasks, recalls project/town memory, builds a wave plan, dispatches subagents and Herdr harness templates, resolves worker problem-loops (ASSIST protocol with circuit breaker), verifies outputs, refreshes Graphify, and persists verified learnings.
related_skills: token-economy, multi-agent-fanout, town-dispatch, herdr-master, model-routing, self-learning, graphify
---

# Town Auto (Autonomous Execution Loop)

When the user gives a task to the configured **`master`**, run end-to-end in auto mode while honoring **`skills/token-economy/SKILL.md`**—only pausing for the user on genuine material ambiguity, multi-agent fanout consent (when parallelizing >=2 agents unprompted), destructive Git operations, secrets, or Scan Hygiene directory access.

## Phase 0 — Preflight & Context Recall

1. Verify `roles` in `.personal/local.config.json` (and `temp/device-status.json` + `hc ls` + `hc templates`).
2. Recall relevant knowledge before planning:
   - Project task: `bun scripts/cli/project-context.ts --project <name> --strict-freshness` + `agent-memory` `recall` (`tags: ["project:<name>"]`).
   - Town lessons: check `memory/town/LEARNINGS.md` (or `bun scripts/cli/memory-graph.ts query "<topic>"`).
   - Codebase map: if `<repo>/graphify-out/graph.json` exists, query via `graphify`.
3. **Direct vs. Orchestrated:** If the task is trivial (<30 lines in 1-2 known files with zero ambiguity), execute and verify directly. Otherwise, run Phases 1-4.

## Phase 1 — Analyze & Plan

1. Allocate a sequential task ID: `bun scripts/cli/town-loop.ts next-id`.
2. Decompose into waves respecting the **Single-Writer Rule** (separate `git worktree` for parallel writers) and the **Token Economy Fanout Gate**:
   - **Reuse check first (§4.12):** run `hc ls --table` + `bun scripts/cli/town-status.ts` and map each planned wave to an existing pane. Prefer re-tasking an idle/`done` pane over spawning; record `Reuse: <pane-id>` or `New spawn: <reason>` in the plan. Never plan a second worker for a task that already has one.
   - **Default (Lean):** Run 1 external `hc` harness worker at a time (`pi`/`kilo`/`opencode`) or work directly when small.
   - **Parallel Fanout (Only if requested or user-approved):** Invoke `skills/multi-agent-fanout/SKILL.md` for parallel `scout` / `egm-*` / worktree `builder` waves.
   - **Wave 1 (Recon):** Read-only `scout` pane (or `research` subagent if web/MCP needed) when unknown territory.
   - **Wave 1b (Optional Design Gate):** For risky/architectural tasks, run a single `egm-lite` / `egm-zoom-out` check (or full fanout if approved).
   - **Wave 2 (Build):** Scoped `builder` brief(s) with exact target paths, constraints, and acceptance criteria.
   - **Wave 3 (Verify & Refresh):** Deterministic tests/typecheck/lint, `reviewer` two-axis check, and sequential `graph-refresh` scout.
3. Save the plan inside `temp/plans/<id>-plan.md` (never create a top-level `plans/` directory) and log `plan_created` via `bun lib/event-log.ts --append --type plan_created --actor master --state ok --detail "..."`.

## Phase 2 — Dispatch & Supervise

1. Write numbered briefs to `temp/tasks/<id>-<role>.md` (always include `Master Pane: $HC_TERMINAL_ID`, `Report Path`, `Max Retries: 2 before ASSIST`) and validate with `bun scripts/cli/lint-brief.ts temp/tasks/<id>-<role>.md`.
2. For parallel or isolated edits, create a dedicated worktree first via `bun scripts/cli/worktree.ts create --id <id> --role <role> --repo <repo>`.
3. Register each worker in the loop ledger:
   ```sh
   bun scripts/cli/town-loop.ts start --id <id> --role <role> --harness <harness> --pane <name> --goal "<short goal>" [--worktree <path>]
   ```
4. Choose harness/model/tier before spawn: `bun scripts/cli/model-router.ts resolve --agent <harness> --tier <fast|medium|high|auto> --brief <brief> --json`. Reuse a pane only when it is the same task/repo/role, same tier/model, and context is within budget; otherwise `hc run` a new worker with the model and a fresh session. Do not use bare `opencode --auto` for scoped writes. (Windows direct argv examples: `pi --tools read,bash,grep,find,ls --model <id>`, `opencode run --model <id> --auto`, `kilo run --model <id> --auto`; or use `hc` templates where `sh` is available):
   ```sh
   bun scripts/cli/model-router.ts resolve --agent opencode --tier fast --brief <brief> --hc --name <worker> --cwd <repo-or-worktree>
   # prints: hc run --bg --name <worker> --cwd ... opencode run --model <fast-model> --auto ...
   hc send <worker> "Read <brief>, execute within your role, write report (with ## Verification) to <report>, record verification via bun scripts/cli/verify-task.ts --id <id> --record ..., and notify Master ($HC_TERMINAL_ID) via hc send with DONE or ASSIST."
   ```
   (Use `invoke_subagent` / `run_workflow` only for in-process Goldfish or read-only research when web/MCP is required and fanout rules allow.)
5. Dispatch fire-and-forget (never block on `hc wait` or `--timeout`). Track task lifecycle via `task.ts` status enum (`ready` → `claimed` → `submitted` → `verifying` → `closed|blocked`), `DONE`/`ASSIST` callbacks, and `<hc>` notifications. Run `bun scripts/cli/town-loop.ts reconcile` only if a pane disappears or stalls.

## Phase 3 — Problem-Loop & Assistance Protocol (`ASSIST`)

Workers follow the **2-Strike Loop-Breaker**: self-heal an obvious missing parent directory/temp path once and retry once (not a strike); after 2 consecutive failed attempts on the same blocker, or immediately on missing permissions/spec contradictions, stop. Ask a peer pane first for technical/context help; use Master for permissions/scope. Then write `## Assistance Request` to `temp/reports/<id>-<role>.md` and send `ASSIST <id>-<role>: <blocker>` to Master.

When Master receives `ASSIST`, or sees `blocked` / `error` in `hc ls`:
1. Record the escalation and check the circuit breaker:
   ```sh
   bun scripts/cli/town-loop.ts assist --id <id> --reason "<one-line blocker>"
   ```
   - Exit code `2` (`circuitBreakerTripped: true`, `interventions > 2`): **stop auto-retrying** that subtask. Save partial state, and escalate cleanly to the human user (or re-scope if safe).
2. Read `temp/reports/<id>-<role>.md` and `hc read --lines 80 <worker>`.
3. Diagnose root cause (`diagnosing-bugs` / `science` / `context7` / a fresh `scout` or `egm-inventive-catalyst`), then apply the lightest fix:
   - **Clarify / Unblock in-place:** `hc send <worker> "<specific fix/context>"`
   - **Escalate harness / Split task:** Kill/park the looping worker (`hc kill <worker>; hc rm <worker>`), split the task smaller, or reassign to a stronger harness (`opencode`/`claude`).
   - **Record resolution:** `bun scripts/cli/town-loop.ts resolve --id <id> --note "<what unblocked it>"`.

## Phase 4 — Verify, Refresh Graph, Learn & Close

1. Run final deterministic checks (`test`, `typecheck`, `lint`, `bun scripts/cli/sync-configs.ts --check`, `bun scripts/cli/scan-conflicts.ts --json`).
2. Dispatch sequential `graph-refresh` scout if repo source/docs changed — reuse an idle refresh pane rather than spawning a new one, and never run two refreshes for the same repo at once; record `--graph-refreshed` via `bun scripts/cli/verify-task.ts --id <id> --record --graph-refreshed`.
3. Mark tasks complete (`bun scripts/cli/town-loop.ts complete --id <id> --state done`, or `--direct` for trivial direct edits), clean up temporary child panes (`hc kill <t>; hc rm <t>`), and inspect metrics via `bun scripts/cli/town-status.ts`.
4. Harvest worker learnings (`bun scripts/cli/learning.ts review`), promote verified lessons as `master`/`ops`, and save the final user-facing summary under `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`.
