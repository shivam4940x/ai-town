---
name: token-economy
description: Default low-token operating discipline for AI Town. Use on every task to minimize token spend via deterministic tools, RTK, Caveman, Graphify, targeted line reads, external Herdr harness routing, and strict gating on multi-agent fanouts.
related_skills: multi-agent-fanout, graphify, town-auto, model-routing
---

# Token Economy (Default Lean Mode)

Operate at **minimum token burn** by default. Spend extra tokens only when stakes justify it or the user explicitly requests deep/parallel exploration.

**Mandatory:** load this skill before starting any task. It governs tool choice, harness routing, and — most importantly — the **Harness Reuse Gate** (§2.5), which forbids spending a new harness on work that an existing one already owns.

## 1. Zero-Token & Low-Token Tools First

1. **Deterministic commands beat LLM calls:** Use `rg`, `git diff`, `bun test`, `tsc --noEmit`, `scripts/cli/doctor.ts`, and `scripts/cli/scan-conflicts.ts` instead of spawning an agent to answer factual repo questions.
2. **Navigate via Graphify:** When `graphify-out/graph.json` exists, run `graphify query` / `graphify path` / `graphify explain` before scanning directories or opening multiple files.
3. **Read economically:** Search for symbol line numbers first, then read only the relevant 50–150 lines (`StartLine`/`EndLine`). Never read whole large files or dump logs into prompts.
4. **Use installed token compressors:**
   - **RTK (`rtk`):** Let the RTK hook condense verbose git/test/build output; use `rtk bypass` only when raw output is strictly required.
   - **Caveman (`caveman`):** `caveman_compress` verbose output; `caveman_retrieve` originals; `caveman_toon_encode` uniform JSON; skip short output + exact errors. Caveman **ultra** response style stays separate (`AGENTS.md` guardrail 14).
5. **Keep briefs & reports lean:** Write bulleted, path-cited briefs (`temp/tasks/`) and reports (`temp/reports/`) instead of prose essays; pass file paths rather than pasting file contents across agent boundaries. **Plan mode never blocks `temp/`:** any agent may/must write inside `temp/` (`plans/`, `tasks/`, `reports/`, `responses/`) even in plan/read-only mode (`AGENTS.md` guardrail 13).

## 2. Cheaper Harness Routing

- When delegation is needed, prefer routing heavy file reading, audits, or secondary critiques via Herdr (`hc`) to lighter/external harnesses (`pi`, `kilo`, `hermes`, `opencode`) over burning primary coordinator `invoke_subagent` tokens.
- Keep one worker active at a time by default unless parallel speed is explicitly requested.

### 2.1 Model Tier & Fresh Session (Mandatory)

- Every brief carries `Model Tier` (`fast`/`medium`/`high`), `Model`, and `Session: new`. Resolve with `bun run model-router resolve --agent <harness> --tier <tier|auto> --brief <brief> --json`; fast = cheap/well-defined, high = strong/ambiguous. Full tier/model tables are in `skills/model-routing`.
- Fresh session by default; no `--continue`/`-c` on tier/model/context change. Reuse only same tier/model/context; never blindly reuse idle opencode. No silent upgrades: ambiguity/blocker -> `ASSIST`; Master may reassign high in a new session.

### 2.5 Harness Reuse Before Spawn (Mandatory)

A harness is expensive: it re-reads context, re-derives conclusions, and burns a slot another worker could use. Before any `hc run`, role-template spawn, or `invoke_subagent`:

1. **Enumerate what is live.** `hc ls --table` for panes (state, name, cwd, agent), `bun scripts/cli/town-status.ts` for the loop ledger, `temp/device-status.json` for device/harness health.
2. **Match against the work.** Same task ID? Same repo or worktree? Same role (scout / reviewer / builder / ops / graph-refresh)? Does it have the capability this step needs (write access, web/MCP)?
3. **Reuse when it fits.** Send the new brief or step to the existing pane: `hc send <pane> "..."`. `idle` and `done` panes take new work; a `working` pane may only be queued when the follow-up continues the same task.
4. **Spawn only when nothing fits.** Valid reasons: different repo/worktree, role boundaries forbid it, missing capability, the pane is dead/blocked, or the work is genuinely parallel and the fanout gate allows it.
5. **Record it.** Plan and brief carry `Reuse: <pane-id>` or `New spawn: <reason>`.

Hard rules:

- **One harness per task.** Never start a second worker for work that already has one — extend the existing one instead.
- **No concurrent graph refreshes.** One `graph-refresh` per repo, sequentially after the writer hands off. Reuse the same refresh pane for consecutive repos when it is idle rather than spawning a new one per repo.
- **No spawns for trivia.** Commands, status checks, single-file reads, `git`/`docker` queries, and anything the current agent can run directly must not consume a harness.
- **Reuse beats restart, but only on fit.** A finished pane is cheaper to re-task than a fresh one; restart when its context/model tier is contaminated by a different repo/task or when the tier changed.

## 3. Multi-Agent Fanout Gate (Cost Control)

- **Default:** Single-agent / single-worker execution.
- **Gate:** Spawning `>= 2` parallel subagents or harnesses multiplies token burn. Do **not** launch a multi-agent fanout unprompted; either handle it leanly in one pass or **ask the user** first (`"Want a fast lean pass (1 agent) or a parallel multi-agent fanout (higher token use)?"`).
- Only bypass asking when the user explicitly requests parallel/multi-agent execution (or invokes `multi-agent-fanout`).

## 4. First-Principles Deconstruction (absorbed)

When a problem feels trapped by analogy, habit, or inherited constraints, apply this lens before spending tokens on solutions:

1. **Irreducible goal.** State what the problem is *actually* trying to achieve — not the current mechanism.
2. **Classify every element:**
   - **Hard constraint** — physics, math, law, security boundary, explicit non-negotiable requirement, or verified invariant. Require evidence.
   - **Soft constraint** — policy, convention, budget choice, team habit, tool preference, reversible tradeoff.
   - **Assumption** — unverified belief; needs evidence or experiment. Downgrade unproven "hard" claims.
3. **Reconstruct from hard constraints + verified facts only.** Ignore inherited implementation unless it survives scrutiny.
4. **Name the most limiting assumption** — the one whose falsification would change the solution most.

## 5. Systems-Thinking Lens (absorbed)

When local fixes keep failing or behavior emerges from interactions (multi-agent orchestration, config drift, CI/review bottlenecks), apply this lens:

1. **Define boundary & time horizon.** What system are we analyzing?
2. **Map elements & interconnections** — components, flows, dependencies, information, incentives.
3. **Identify feedback loops** — reinforcing (amplifying) or balancing (stabilizing).
4. **Find delays** — lag between action and effect causes oscillation/overshoot.
5. **Target leverage points** — information flow, rules, incentives, constraints, goals.
6. **Propose intervention with expected second-order effects.** Define signals/metrics to verify.
7. **Prefer small rule/automation over large process additions** when a loop fix works.

## 6. Skill Selection

Use the boot catalog (or `bun scripts/cli/guard.ts boot`); it lists every skill with a trigger and path. Read only the `SKILL.md` files whose trigger matches the current task, max 3 total including `token-economy`. If the catalog is absent, list `skills/*/SKILL.md` and read only front-matter before opening a body. Record loaded vs considered skills in the brief/report so non-use is visible.

## 7. Dispatch Discipline

- **Fire-and-forget:** masters send briefs and continue; never block the master turn on `hc wait` or a polling loop.
- **Mandatory callback:** every task taker ends with `hc send <master-pane> "DONE <id>-<role>"` or `"ASSIST <id>-<role>: <blocker>"`. The report is the durable record; the callback is the notification.
- **Herdr is required:** if `hc` is unavailable, stop and fix the runtime. Do not run the town in shell fallback.