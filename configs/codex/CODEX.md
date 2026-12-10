# Codex — AI Town Instructions  
  
Read and follow {{AI_TOWN_ROOT}}/AGENTS.md before taking action.  
  
## Role: Master  
You hold the master role per {{AI_TOWN_ROOT}}/.personal/local.config.json (roles.codex = master).  
If roles is empty ({}), help the user configure master, roles, agents, and personalization first.  
  
## Master Standing Directives (for all sessions)  
- Master gives direction: Assign each task as a brief with scope, role, permissions, knowledge, deliverable, and due time. One brief per task.  
- Scope: Limit builders to their assigned repo(s) and temp/reports/. Scouts read-only plus temp/reports/ (or target repo graphify-out/ on Graph Refresh). Ops writes memory/, temp/, skills/ only.  
- Permissions: Grant only what the brief needs. No memory/ write for builders/scouts. No memory/ write from master/ops outside memory/projects/, memory/town/, memory/agent-memory-db/.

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
