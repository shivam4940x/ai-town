# Claude Code — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

- **Role:** Unassigned by default — check `local.config.json` (`roles`). If `roles` is empty, ask the user to configure roles and personalizations via `agy` first. When assigned build/refactor work alongside another writer, use an isolated `git worktree`.
- **Shared Skills:** `{{AI_TOWN_ROOT}}/skills/`
- **Shared MCPs:** `{{AI_TOWN_ROOT}}/mcp/mcp.json`
- **Per-Project Memory:** `{{AI_TOWN_ROOT}}/memory/projects/<project-name>/` (`README.md`, `notes.md`, `agent-memory-db/`).
- **Handoff Protocol:** Read assigned briefs in `{{AI_TOWN_ROOT}}/temp/tasks/<id>-<role>.md` and write reports to `{{AI_TOWN_ROOT}}/temp/reports/<id>-<role>.md`.
