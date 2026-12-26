---
name: multi-agent-fanout
description: Parallel multi-agent and multi-harness fanout skill for broad research, reverse-engineering, adversarial design critiques, and independent worktree builds. High token cost — ONLY run when the user explicitly requests multi-agent/parallel work or confirms after being asked.
related_skills: token-economy, town-dispatch, town-auto, herdr-master
---

# Multi-Agent Fanout (Gated High-Bandwidth Mode)

Use this skill when a problem genuinely benefits from multiple independent lenses in parallel (e.g., multi-repo reverse engineering, adversarial architecture review, or parallel `git worktree` implementation).

## 1. Mandatory Cost & Consent Gate

Because parallel agents multiply token consumption:
- **Never trigger unprompted** on routine or single-owner tasks.
- Unless the user explicitly asked for subagents/parallelism/fanout, **ask first** with a clear choice:
  - **Option A (Lean):** Single-agent / single-worker sequential pass (low tokens).
  - **Option B (Fanout):** Parallel multi-harness/subagent wave + synthesis (faster & broader, higher tokens).

## 2. Harness-First Fanout Pattern (Save Primary Tokens)

1. **Prefer external `hc` harnesses for heavy lifting — and reuse the ones already running:**
   - **Reuse check (§4.12) before any fanout:** `hc ls --table`; re-task idle/`done` panes first. Fanout adds workers, it never duplicates an existing one — if a task already has a harness, extend it instead of adding a parallel copy.
   - Route heavy codebase reading/audits to `kilo` / `pi` / `opencode` via `hc run --bg` (writing reports to `temp/reports/<id>-<role>.md`) instead of spawning expensive `invoke_subagent` loops on the primary model.
   - Reserve primary `invoke_subagent` (e.g., `research`, `egm-*`) for tasks requiring native MCP/web access or isolated in-process Goldfish critique.
2. **Split cleanly without overlap:** Give each worker a disjoint scope, exact output path (`temp/reports/<id>-<role>.md`), literal Master pane ID (`$HC_TERMINAL_ID`), and the **2-Strike Loop-Breaker (`ASSIST`)**.
3. **Parallel writes require separate `git worktree`s** (Single-Writer Rule).
4. **Fire-and-forget (no `hc wait`):** Dispatch via `task.ts` (`ready`) + `hc run --bg` / `hc send`, then continue or yield for reactive `<hc>` notifications and `DONE`/`ASSIST` callbacks—never block on `hc wait`, `--timeout`, or polling loops.
5. **Synthesize & clean up:** Dedupe claims into one concise digest/proposal, kill and remove temporary `hc` panes (`hc kill <t>; hc rm <t>`), and persist only durable verified learnings.
