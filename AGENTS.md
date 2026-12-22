# ai-town — Multi-Agent Orchestration Hub

This directory (`<AI_TOWN_ROOT>`) holds the configs, skills, MCP servers, plugins, personalizations, and shared memory for your AI coding agents. Supported harnesses: `agy` (Antigravity), `opencode`, `kilo`, `pi`, `hermes`, `claude` (Claude Code), `kiro`, `cline`, `codex`.

## Start here
1. **Boot:** Follow [`town/BOOT.md`](town/BOOT.md) at turn 0.
2. **Rules:** [`town/RULES.md`](town/RULES.md) is the only guardrail list. Each rule lives there once.
3. **Role:** Read your card in `town/roles/<role>.md`. Roles come from `.personal/local.config.json`.
4. **Work:** Each work item lives in `work/<id>/`. Drive it with `bun scripts/cli/task.ts`.
5. **Words:** [`town/glossary.md`](town/glossary.md) defines town terms.

## Layout
- `town/` — boot, rules, role cards, schemas, templates, glossary.
- `work/` — work items (`task.md`, `report.md`, `verify.md`, `log.jsonl`).
- `configs/` — harness config templates; `scripts/cli/sync-configs.ts` renders them by role.
- `skills/` — shared skills (linked at `.agents/skills`); `plugins/` — guardrails and EGM skills; `mcp/mcp.json` — shared MCP servers.
- `memory/` — project facts (`memory/projects/<p>/`), town lessons (`memory/town/LEARNINGS.md`), shared DB (`memory/agent-memory-db/`).
- `scripts/` — CLIs: `bootstrap`, `doctor`, `sync-configs`, `task`, `guard`, `worktree`, `learning`, `manifest`.
- `evals/` — town behavior evals; `docs/` — design notes and ADRs.
- `sessions/` — session transcripts and handoffs.
- `temp/` - ephemeral scratch: `temp/<project>/<type>/dd-mm-yyyy/hh-mm-ss-<title>.md` (git-ignored).
- `.personal/` — machine-local `local.config.json`, `profile.md` (see `town/templates/profile.md`), `context/personal-context.md` (git-ignored).
- `.env` — local `AI_TOWN_ROOT` (git-ignored; see `.env.example`).

## Health
- Setup or repair: `bun scripts/cli/bootstrap.ts` (`--master <harness>`, `--configure`).
- Config drift: `bun scripts/cli/sync-configs.ts --check`.
- Device and role status: `bun scripts/cli/doctor.ts`. Boot cost: `bun scripts/cli/doctor.ts boot-tokens`.
