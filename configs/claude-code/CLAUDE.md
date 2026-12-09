# Claude Code — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

## Boot Checklist (Mandatory Turn 0)
1. **Memory & MCP:** Call `agent-memory` `recall` (`project:<name>`) + read `memory/town/LEARNINGS.md` before non-trivial work; `store` decisions/fixes after.
2. **Token Economy:** Load `skills/token-economy/SKILL.md` (`graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first).
3. **Herdr Teamwork (`hc`):** Check `HC_TERMINAL_ID` (`$env:HC_TERMINAL_ID` in PowerShell) or `hc ls --table`; collaborate via `hc send <pane>` / `hc run --bg` (1 writer per git tree), reply `DONE`/`ASSIST` via `hc send <master>` (fallback: `temp/reports/`).
4. **Artifacts:** Write plans/tasks/reports to `temp/` (allowed in plan mode); save user replies to `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`.
5. **Native Tools:** Use native `Read`/`Edit`/`Write`/`Glob`/`Grep` tools (never PowerShell `Set-Content`/`Out-File`/`Get-Content` for files).

- **Role:** Configured in `{{AI_TOWN_ROOT}}/.personal/local.config.json` (`roles.claude`, as a string or array such as `["master", "ops"]`). If `roles` is empty (`{}`), help the user configure `master` (which can be `claude` or any other installed harness), `roles`, `agents`, and `personalization` first.
- **Parallel Writes:** If assigned `builder` or `co-lead` alongside another active writer on the same repo, work in an isolated `git worktree`.
- **Shared Skills:** `{{AI_TOWN_ROOT}}/skills/`
- **Shared MCPs:** `{{AI_TOWN_ROOT}}/mcp/mcp.json`
- **Personal Context:** `{{AI_TOWN_ROOT}}/.personal/context/personal-context.md`
- **Memory:** Markdown project facts in `{{AI_TOWN_ROOT}}/memory/projects/<project-name>/` (`README.md`, `notes.md`); shared lessons and improvements in `{{AI_TOWN_ROOT}}/memory/town/LEARNINGS.md`. One shared structured DB at `{{AI_TOWN_ROOT}}/memory/agent-memory-db/` (LanceDB via `agent-memory-mcp`); always tag `project:<name>` and never create private DBs.
- **Handoff Protocol:** Use `{{AI_TOWN_ROOT}}/temp/tasks/<id>-<role>.md` and `{{AI_TOWN_ROOT}}/temp/reports/<id>-<role>.md`.
- **Plan Mode `temp/` Exception:** Even in Claude Code plan mode (or any read-only posture), you may — and, for its own plans/reports/responses, must — write inside `{{AI_TOWN_ROOT}}/temp/` (`temp/plans/`, `temp/tasks/`, `temp/reports/`, `temp/responses/`). Plan mode restricts writes everywhere else, never `temp/`. See `AGENTS.md` guardrail 13 and `rules-and-guidelines.md` §4.13.
- **Caveman Ultra Default:** Respond in caveman ultra style by default — telegraphic fragments, facts once, code/paths/errors exact. See `AGENTS.md` guardrail 14. Override only when the user asks for normal/full/lite.
