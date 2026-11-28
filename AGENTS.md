# ai-town — Multi-Agent Orchestration Hub

This directory (`<AI_TOWN_ROOT>`) is the **single unified home** for all configs, sessions, skills, MCP servers, plugins, personalizations, and shared memory used across your AI coding agents. See [`rules-and-guidelines.md`](./rules-and-guidelines.md) for the complete town charter, permissions matrix, and operational rules.

## Minimum Requirements & Agent Support

- **Minimum Required:** `hc` (Herdr), `agy` (Antigravity), and `opencode` (OpenCode), plus `node`, `git`, and `npx`.
- **Optional Agents:** `kilo`, `pi`, `hermes`, `claude` (Claude Code), and any custom agents registered in `local.config.json`.
- **Device Availability:** Always check `temp/device-status.json` (or `hc ls`) before dispatching and skip unavailable optional agents gracefully on secondary machines.

## Default Unassigned Roles & `agy` Onboarding Gate

- **No Default Roles:** Out of the box, **no agent is assigned a role** (`local.config.json` starts with `"roles": {}`).
- **Configure via `agy` First:** Whenever `local.config.json` is missing `roles` or `"roles": {}` is empty, **do not assume default roles or dispatch multi-agent work**. Direct the user to configure their setup using **`agy` (Antigravity)** before running delegated workflows.
- During setup with `agy`, guide the user to define and save into `local.config.json` (then run `node scripts/sync-configs.mjs` and `node scripts/doctor.mjs`):
  1. **Agent Roles (`roles`):** Assign roles to installed agents (e.g., Coordinator/Lead, Builder, Scout/Reviewer, Ops) — only for agents available on this device.
  2. **Agent Support (`agents`, `projectsRoot`, `extraAllowedPaths`):** Enable supported agents, project workspace paths, and optional harnesses (`kilo`, `pi`, `hermes`, `claude`).
  3. **Personalizations (`personalization`):** User preferences such as `ownerName`, `defaultBranch`, `commitStyle`, `preferredSkills` (e.g., `ponytail`, `code-review`, `impeccable`), response verbosity, and workflow notes.

## Role Boundaries (Applied Once Configured via `agy`)

Agents only assume the roles explicitly configured for them in `local.config.json`:

| Role | Typical Access Level | Responsibilities |
| :--- | :--- | :--- |
| **Coordinator / Lead** *(configured via `agy`)* | Full `<AI_TOWN_ROOT>` + global config access | Architecture, specs, task briefs, `hc` dispatch, final diff approval, and `local.config.json` management |
| **Builder (Writer)** | Scoped write/edit/shell in assigned project repos & `temp/reports/` | Implements pre-scoped briefs in assigned project repos and runs targeted tests/lint (never writes to `memory/`) |
| **Scout / Reviewer (Read-Only)** | Read-only retrieval + writes to `temp/reports/` only | Parallel codebase recon, Context7/pattern lookup, and two-axis `code-review` audits against specs |
| **Ops / Memory** *(optional)* | Scoped write access to `memory/`, `temp/`, and `skills/` | Memory distillation, skill hygiene, background triage |

## Personalizations & Agent Support

- **Personalizations (`local.config.json` → `personalization`):** Agents must respect the user's configured `defaultBranch`, `commitStyle`, `preferredSkills`, tone/verbosity, and custom `notes` when present.
- **Harness Support (`configs/` + `scripts/sync-configs.mjs`):**
  - Core configs are rendered for `opencode`, `kilo`, and `pi`; optional configs (`herdr-app`, `hermes`, `claude-code`) are synced automatically when installed and skipped cleanly when absent.
  - Shared skills live in `skills/` (linked at `.agents/skills`), shared MCP definitions in `mcp/mcp.json`, and shared plugins in `plugins/`.

## Hard Guardrails

1. **Configuration Gate:** If `roles` in `local.config.json` is empty (`{}`), prompt the user to configure roles, agent support, and personalizations using `agy` before delegating tasks.
2. **Single-Writer Rule:** Only one builder agent may edit a given Git working tree at a time. Parallel writers must use separate `git worktree` checkouts.
3. **Memory Write-Gate:** Only agents explicitly granted memory-write roles (typically Coordinator/Lead or Ops) may write to `agent-memory-mcp` or `memory/projects/<name>/notes.md`. Builders and Scouts are read-only on `memory/`.
4. **Handoff Protocol:** All delegated work uses numbered Markdown briefs in `temp/tasks/<id>-<role>.md` and writes results to `temp/reports/<id>-<role>.md`.
5. **Output & Side-Panel Delivery:** Always save final output responses/commands inside `temp/responses/` and also send/display them in the panel just beside the current one (`hc ls` / `hc send`) so they are easy to copy.
6. **Device Availability Check:** Before dispatching, check `temp/device-status.json` (or `hc ls`) and skip unavailable agents gracefully on secondary machines.

## Resource Layout (`<AI_TOWN_ROOT>`)

- `AGENTS.md` — Shared orchestration rules, `agy` onboarding gate, personalizations, and role boundaries
- `.env` / `.env.example` — Local `AI_TOWN_ROOT` and optional environment variables (`.env` is gitignored)
- `local.config.json` / `local.config.example.json` — Device-local paths, agent roles, agent support, and personalizations (`local.config.json` is gitignored)
- `configs/` — Portable harness config templates (`opencode/`, `kilo/`, `pi/`, `antigravity/`, `hermes/`, `herdr/`, `claude-code/`)
- `sessions/` — Session transcripts, state, and handoffs
- `skills/` — Shared skills for all harnesses
- `mcp/` — Shared MCP server definitions (`mcp.json`)
- `plugins/` — Shared plugins and extensions
- `memory/` — Shared retrieved data, notes, and per-project memory (`memory/projects/<project>/`, gitignored except `_example/`)
- `scripts/` — Setup, sync, and diagnostic scripts (`bootstrap.mjs`, `doctor.mjs`, `sync-configs.mjs`, `common.mjs`)
- `temp/` — Ephemeral task briefs (`tasks/`), agent reports (`reports/`), saved responses (`responses/`), and `device-status.json` (gitignored)

## Per-Project Memory Rules

- Every project's memory lives in `memory/projects/<project-name>/` (`agent-memory-db/` + `notes.md`) so multiple projects never conflict.
- When using `agent-memory` in a shared DB, always include `project:<name>` in `tags` on `store` and filter by `tags: ["project:<name>"]` on `search`.
