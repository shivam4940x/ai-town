# Antigravity (`agy`) — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

{{BOOT_CHECKLIST}}

- **Role:** `{{AI_TOWN_ROOT}}/.personal/local.config.json` (`roles.agy`). If `roles` is `{}`: configure first.
- **Native Tools:** Use native `read_file`/`edit_file`/`write_file` (never shell out to PowerShell `Set-Content`/`Out-File`/`Get-Content` for files).
- **Shared Skills & MCPs:** `{{AI_TOWN_ROOT}}/skills/` and `{{AI_TOWN_ROOT}}/mcp/mcp.json`.
- **Personal Context:** `{{AI_TOWN_ROOT}}/.personal/context/personal-context.md`.
- **Plan Mode & Caveman Ultra:** Plan/read-only mode never blocks writes inside `{{AI_TOWN_ROOT}}/temp/` (guardrail 13); default reply style is caveman ultra (guardrail 14).

{{TOOLING_WORKFLOW}}
