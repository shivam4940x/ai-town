---
name: token-economy
description: Default low-token operating discipline for AI Town. Use on every task to minimize token spend via deterministic tools, RTK, Caveman, Graphify, targeted line reads, external Herdr harness routing, and strict gating on multi-agent fanouts.
related_skills: multi-agent-fanout, graphify, town-auto
---

# Token Economy (Default Lean Mode)

Operate at **minimum token burn** by default. Spend extra tokens only when stakes justify it or the user explicitly requests deep/parallel exploration.

## 1. Zero-Token & Low-Token Tools First

1. **Deterministic commands beat LLM calls:** Use `rg`, `git diff`, `bun test`, `tsc --noEmit`, `scripts/doctor.ts`, and `scripts/scan-conflicts.ts` instead of spawning an agent to answer factual repo questions.
2. **Navigate via Graphify:** When `graphify-out/graph.json` exists, run `graphify query` / `graphify path` / `graphify explain` before scanning directories or opening multiple files.
3. **Read economically:** Search for symbol line numbers first, then read only the relevant 50–150 lines (`StartLine`/`EndLine`). Never read whole large files or dump logs into prompts.
4. **Use installed token compressors:**
   - **RTK (`rtk`):** Let the RTK hook condense verbose git/test/build output; use `rtk bypass` only when raw output is strictly required.
   - **Caveman (`caveman`):** Activate/use concise compression for verbose text/context when appropriate and compatible with clarity.
5. **Keep briefs & reports lean:** Write bulleted, path-cited briefs (`temp/tasks/`) and reports (`temp/reports/`) instead of prose essays; pass file paths rather than pasting file contents across agent boundaries.

## 2. Cheaper Harness Routing

- When delegation is needed, prefer routing heavy file reading, audits, or secondary critiques via Herdr (`hc`) to lighter/external harnesses (`pi`, `kilo`, `hermes`, `opencode`) over burning primary coordinator `invoke_subagent` tokens.
- Keep one worker active at a time by default unless parallel speed is explicitly requested.

## 3. Multi-Agent Fanout Gate (Cost Control)

- **Default:** Single-agent / single-worker execution.
- **Gate:** Spawning `>= 2` parallel subagents or harnesses multiplies token burn. Do **not** launch a multi-agent fanout unprompted; either handle it leanly in one pass or **ask the user** first (`"Want a fast lean pass (1 agent) or a parallel multi-agent fanout (higher token use)?"`).
- Only bypass asking when the user explicitly requests parallel/multi-agent execution (or invokes `multi-agent-fanout`).
