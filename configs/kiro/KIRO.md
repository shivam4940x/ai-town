# Kiro — AI Town Instructions

Read and follow `{{AI_TOWN_ROOT}}/AGENTS.md` before taking action.

## Boot Checklist (Mandatory Turn 0)
1. **Memory & MCP:** Call `agent-memory` `recall` (`project:<name>`) + read `memory/town/LEARNINGS.md` before non-trivial work; `store` decisions/fixes after.
2. **Token Economy:** Load `skills/token-economy/SKILL.md` (`graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first).
3. **Herdr Teamwork (`hc`):** Check `HC_TERMINAL_ID` (`$env:HC_TERMINAL_ID` in PowerShell) or `hc ls --table`; collaborate via `hc send <pane>` / `hc run --bg` (1 writer per git tree), reply `DONE`/`ASSIST` via `hc send <master>` (fallback: `temp/reports/`).
4. **Artifacts:** Write plans/tasks/reports to `temp/` (allowed in plan mode); save user replies to `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`.
5. **Native Tools:** Use native file tools (never PowerShell `Set-Content`/`Out-File`/`Get-Content` for files).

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

## Tooling Workflow (Auto-Use — Default to Right Tool Without Explicit Mention)
- **Memory:** `mcp__agent-memory__recall` + `store` (tag `project:<name>`) on every non-trivial task
- **Graphify:** `graphify query` / `path` / `explain` / `god-nodes` / `affected` before broad scans; refresh via subagent after edits
- **Herdr (`hc`):** `hc ls --table` → reuse idle/done panes via `hc send <pane>`; spawn only when none fit (log `Reuse: <pane>` or `New spawn: <reason>`) 
- **Skills:** Load `token-economy` + 1–2 matching skills (≤3 total); EGM for design/critique gates
- **MCP:** `playwright` for browser, `postman` for API, `caveman` for compression
- **Agents:** `Agent` tool for parallel research/review; `Workflow` only with explicit user opt-in
- **Artifacts:** Write plans/tasks/reports/responses under `temp/` with date-time naming
- **Token Economy:** `graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first
- **Scan Hygiene:** Exclude generated/cached folders; ask before inspecting
