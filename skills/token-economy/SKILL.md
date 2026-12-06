---
name: token-economy
description: Default low-token operating discipline for AI Town. Use on every task to minimize token spend via deterministic tools, RTK, Caveman, Graphify, targeted line reads, external Herdr harness routing, and strict gating on multi-agent fanouts.
related_skills: multi-agent-fanout, graphify, town-auto
---

# Token Economy (Default Lean Mode)

Operate at **minimum token burn** by default. Spend extra tokens only when stakes justify it or the user explicitly requests deep/parallel exploration.

**Mandatory:** load this skill before starting any task. It governs tool choice, harness routing, and — most importantly — the **Harness Reuse Gate** (§2.5), which forbids spending a new harness on work that an existing one already owns.

## 1. Zero-Token & Low-Token Tools First

1. **Deterministic commands beat LLM calls:** Use `rg`, `git diff`, `bun test`, `tsc --noEmit`, `scripts/doctor.ts`, and `scripts/scan-conflicts.ts` instead of spawning an agent to answer factual repo questions.
2. **Navigate via Graphify:** When `graphify-out/graph.json` exists, run `graphify query` / `graphify path` / `graphify explain` before scanning directories or opening multiple files.
3. **Read economically:** Search for symbol line numbers first, then read only the relevant 50–150 lines (`StartLine`/`EndLine`). Never read whole large files or dump logs into prompts.
4. **Use installed token compressors:**
   - **RTK (`rtk`):** Let the RTK hook condense verbose git/test/build output; use `rtk bypass` only when raw output is strictly required.
   - **Caveman (`caveman`):** Activate/use concise compression for verbose text/context when appropriate and compatible with clarity. Default agent response style is caveman **ultra** (telegraphic, facts once, code/paths/errors exact — `AGENTS.md` guardrail 14); compression (`think.mode`) is separate and unaffected.
5. **Keep briefs & reports lean:** Write bulleted, path-cited briefs (`temp/tasks/`) and reports (`temp/reports/`) instead of prose essays; pass file paths rather than pasting file contents across agent boundaries. **Plan mode never blocks `temp/`:** any agent may/must write inside `temp/` (`plans/`, `tasks/`, `reports/`, `responses/`) even in plan/read-only mode (`AGENTS.md` guardrail 13).

## 2. Cheaper Harness Routing

- When delegation is needed, prefer routing heavy file reading, audits, or secondary critiques via Herdr (`hc`) to lighter/external harnesses (`pi`, `kilo`, `hermes`, `opencode`) over burning primary coordinator `invoke_subagent` tokens.
- Keep one worker active at a time by default unless parallel speed is explicitly requested.

### 2.5 Harness Reuse Before Spawn (Mandatory)

A harness is expensive: it re-reads context, re-derives conclusions, and burns a slot another worker could use. Before any `hc run`, role-template spawn, or `invoke_subagent`:

1. **Enumerate what is live.** `hc ls --table` for panes (state, name, cwd, agent), `bun scripts/town-status.ts` for the loop ledger, `temp/device-status.json` for device/harness health.
2. **Match against the work.** Same task ID? Same repo or worktree? Same role (scout / reviewer / builder / ops / graph-refresh)? Does it have the capability this step needs (write access, web/MCP)?
3. **Reuse when it fits.** Send the new brief or step to the existing pane: `hc send <pane> "..."`. `idle` and `done` panes take new work; a `working` pane may only be queued when the follow-up continues the same task.
4. **Spawn only when nothing fits.** Valid reasons: different repo/worktree, role boundaries forbid it, missing capability, the pane is dead/blocked, or the work is genuinely parallel and the fanout gate allows it.
5. **Record it.** Plan and brief carry `Reuse: <pane-id>` or `New spawn: <reason>`.

Hard rules:

- **One harness per task.** Never start a second worker for work that already has one — extend the existing one instead.
- **No concurrent graph refreshes.** One `graph-refresh` per repo, sequentially after the writer hands off. Reuse the same refresh pane for consecutive repos when it is idle rather than spawning a new one per repo.
- **No spawns for trivia.** Commands, status checks, single-file reads, `git`/`docker` queries, and anything the current agent can run directly must not consume a harness.
- **Reuse beats restart.** A finished pane is cheaper to re-task than a fresh one; only restart when its context is contaminated by a different repo or task.

## 3. Multi-Agent Fanout Gate (Cost Control)

- **Default:** Single-agent / single-worker execution.
- **Gate:** Spawning `>= 2` parallel subagents or harnesses multiplies token burn. Do **not** launch a multi-agent fanout unprompted; either handle it leanly in one pass or **ask the user** first (`"Want a fast lean pass (1 agent) or a parallel multi-agent fanout (higher token use)?"`).
- Only bypass asking when the user explicitly requests parallel/multi-agent execution (or invokes `multi-agent-fanout`).
