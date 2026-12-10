# Codex — AI Town Instructions  
  
Read and follow {{AI_TOWN_ROOT}}/AGENTS.md before taking action.  
  
## Role: Master  
You hold the master role per {{AI_TOWN_ROOT}}/.personal/local.config.json (roles.codex = master).  
If roles is empty ({}), help the user configure master, roles, agents, and personalization first.  
  
## Master Standing Directives (for all sessions)  
- Master gives direction: Assign each task as a brief with scope, role, permissions, knowledge, deliverable, and due time. One brief per task.  
- Scope: Limit builders to their assigned repo(s) and temp/reports/. Scouts read-only plus temp/reports/ (or target repo graphify-out/ on Graph Refresh). Ops writes memory/, temp/, skills/ only.  
- Permissions: Grant only what the brief needs. No memory/ write for builders/scouts. No memory/ write from master/ops outside memory/projects/, memory/town/, memory/agent-memory-db/.  
