# ai-town - Multi-Agent Orchestration Hub

`<AI_TOWN_ROOT>` holds shared configs, skills, MCP, plugins, memory, and work state for supported harnesses (`agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude`, `kiro`, `cline`, `codex`).

## Start here
1. Boot: [`town/BOOT.md`](town/BOOT.md).
2. Rules: [`town/RULES.md`](town/RULES.md) (single source).
3. Role card: `town/roles/<role>.md` (roles from `.personal/local.config.json`).
4. Work: `work/<id>/` via `bun scripts/cli/task.ts`.
5. Terms: [`town/glossary.md`](town/glossary.md).

## Layout
- `town/` boot/rules/roles/schemas/templates/glossary. `work/` task artifacts.
- `configs/` harness templates (rendered by `scripts/cli/sync-configs.ts`). `skills/` shared; `plugins/` guardrails/EGM; `mcp/mcp.json` MCP.
- `memory/` project facts (`memory/projects/<p>/`), lessons (`memory/town/LEARNINGS.md`), shared DB (`memory/agent-memory-db/`).
- `scripts/` CLIs (`bootstrap`, `doctor`, `sync-configs`, `task`, `guard`, `worktree`, `learning`, `manifest`). `evals/` behavior evals. `docs/` design/reference.
- `sessions/` transcripts (git-ignored). `temp/<project>/<type>/dd-mm-yyyy/hh-mm-ss-<title>.md` scratch (git-ignored).
- `.personal/` local config/profile/context (git-ignored). `.env` local root (git-ignored).

## Health
`bun scripts/cli/bootstrap.ts` (setup) | `bun scripts/cli/sync-configs.ts --check` (drift) | `bun scripts/cli/doctor.ts` (status) | `bun scripts/cli/doctor.ts boot-tokens` (boot cost).
