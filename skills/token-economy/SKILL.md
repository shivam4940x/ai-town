---
name: token-economy
description: Default low-token operating discipline for AI Town. Use on every task to minimize token spend via deterministic tools, RTK, Caveman, Graphify, targeted line reads, external Herdr harness routing, and strict gating on multi-agent fanouts.
related_skills: multi-agent-fanout, graphify, town-auto, model-routing
---

# Token Economy (Lean Core)

Operate at **minimum token burn** by default. Full reference tables and checklists: [references/details.md](references/details.md).

## Core Rules
1. **Deterministic tools first:** Use `rg`, `git diff`, `bun test`, `tsc --noEmit`, `doctor.ts`, and `scan-conflicts.ts` before spawning any agent.
2. **Graphify first:** If `graphify-out/graph.json` exists, run `graphify query|path|explain` before scanning dirs.
3. **Targeted reads:** Search line numbers first; read only needed 50–150 line ranges.
4. **Compressors:** Use `rtk` (default hook) and `caveman` (`caveman_compress`, `caveman_toon_encode`; skip short/exact errors). Follow caveman ultra (`town/RULES.md` #14).
5. **Lean artifacts:** Cite paths, never paste full files. Plan mode allows `temp/` writes (`town/RULES.md` #13).
6. **Harness reuse & routing:** Check `hc ls --table` + `town-status.ts` before spawning; reuse idle/done matching panes (`Reuse: <pane>` or `New spawn: <reason>`). Route heavy reads/audits to `pi`/`kilo`/`hermes`/`opencode`. Resolve tier via `bun run model-router resolve`.
7. **Fanout gate:** Single worker by default; never launch `>= 2` parallel agents without explicit user consent.
8. **Dispatch:** Fire-and-forget (`hc send`); workers end with `DONE <id>-<role>` or `ASSIST <id>-<role>: <blocker>`. Max 3 skills per task (from `guard.ts boot`).
