# ai-town — Multi-Agent Orchestration Hub

This directory (`<AI_TOWN_ROOT>`) holds all configs, sessions, skills, MCP servers, plugins, personalizations, and shared memory for your AI coding agents. See [`rules-and-guidelines.md`](./rules-and-guidelines.md) for the complete town charter, permissions matrix, and operational rules.

## Boot Checklist (Mandatory Turn 0)

1. **Memory & MCP:** Call `agent-memory` `recall` (`project:<name>`) + read `memory/town/LEARNINGS.md` before non-trivial work; `store` decisions/fixes after.
2. **Token Economy:** Load `skills/token-economy/SKILL.md` (`graphify`-first, targeted reads, `rtk`, caveman ultra, reuse-first).
3. **Herdr Teamwork (`hc`):** You are part of a team. Run `hc ls --table` + `hc templates`, collaborate/delegate with peers via `hc send <pane>` / `hc run --bg` (1 writer per git tree), and `ASSIST` if blocked.
4. **Artifacts:** Write plans/tasks/reports to `temp/` (allowed in plan mode); save user replies to `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`.

## Minimum Requirements & Supported Harnesses

- **Core Infrastructure:** `bun`, `hc` (Herdr), `node`, `git`, and `npx`.
- **Supported Harnesses:** `agy` (Antigravity), `opencode` (OpenCode), `kilo` (Kilo), `pi` (Pi), `hermes` (Hermes), `claude` (Claude Code), and `kiro` (Kiro).
- **No Mandatory Agent:** You need at least one installed harness to act as **Master** (Coordinator/Lead). Install other harnesses only for the roles you want.
- **Device Availability:** Check `temp/device-status.json` or `hc ls` before you dispatch work. Skip unavailable harnesses on secondary machines.

## Default Unassigned Roles & Onboarding Gate

- **No Default Roles:** `.personal/local.config.json` starts with `"roles": {}`. No harness holds a default role.
- **Configure First:** When `.personal/local.config.json` misses `roles` or has `"roles": {}`, do not assume default roles or dispatch multi-agent work. Guide the user (or run `bun scripts/bootstrap.ts --configure`) to set `.personal/local.config.json`:
  1. **Master & Agent Roles (`roles`):** Pick at least one installed harness as `master` (e.g. `claude`, `opencode`, `agy`, `kilo`, `pi`, or `hermes`). Assign `builder`, `scout`, `ops`, or `co-lead` to other installed harnesses. Single roles (`"builder"`) and multi-roles (`["master", "builder"]` or `"builder,scout"`) work. Multi-role harnesses get the union of their role permissions.
  2. **Harness Support (`agents`, `projectsRoot`, `extraAllowedPaths`):** Enable active harnesses, project workspace paths, and extra repo directories.
  3. **Personalizations (`personalization`):** Set `ownerName`, `defaultBranch`, `commitStyle`, `preferredSkills`, verbosity, and `notes`.
  4. **Sync & Check:** Run `bun scripts/sync-configs.ts` and `bun scripts/doctor.ts` to apply role permissions to each harness.

## Role Boundaries (Applied Once Configured)

Harnesses act only within the roles set in `.personal/local.config.json`:

| Role | Typical Access Level | Responsibilities |
| :--- | :--- | :--- |
| **Master (`master` / Coordinator)** | Full `<AI_TOWN_ROOT>` + global config access | Assigns and reviews tasks (delegates reading/recon to `pi`/`kilo`), writes specs and briefs, dispatches via `hc`, approves final diffs, manages `.personal/local.config.json` |
| **Builder (`builder`)** | Scoped write/edit/shell in assigned repos & `temp/reports/` | Implements scoped briefs in assigned repos and runs targeted tests/lint (never writes `memory/`) |
| **Scout / Reviewer (`scout`)** | Read-only + writes to `temp/reports/` only (or target repo `graphify-out/` on Graph Refresh briefs) | Runs codebase recon, Context7/pattern lookup, two-axis `code-review` audits, and sequential graph refreshes |
| **Ops / Memory (`ops`)** | Scoped write access to `memory/`, `temp/`, and `skills/` | Distills memory, cleans skills, runs background triage |

## Personalizations & Harness Support

- **Personalizations (`.personal/local.config.json` → `personalization`):** Respect the user's `defaultBranch`, `commitStyle`, `preferredSkills`, verbosity, and `notes`.
- **Harness Sync (`configs/` + `scripts/sync-configs.ts`):** Renders configs for `opencode`, `kilo`, and `pi` by role. Syncs optional harnesses (`herdr-app`, `hermes`, `claude-code`) when installed. Shared skills live in `skills/` (linked at `.agents/skills`), MCP definitions in `mcp/mcp.json`, and plugins in `plugins/`.

## Core Skills

- **Route skills:** Load `token-economy`; add 1–2 matching skills (<=3 total); Harness Reuse Gate (`skills/token-economy/SKILL.md` §2.5).
- **`town-auto`** — Autonomous Master loop (`skills/town-auto/SKILL.md`): recalls memory, dispatches Herdr waves, runs `ASSIST` circuit breaker, checks outputs, and uses `egm-lite` / `egm-review` for risky design/critique gates.
- **`token-economy`** — Low-token discipline (`rtk`, `caveman`, `graphify`, targeted reads, `hc` routing, fanout gate) and the **Harness Reuse Gate**. Enumerate live harnesses first, reuse the owner pane, and never spawn for trivial work (`skills/token-economy/SKILL.md`).
- **`multi-agent-fanout`** — Parallel multi-harness/subagent wave pattern for broad research or adversarial critiques. Requires explicit user request or consent (`skills/multi-agent-fanout/SKILL.md`).
- **`asd-ste100`** — ASD-STE100 Simplified Technical English for agent-parsed text (`skills/asd-ste100/`). Use one meaning per word, active voice, and one instruction per sentence. Lint prose with `scripts/ste-lint.py`.
- **`herdr-master`** — Herdr (`hc`) orchestration skill (`skills/herdr-master/SKILL.md`). Read `hc --skill` and run `hc ls --table` + `hc templates` before delegating via `hc run`/`hc send`/`hc wait`.
- **`graphify`** — Query-first codebase map (`graphify-out/graph.json`). Run `graphify query`, `graphify path`, or `graphify explain` before broad scans. Dispatch a subagent for Graph Refresh builds/updates. Never mention Graphify in project docs or user-facing files (`skills/graphify/SKILL.md`).

## Hard Guardrails

1. **Configuration Gate:** If `roles` in `.personal/local.config.json` is `{}` or missing, ask the user to set `master`, roles, harnesses, and personalizations before you delegate tasks.
2. **Single-Writer Rule:** Allow only one writer per Git working tree at a time. Run parallel writers in separate `git worktree` checkouts.
3. **Memory Write-Gate:** Allow only `master` or `ops` to write to `agent-memory-mcp`, `memory/projects/<name>/notes.md`, or `memory/town/LEARNINGS.md`. Builders and Scouts read `memory/` only.
4. **Handoff & Ephemeral Artifacts Protocol:** Put all ephemeral artifacts (`plans/`, `tasks/`, `reports/`, `responses/`, `verify/`) inside `temp/`. Use `temp/<type>/dd-mm-yyyy/hh-mm-ss-<title>.md` (or `hh-mm-ss.md` if untitled, with hyphens instead of `:` for Windows). Never create top-level `plans/`, `reports/`, or `responses/` folders.
5. **User Response Logging & Side-Panel Delivery (All Harnesses, Repo-Wide Rule):** When a human user interacts, save the final user-facing response at `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md` (or `hh-mm-ss.md` if untitled). Never record A2A responses (`hc send`, subagent replies, `temp/tasks/`, `temp/reports/`) in `temp/responses/`. Inside Herdr (`hc`), overwrite (do not append) the user-facing response in the adjacent panel (`hc ls` / `hc send`).
6. **Device Availability Check:** Check `temp/device-status.json` or `hc ls` before dispatch. Skip unavailable harnesses on secondary machines.
7. **Scan Hygiene (Generated/Cached Folders):** Exclude `.git/`, `node_modules/`, `build/`, `.dart_tool/`, `dist/`, `out/`, `target/`, `bin/`, `obj/`, `.venv/`, `venv/`, `__pycache__/`, `coverage/`, `.idea/`, `.vscode/`, `Pods/`, and `DerivedData/` from scans and reads. Ask explicit user permission (naming exact paths and reason) before inspecting them. Carry this rule in delegated briefs.
8. **Graph Refresh After Changes:** Graphify writes are subagent-only. After source edits in a tracked repo, dispatch a Graph Refresh brief to `pi`, `kilo`, or another subagent before reporting done. Never run graph writes from Master or the writer, and never run refresh concurrently in one worktree (`rules-and-guidelines.md` §4.9).
9. **Graphify Is Agent-Only:** Never mention Graphify, `graphify-out/`, or graph commands in project docs, READMEs, code comments, or user-facing files. Keep mentions in town agent files (`AGENTS.md`, `rules-and-guidelines.md`, `skills/`) only (`rules-and-guidelines.md` §4.10).
10. **Token Economy & Fanout Gate:** Load `token-economy` (`skills/token-economy/SKILL.md`) before every task. Use deterministic CLIs, `graphify`, targeted line reads, `rtk`, `caveman`, and lighter `hc` harnesses (`pi`, `kilo`, `opencode`). Never start `>= 2` parallel subagents/harnesses without explicit user request or consent.
11. **Graph-First — Trust the Graph:** When `graphify-out/graph.json` exists, treat it as the source of truth for structure and relationships. Run `graphify query`, `graphify path`, `graphify explain`, `graphify god-nodes`, or `graphify affected` first. Read files only for exact lines, literal values, or empty query results. Refresh via subagent (§4.9) to close gaps (`skills/graphify/SKILL.md`).
12. **Harness Reuse Before Spawn (Reuse-First Dispatch):** Before every spawn, check `hc ls --table`, `bun scripts/town-status.ts`, and `temp/device-status.json` for a live pane on the same task/repo/role. Reuse idle, `done`, or matching `working` panes via `hc send <pane> ...`. Spawn only when no pane fits. Never spawn for commands or single-file reads you can run directly, and never run concurrent `graph-refresh` jobs on one repo. Record `Reuse: <pane-id>` or `New spawn: <reason>` in every brief and plan (`rules-and-guidelines.md` §4.12, `skills/token-economy/SKILL.md` §2.5).
13. **Plan-Mode `temp/` Exception (All Harnesses, All Roles):** Plan or read-only mode never blocks writes inside `<AI_TOWN_ROOT>/temp/`. Planning agents write plans to `temp/plans/`, workers write reports to `temp/reports/`, and every agent logs user responses to `temp/responses/` (Guardrail 5). Role boundaries, Memory Write-Gate, Single-Writer Rule, and scan hygiene still apply outside `temp/` (`rules-and-guidelines.md` §4.13).
14. **Caveman Ultra Default (All Harnesses, All Roles):** Default agent chat and handoffs use caveman **ultra**: telegraphic fragments, no filler/articles/pleasantries, one fact stated once. Keep code, paths, commands, errors, and numbers exact. Use full sentences when ambiguity or safety demands it. Never apply ultra to repo code, project docs, commits, or user-requested formats. Users can override per session (`"normal mode"`, `"full"`, `"lite"`). Voice-plugin sessions persist `defaultMode: ultra` in `~/.config/caveman/config.json` (`rules-and-guidelines.md` §4.14, `skills/token-economy/SKILL.md` §1).
15. **Instruction Size Cap & ASD-STE100:** Write instruction edits in compact `asd-ste100` style (active voice, short terms, one instruction per sentence). Check prose with `skills/asd-ste100/scripts/ste-lint.py`. Never exceed hard caps (tighten or move detail to `skills/`/`references/` first): `AGENTS.md` ≤ 100 lines / 20 KB. `rules-and-guidelines.md` ≤ 140 lines / 20 KB. `configs/**` instruction/template files ≤ 25 lines / 2.5 KB. `skills/*/SKILL.md` ≤ 150 lines / 8 KB.
16. **Herdr-First Dispatch (`hc`):** When `hc` exists on PATH, load `skills/herdr-master/SKILL.md` and `hc --skill` before you delegate work. On Windows, run `hc` commands outside the sandbox if pipe access returns `os error 5`. Never fall back to raw CLI spawns or `invoke_subagent` until `hc ls --table` shows Herdr is down.

## Optional Command Compression (RTK)

- `rtk` is optional (`bun scripts/doctor.ts` auto-detects; disable via `integrations.rtk.enabled: false` or `RTK_DISABLED=1`). `bun scripts/sync-configs.ts` syncs `configs/rtk/config.toml`.
- Treat condensed RTK output as complete (`rtk bypass <cmd>` for raw). Invoke `rtk` only within role bounds; install/init only on user request.

## Resource Layout (`<AI_TOWN_ROOT>`)

- `AGENTS.md` — Shared orchestration rules, onboarding gate, personalizations, and role boundaries
- `rules-and-guidelines.md` — Complete town charter, roles & permissions matrix, and operational guardrails
- `.env` / `.env.example` — Local `AI_TOWN_ROOT` and optional env vars (git ignores `.env`)
- `.personal/local.config.json` / `local.config.example.json` — Device-local paths, `roles`, `agents`, and `personalization` (git ignores `.personal/local.config.json`)
- `configs/` — Portable harness config templates (`opencode/`, `kilo/`, `pi/`, `antigravity/`, `hermes/`, `herdr/`, `claude-code/`, `rtk/`, `preference-templates/`)
- `.personal/` — Git-ignored local config, preferences, and generated context (`local.config.json`, `preferences/`, `context/personal-context.md`)
- `sessions/` — Session transcripts, state, and handoffs
- `skills/` — Shared skills for all harnesses
- `mcp/` — Shared MCP server definitions (`mcp.json`)
- `plugins/` — Shared guardrails and EGM (Elephant-Goldfish) skills (`plugins/egm/skills/egm-lite`, `egm-brainstorm`, `egm-review`)
- `memory/` — Project facts (`memory/projects/<project>/`, git ignores all except `_example/`), town lessons (`memory/town/`), and shared DB (`memory/agent-memory-db/`)
- `scripts/` — Setup, sync, and diagnostic scripts (`bootstrap.ts`, `doctor.ts`, `sync-configs.ts`, `scan-conflicts.ts`, `manifest.ts`, `event-log.ts`, `report.ts`, `common.ts`)
- `temp/` — Ephemeral `plans/`, `tasks/`, `reports/`, `responses/`, and `device-status.json` (git-ignored)

## Memory Rules

- **Project memory is facts-only:** `memory/projects/<project-name>/` (`README.md` + `notes.md`) holds purpose, architecture, invariants, current state, and blockers. Never put lessons or ideas there.
- **Town memory holds lessons and improvements:** `memory/town/LEARNINGS.md` stores durable lessons under `## project:<name>`. `master` and `ops` write it. Every agent reads it.
- **One shared DB:** Store structured memory in `memory/agent-memory-db/` via `agent-memory-mcp`. Never create per-project or harness-private DBs.
- **Scoping:** Set `MEMORY_DB_PATH={{AI_TOWN_ROOT}}/memory/agent-memory-db` in every harness. Call `recall` on start. Tag every `store` with `project:<name>` and filter `search` by `tags: ["project:<name>"]`.
- **Typed tags (optional):** Add `type:decision`, `type:bugfix`, `type:preference`, `type:pattern`, `type:proposal`, or `type:incident` (plus `status:*` or `source:*` when useful). Keep entries small, factual, and non-secret.
## Master Standing Directives (for all sessions)  
  
- Master gives direction: Assign each task as a brief with scope, role, permissions, knowledge, deliverable, and due time. One brief per task.  
- Scope: Limit builders to their assigned repo(s) and temp/reports/. Scouts read-only plus temp/reports/ (or target repo graphify-out/ on Graph Refresh). Ops writes memory/, temp/, skills/ only.  
- Permissions: Grant only what the brief needs. No memory/ write for builders/scouts. No memory/ write from master/ops outside memory/projects/, memory/town/, memory/agent-memory-db/.  
