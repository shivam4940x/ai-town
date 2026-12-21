## Boot Checklist (Mandatory Turn 0)

1. **Memory & MCP:** Call `agent-memory` `recall` (`project:<name>`) + read `memory/town/LEARNINGS.md` before non-trivial work; `store` decisions/fixes after.
2. **Token Economy:** Load `skills/token-economy/SKILL.md` (`graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first). Skill catalog: `bun scripts/cli/guard.ts boot` or `AGENTS.md`; load only matches, max 3. Skill list: `interview`, `token-economy`, `town-auto`.
3. **Herdr Teamwork (`hc`):** Check `HC_TERMINAL_ID` (`$env:HC_TERMINAL_ID` in PowerShell) or `hc ls --table`; collaborate via `hc send <pane>` / `hc run --bg` (1 writer per git tree), reply `DONE`/`ASSIST` via `hc send <master>` (mandatory; no shell fallback). Masters fire-and-forget: no `hc wait`/polling.
4. **Artifacts:** Write plans/tasks/reports to `temp/` (allowed in plan mode); save user replies to `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`.
5. **Native Tools:** Use native file tools (never PowerShell `Set-Content`/`Out-File`/`Get-Content` for files).
6. **Dispatch:** Masters fire-and-forget (no `hc wait`/polling); task takers must reply via `hc send <master>` with DONE/ASSIST. Herdr is required.
7. **v2 task protocol:** workers receive `TASK <id> work/<id>/task.md` and drive the lifecycle with `task.ts claim|heartbeat|submit|verify|close|reject|block`; legacy v1 briefs in `temp/tasks/` are legacy, read-only.