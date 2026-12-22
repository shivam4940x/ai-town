# Cline (`cline`) — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

{{BOOT_CHECKLIST}}

- **Role:** `roles.cline` in `{{AI_TOWN_ROOT}}/.personal/local.config.json`. If `roles` is `{}`, run the configuration gate first.
- **Enforced hooks:** `~/.cline/hooks/PreToolUse` runs `scripts/cli/guard.ts pre-tool --format cline`. It blocks protected writes, destructive commands, and Memory Write-Gate violations. Do not disable, bypass, or replace it.

{{TOOLING_WORKFLOW}}
