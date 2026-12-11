**Tooling Workflow (Auto-Use — Default to Right Tool Without Explicit Mention):**

- **Memory:** `mcp__agent-memory__recall` + `store` (tag `project:<name>`) on every non-trivial task
- **Graphify:** `graphify query` / `path` / `explain` / `god-nodes` / `affected` before broad scans; refresh via subagent after edits
- **Herdr (`hc`):** `hc ls --table` → reuse idle/done panes via `hc send <pane>`; spawn only when none fit (log `Reuse: <pane>` or `New spawn: <reason>`)
- **Dispatch:** fire-and-forget `hc send`; mandatory worker callback via `hc send <master>` (DONE/ASSIST); Herdr required 
- **Skills:** Load `token-economy` + 1–2 matching skills (≤3 total); catalog from `bun scripts/cli/guard.ts boot` or `AGENTS.md`; EGM for design/critique gates
- **MCP:** `agent-browser` for browser, `postman` for API, `caveman` for compression
- **Browser:** `agent-browser` MCP for browsing; CLI fallback `agent-browser open` / `snapshot -i` with refs
- **Agents:** `Agent` tool for parallel research/review; `Workflow` only with explicit user opt-in
- **Artifacts:** Write plans/tasks/reports/responses under `temp/` with date-time naming
- **Token Economy:** `graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first
- **Scan Hygiene:** Exclude generated/cached folders; ask before inspecting