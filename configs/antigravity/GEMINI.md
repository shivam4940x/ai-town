# Antigravity (`agy`) — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

## Boot Checklist (Mandatory Turn 0)
1. **Memory & MCP:** Call `agent-memory` `recall` (`project:<name>`) + read `memory/town/LEARNINGS.md` before non-trivial work; `store` decisions/fixes after.
2. **Token Economy:** Load `skills/token-economy/SKILL.md` (`graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first).
3. **Herdr Teamwork (`hc`):** Check `HC_TERMINAL_ID` (`$env:HC_TERMINAL_ID` in PowerShell) or `hc ls --table`; delegate via `hc send <pane>` / `hc run --bg` (1 writer per git tree), reply `DONE`/`ASSIST` via `hc send <master>` (fallback: `temp/reports/`).
4. **Artifacts:** Write plans/tasks/reports to `temp/` (allowed in plan mode); save user replies to `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`.

- **Role:** `{{AI_TOWN_ROOT}}/.personal/local.config.json` (`roles.agy`). If `roles` is `{}`: configure first.
- **Native Tools:** Use native `read_file`/`edit_file`/`write_file` (never shell out to PowerShell `Set-Content`/`Out-File`/`Get-Content` for files).
- **Shared Skills & MCPs:** `{{AI_TOWN_ROOT}}/skills/` and `{{AI_TOWN_ROOT}}/mcp/mcp.json`.
- **Personal Context:** `{{AI_TOWN_ROOT}}/.personal/context/personal-context.md`.
- **Plan Mode & Caveman Ultra:** Plan/read-only mode never blocks writes inside `{{AI_TOWN_ROOT}}/temp/` (guardrail 13); default reply style is caveman ultra (guardrail 14).
- **Graph-First:** When `graphify-out/graph.json` exists, query it (`graphify query`/`path`/`explain`) before manual file searches (`AGENTS.md` guardrail 11).
