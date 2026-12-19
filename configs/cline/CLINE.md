# Cline (`cline`) — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

{{BOOT_CHECKLIST}}

- **Role:** `{{AI_TOWN_ROOT}}/.personal/local.config.json` (`roles.cline`). If `roles` is `{}`: configure first.
- **Enforced hooks:** `~/.cline/hooks/PreToolUse` runs `scripts/cli/guard.ts pre-tool --format cline`. It blocks protected writes, destructive commands, and Memory Write-Gate violations. Do not disable, bypass, or replace it.
- **Native Tools:** Use native read/write/edit tools. Do not shell out to PowerShell `Set-Content`/`Out-File`/`Get-Content` for file writes.
- **Shared Skills & MCPs:** `{{AI_TOWN_ROOT}}/skills/` and `{{AI_TOWN_ROOT}}/mcp/mcp.json`.
- **Personal Context:** `{{AI_TOWN_ROOT}}/.personal/context/personal-context.md`.
- **Plan Mode & Caveman Ultra:** Plan/read-only mode never blocks writes inside `{{AI_TOWN_ROOT}}/temp/` (guardrail 13); default reply style is caveman ultra (guardrail 14).

{{TOOLING_WORKFLOW}}