# Claude Code — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

- **Role:** Configured in `{{AI_TOWN_ROOT}}/local.config.json` (`roles.claude`). If `roles` is empty (`{}`), help the user configure `master` (which can be `claude` or any other installed harness), `roles`, `agents`, and `personalization` first.
- **Parallel Writes:** If assigned `builder` or `co-lead` alongside another active writer on the same repo, work in an isolated `git worktree`.
- **Shared Skills:** `{{AI_TOWN_ROOT}}/skills/`
- **Shared MCPs:** `{{AI_TOWN_ROOT}}/mcp/mcp.json`
- **Personal Context:** `{{AI_TOWN_ROOT}}/temp/context/personal-context.md`
- **Per-Project Memory:** `{{AI_TOWN_ROOT}}/memory/projects/<project-name>/` (`README.md`, `notes.md`, `agent-memory-db/`).
- **Handoff Protocol:** Use `{{AI_TOWN_ROOT}}/temp/tasks/<id>-<role>.md` and `{{AI_TOWN_ROOT}}/temp/reports/<id>-<role>.md`.
