# Kiro — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

{{BOOT_CHECKLIST}}

- **Role:** `{{AI_TOWN_ROOT}}/.personal/local.config.json` (`roles.kiro`). If `roles` is `{}`: configure first.
- **Parallel Writes:** If assigned `builder` or `co-lead` alongside another active writer on the same repo, work in an isolated `git worktree`.
- **Shared Skills:** `{{AI_TOWN_ROOT}}/skills/`
- **Shared MCPs:** `{{AI_TOWN_ROOT}}/mcp/mcp.json`
- **Personal Context:** `{{AI_TOWN_ROOT}}/.personal/context/personal-context.md`
- **Memory:** Facts in `{{AI_TOWN_ROOT}}/memory/projects/<name>/`; lessons in `memory/town/LEARNINGS.md`; shared DB in `memory/agent-memory-db/` (tag `project:<name>`, no private DBs).
- **Handoff Protocol:** Use `{{AI_TOWN_ROOT}}/temp/tasks/<id>-<role>.md` and `{{AI_TOWN_ROOT}}/temp/reports/<id>-<role>.md`.
- **Plan Mode `temp/` Exception:** Plan/read-only mode never blocks writes inside `{{AI_TOWN_ROOT}}/temp/` (`AGENTS.md` guardrail 13).
- **Caveman Ultra:** Default reply & `temp/reports/` style (`AGENTS.md` guardrail 14); override only on user request.
- **Herdr Pipe Fallback:** If `hc send`/`hc ls` fail with `os error 5` in sandbox, write `ASSIST <id>-kiro: <blocker>` to `temp/reports/<id>-kiro-assist.md`.
- **Graphify-First & Reports:** Query `graphify-out/graph.json` before broad file reads; write `temp/reports/` in caveman ultra.

{{TOOLING_WORKFLOW}}
