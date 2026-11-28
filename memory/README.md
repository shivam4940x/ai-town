# Shared & Per-Project Memory

All agent memory lives in `<AI_TOWN_ROOT>/memory/`:

- **Shared / Global DB:** `<AI_TOWN_ROOT>/memory/agent-memory-db/` (cross-project conventions & general notes; always tag with `project:<name>`).
- **Per-Project Isolated Memory:** `<AI_TOWN_ROOT>/memory/projects/<project-name>/` (each user's real project folders are local and gitignored; only [`_example/`](./projects/_example/README.md) is tracked as a template)
  - `agent-memory-db/` — isolated `agent-memory-mcp` database for that project (`MEMORY_DB_PATH=<AI_TOWN_ROOT>/memory/projects/<project-name>/agent-memory-db`)
  - `notes.md` — human/agent-readable project notes & architectural decisions

## Project Template
- [`_example`](./projects/_example/README.md) — Copy this folder to `memory/projects/<your-project>/` when onboarding a new project.

## Isolation Rules
1. Never mix two projects' memories in the same DB without `project:<name>` tags.
2. For full isolation, point the project's `agent-memory` `MEMORY_DB_PATH` to `<AI_TOWN_ROOT>/memory/projects/<project-name>/agent-memory-db`.
3. When using the shared DB, every `store` call must include `project:<name>` in `tags`, and every `search` must filter by `tags: ["project:<name>"]`.

## Backup & Restore (`agent-memory-db`)

`agent-memory-db/` directories are excluded from Git because they hold binary SQLite/vector index files.

- **Backup:** Stop active MCP clients (or ensure no writes are in flight) and copy the database folder to a timestamped archive outside Git, e.g.:
  ```powershell
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  Copy-Item -Recurse "./memory/agent-memory-db" "./backups/agent-memory-db-$stamp"
  ```
- **Restore:** Stop active MCP clients and copy the backup folder back over `./memory/agent-memory-db` (or `./memory/projects/<project>/agent-memory-db`).
