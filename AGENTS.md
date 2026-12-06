# ai-town — Multi-Agent Orchestration Hub

This directory (`<AI_TOWN_ROOT>`) is the **single unified home** for all configs, sessions, skills, MCP servers, plugins, personalizations, and shared memory used across your AI coding agents. See [`rules-and-guidelines.md`](./rules-and-guidelines.md) for the complete town charter, permissions matrix, and operational rules.

## Minimum Requirements & Supported Harnesses

- **Core Infrastructure (Required):** `bun`, `hc` (Herdr), `node`, `git`, and `npx`.
- **Supported Harnesses (Pick Any):** `agy` (Antigravity), `opencode` (OpenCode), `kilo` (Kilo), `pi` (Pi), `hermes` (Hermes), `claude` (Claude Code), and `kiro` (Kiro).
- **No Mandatory Agent:** None of the individual harnesses is required on its own — you only need **at least one installed harness** to serve as **Master** (Coordinator/Lead), plus whichever harnesses you want for other roles.
- **Device Availability:** Always check `temp/device-status.json` (or `hc ls`) before dispatching and skip unavailable harnesses gracefully on secondary machines.

## Default Unassigned Roles & Onboarding Gate

- **No Default Roles:** Out of the box, **no harness is assigned a role** (`.personal/local.config.json` starts with `"roles": {}`).
- **Configure First (Using Any Installed Harness or `bootstrap.ts`):** Whenever `.personal/local.config.json` is missing `roles` or `"roles": {}` is empty, **do not assume default roles or dispatch multi-agent work**. Guide the user from whichever harness they opened (or via `bun scripts/bootstrap.ts --configure`) to configure `.personal/local.config.json` before delegating tasks:
  1. **Master & Agent Roles (`roles`):** Choose one or more installed harnesses to act as `master` (Coordinator/Lead — e.g. `claude`, `opencode`, `agy`, `kilo`, `pi`, or `hermes`) and assign roles (`builder`, `scout`, `ops`, `co-lead`) to any installed harnesses. Both single roles (`"builder"`) and multi-roles (`["master", "builder"]` or `"builder,scout"`) are supported; harnesses with multiple roles receive the union of their role permissions.
  2. **Harness Support (`agents`, `projectsRoot`, `extraAllowedPaths`):** Enable active harnesses, project workspace paths, and any extra repo directories.
  3. **Personalizations (`personalization`):** User preferences such as `ownerName`, `defaultBranch`, `commitStyle`, `preferredSkills`, response verbosity, and workflow `notes`.
  4. **Sync & Verify:** Run `bun scripts/sync-configs.ts` and `bun scripts/doctor.ts` so each harness receives the permissions matching its configured role.

## Role Boundaries (Applied Once Configured)

Harnesses only assume the roles explicitly configured for them in `.personal/local.config.json`:

| Role | Typical Access Level | Responsibilities |
| :--- | :--- | :--- |
| **Master (`master` / Coordinator)** | Full `<AI_TOWN_ROOT>` + global config access | Assigns & reviews tasks (delegates reading/recon to `pi`/`kilo` instead of burning coordinator tokens); architecture, specs, task briefs, `hc` dispatch, final diff approval, and `.personal/local.config.json` management |
| **Builder (`builder`)** | Scoped write/edit/shell in assigned project repos & `temp/reports/` | Implements pre-scoped briefs in assigned project repos and runs targeted tests/lint (never writes to `memory/`) |
| **Scout / Reviewer (`scout`)** | Read-only retrieval + writes to `temp/reports/` only; on an explicit Graph Refresh brief, write only the target repo's `graphify-out/` | Parallel codebase recon, Context7/pattern lookup, two-axis `code-review` audits against specs, and sequential graph refreshes after writer handoff |
| **Ops / Memory (`ops`)** | Scoped write access to `memory/`, `temp/`, and `skills/` | Memory distillation, skill hygiene, background triage |

## Personalizations & Harness Support

- **Personalizations (`.personal/local.config.json` → `personalization`):** Every agent must respect the user's configured `defaultBranch`, `commitStyle`, `preferredSkills`, tone/verbosity, and custom `notes` when present.
- **Harness Sync (`configs/` + `scripts/sync-configs.ts`):**
  - Renders configs for `opencode`, `kilo`, and `pi` (dynamically adapting permissions to each harness's assigned role) and syncs optional harnesses (`herdr-app`, `hermes`, `claude-code`) when installed.
  - Shared skills live in `skills/` (linked at `.agents/skills`), shared MCP definitions in `mcp/mcp.json`, and shared plugins in `plugins/`.

## Core Skills

- **Load `token-economy` before starting any task** (the "economy skill"). It is the mandatory entry skill: it defines lean execution, cheaper harness routing, the fanout gate, and the **Harness Reuse Gate** — check whether an existing harness already owns the work and reuse it before spawning anything new (`skills/token-economy/SKILL.md` §2.5).
- **`town-auto`** — Autonomous Master execution loop: analyzes tasks, recalls memory, builds wave plans, dispatches Herdr role templates (`scout`, `reviewer`, `builder`, `ops`, `graph-refresh`) and subagents, handles worker `ASSIST` problem-loop escalations with a 2-intervention circuit breaker, verifies, and persists learnings. Full contract: `skills/town-auto/SKILL.md`.
- **`token-economy`** — Mandatory low-token operating discipline (`rtk`, `caveman`, `graphify`, targeted reads, external `hc` harness routing, gating parallel fanouts) plus the **Harness Reuse Gate**: enumerate live harnesses, reuse the one already on the task, spawn only when none fits, and never spawn for work the current agent can do directly. Full contract: `skills/token-economy/SKILL.md`.
- **`multi-agent-fanout`** — Parallel multi-harness/subagent wave pattern for broad research or adversarial critiques; gated by explicit user request/consent to prevent unprompted token burn. Full contract: `skills/multi-agent-fanout/SKILL.md`.
- **`asd-ste100`** — ASD-STE100 Simplified Technical English for agent-parsed text (tool descriptions, inter-agent instructions, error/status reports): one meaning per word, active voice, one instruction per sentence, no dropped words. Load on disambiguate/STE100 requests; complements guardrail 14 (ultra = brevity, STE = parseability). Vendored from `danyuchn/asd-ste100-skill` (v0.4.1) at `skills/asd-ste100/` with deterministic linter `scripts/ste-lint.py`.
- **`graphify`** — Query-first codebase memory and the town's navigation map. On any question about a codebase's architecture, file relationships, or contents, check the target root for `graphify-out/graph.json`; if present, use `graphify query` / `graphify path` / `graphify explain` to navigate between files before broad scans or file reads. Builds and refreshes are subagent-only: dispatch a Graph Refresh brief when none exists, when a rebuild is requested, or after source changes. Graphify is agent-only; never mention it in project docs, READMEs, code comments, or user-facing files. Full contract: `skills/graphify/SKILL.md`.

## Hard Guardrails

1. **Configuration Gate:** If `roles` in `.personal/local.config.json` is empty (`{}`), prompt the user to choose a `master` and configure roles, harness support, and personalizations before delegating tasks.
2. **Single-Writer Rule:** Only one writer may edit a given Git working tree at a time. Parallel writers must use separate `git worktree` checkouts.
3. **Memory Write-Gate:** Only harnesses explicitly granted memory-write roles (`master` or `ops`) may write to `agent-memory-mcp`, `memory/projects/<name>/notes.md`, or `memory/town/LEARNINGS.md`. Builders and Scouts are read-only on `memory/`.
4. **Handoff & Ephemeral Artifacts Protocol:** All ephemeral plans (`temp/plans/`), task briefs (`temp/tasks/<id>-<role>.md`), reports (`temp/reports/<id>-<role>.md`), and user responses (`temp/responses/`) MUST live inside `temp/`. Never create top-level `plans/`, `reports/`, or `responses/` directories at the repository root.
5. **User Response Logging & Side-Panel Delivery (All Harnesses, Repo-Wide Rule):** Across all AI harnesses (`agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude`), whenever a human user interacts, save every final user-facing response inside `temp/responses/` using `dd-mm-yyyy/hh-mm-ss-<title>.md` (or `dd-mm-yyyy/hh-mm-ss.md` if untitled; hyphens replace `:` because Windows forbids `:` in filenames). **Never record A2A (agent-to-agent) responses** (`hc send`, subagent replies, `temp/tasks/`, `temp/reports/`) in `temp/responses/`. When inside Herdr (`hc`), also send/display user-facing outputs in the adjacent panel (`hc ls` / `hc send`) so they are easy to copy. Do not append the response in the panel, instead overwirte the response.
6. **Device Availability Check:** Before dispatching, check `temp/device-status.json` (or `hc ls`) and skip unavailable harnesses gracefully on secondary machines.
7. **Scan Hygiene (Generated/Cached Folders):** Recursive scans, greps, globs, and file enumerations must exclude `.git/`, `node_modules/`, `build/`, `.dart_tool/`, `dist/`, `out/`, `target/`, `bin/`, `obj/`, `.venv/`, `venv/`, `__pycache__/`, `coverage/`, `.idea/`, `.vscode/`, `Pods/`, `DerivedData/`, and similar generated/cached/dependency directories by default. Any inspection of those paths (including a targeted file read) requires **explicit user permission first**: name the exact path(s) and reason, wait for approval, then report what was accessed. Delegated briefs must carry this constraint.
8. **Graph Refresh After Changes:** Graphify writes are subagent-only. After source changes in a tracked repo, refresh its `graphify-out/` tree before reporting the work done by dispatching a dedicated Graph Refresh brief to pi/kilo/any available subagent; the master or writer must never run a graph write command directly. Refresh runs sequentially after the writer finishes, never concurrently in the same worktree. Full contract: `rules-and-guidelines.md` §4.9.
9. **Graphify Is Agent-Only:** Graphify is tooling for agents, not part of any project deliverable. Never mention Graphify, `graphify-out/`, or graph commands in project docs, READMEs, code comments, or other user-facing files. Keep its mentions in town agent-facing files (`AGENTS.md`, `rules-and-guidelines.md`, `skills/`) only. Full contract: `rules-and-guidelines.md` §4.10.
10. **Token Economy & Fanout Gate:** Load `token-economy` (`skills/token-economy/SKILL.md`) at the start of every task and work lean by default: prefer deterministic CLIs, `graphify` queries, targeted line-range reads, `rtk`, `caveman`, and routing heavy delegated work to lighter external `hc` harnesses (`pi`, `kilo`, `opencode`) rather than burning primary coordinator subagent tokens. Do **not** launch parallel multi-agent fanouts (`>= 2` simultaneous subagents/harnesses) unprompted—run lean by default or ask the user whether they want lean vs. parallel fanout unless the user explicitly requested multi-agent/parallel execution. Full contracts: `skills/token-economy/SKILL.md`, `skills/multi-agent-fanout/SKILL.md`.
11. **Graph-First — Trust the Graph:** When the target repo has `graphify-out/graph.json`, treat it as the **source of truth** for architecture, file relationships, and "where is X / what calls Y" questions. Answer from `graphify query`, `graphify path`, `graphify explain`, `graphify god-nodes`, or `graphify affected` first; do not re-derive the same structural answer with manual grep or file-by-file scanning. Read files only to quote exact line-level code, confirm a literal value the graph cannot represent, or when a query returns no match. If the graph genuinely lacks a file type or symbol, close the gap by refreshing it (subagent, §4.9) rather than permanently working around it. Full contract: `skills/graphify/SKILL.md`.
12. **Harness Reuse Before Spawn (Reuse-First Dispatch):** Before spawning any harness, subagent, or Herdr pane, first check whether an existing one already owns that task or workload — `hc ls --table`, the loop ledger (`bun scripts/town-status.ts`), and `temp/device-status.json` — matching on task ID, pane name, working directory, role, and state. If a suitable instance exists (idle, `done`, or working on the same task), **reuse it** (`hc send <pane> ...`) and do not create another. Spawn only when nothing fits: wrong repo/worktree, wrong role, missing capability, or genuinely parallel work the fanout gate allows. Never spawn a harness for a command, file read, or status check the current agent can run directly; never put two harnesses on the same task; never run concurrent `graph-refresh` instances for one repo — queue them sequentially. Every brief and plan records `Reuse: <pane-id>` or `New spawn: <reason>`. Full contract: `rules-and-guidelines.md` §4.12, `skills/token-economy/SKILL.md` §2.5.
13. **Plan-Mode `temp/` Exception (All Harnesses, All Roles):** Every agent may — and, for its own plans, briefs, reports, and responses, must — write inside `<AI_TOWN_ROOT>/temp/` **even in plan mode** (OpenCode plan agent, Claude Code plan mode, Kiro plan mode, or any read-only/scout/reviewer posture). Plan/read-only mode restricts writes everywhere else; it never restricts `temp/`. A planning agent saves its plan to `temp/plans/`, workers save reports to `temp/reports/`, and every agent saves user-facing responses to `temp/responses/` (Guardrail 5). This widens nothing else: role boundaries, the Memory Write-Gate, the Single-Writer Rule, and scan hygiene still apply outside `temp/`; a harness-native read-only toolset (e.g. a scout launched without a write tool) is a dispatch configuration, not a reason to refuse a `temp/` write the brief requires. Full contract: `rules-and-guidelines.md` §4.13.
14. **Caveman Ultra Default (All Harnesses, All Roles):** Every agent's default response style is caveman **ultra** — telegraphic: fragments, drop filler/articles/pleasantries, abbreviate only where unambiguous, one word when one word suffices, each fact stated once. Accuracy outranks brevity: keep code, paths, commands, error text, and numbers exact, and use full sentences where ambiguity or safety requires it (confirmations before destructive/irreversible actions, warnings, quoted evidence). Ultra governs agent chat and handoff brevity only — never repo code, project docs, commit messages, or user-requested formats, which keep their own conventions. The user may override per session ("normal mode", "full", "lite"). Caveman voice-plugin sessions persist the same default via `~/.config/caveman/config.json` (`defaultMode: ultra`). Full contract: `rules-and-guidelines.md` §4.14, `skills/token-economy/SKILL.md` §1.

## Optional Command Compression (RTK)

- `rtk` is an optional external CLI; ai-town works fully without it. It is auto-detected when `integrations.rtk.enabled` is not `false` (see `bun scripts/doctor.ts` and `temp/device-status.json`).
- Canonical RTK settings live in `configs/rtk/config.toml`; `bun scripts/sync-configs.ts` syncs them to the OS config location required by `rtk` (`%APPDATA%\rtk\config.toml` on Windows, `~/.config/rtk/config.toml` on Linux) unless `integrations.rtk.enabled` is `false`.
- When the RTK hook is active, issue normal shell commands and let the hook rewrite them to `rtk <command>`; RTK preserves OpenCode's permission decisions. Treat condensed output as complete, and use `rtk bypass <command>` only when raw output is required (it still runs through RTK unfiltered).
- If another shell rewriter breaks plain commands or the hook is unavailable, you may invoke `rtk` explicitly **only for commands your role is already allowed to run**; never use the wrapper to widen permissions. Fall back to native commands when `rtk` is absent or disabled.
- Setup is opt-in: install RTK (`winget install rtk-ai.rtk`, `brew install rtk`, or the upstream install script) and register the hook (`rtk init -g --opencode` for OpenCode, `rtk init -g` for Claude Code). Do not install RTK or patch global agent config unless the user asks. `RTK_DISABLED=1` disables rewriting for a session.

## Resource Layout (`<AI_TOWN_ROOT>`)

- `AGENTS.md` — Shared orchestration rules, onboarding gate, personalizations, and role boundaries
- `rules-and-guidelines.md` — Complete town charter, roles & permissions matrix, and operational guardrails
- `.env` / `.env.example` — Local `AI_TOWN_ROOT` and optional environment variables (`.env` is gitignored)
- `.personal/local.config.json` / `local.config.example.json` — Device-local paths, `roles`, `agents`, and `personalization` (`.personal/local.config.json` is gitignored)
- `configs/` — Portable harness config templates (`opencode/`, `kilo/`, `pi/`, `antigravity/`, `hermes/`, `herdr/`, `claude-code/`, `rtk/`, sanitized `preference-templates/`)
- `.personal/` — Gitignored device-local config, user preferences, and generated personal context (`local.config.json`, `preferences/`, `context/personal-context.md`)
- `sessions/` — Session transcripts, state, and handoffs
- `skills/` — Shared skills for all harnesses
- `mcp/` — Shared MCP server definitions (`mcp.json`)
- `plugins/` — Shared plugins and extensions
- `memory/` — Shared memory: project facts in `memory/projects/<project>/` (gitignored except `_example/`), shared lessons in `memory/town/`, and the shared agent-memory DB (`memory/agent-memory-db/`)
- `scripts/` — Setup, sync, and diagnostic scripts (`bootstrap.ts`, `doctor.ts`, `sync-configs.ts`, `scan-conflicts.ts`, `manifest.ts`, `event-log.ts`, `report.ts`, `common.ts`)
- `temp/` — Ephemeral plans (`plans/`), task briefs (`tasks/`), agent reports (`reports/`), saved responses (`responses/`), and `device-status.json` (gitignored)

## Memory Rules

- **Project memory is facts-only.** Markdown project context lives in `memory/projects/<project-name>/` (`README.md` + `notes.md`) and describes purpose, architecture, invariants, current state, and blockers. Do not put lessons, gotchas, or improvement ideas in project notes.
- **Town memory holds lessons and improvements.** Durable lessons/gotchas and process improvements live in `memory/town/LEARNINGS.md`, organized under `## project:<name>` sections, and are readable by every agent in every project. `master`/`ops` write it; everyone reads it.
- Structured memory lives in **one shared DB**: `memory/agent-memory-db/` (LanceDB via `agent-memory-mcp`). Do not create harness-private or per-project `agent-memory-db/` directories.
- Every harness MUST set `MEMORY_DB_PATH={{AI_TOWN_ROOT}}/memory/agent-memory-db`. On session start, `recall` relevant topics; on `store`, always tag `project:<name>` and filter `search` by `tags: ["project:<name>"]` so projects never contaminate each other.
- **Typed memory convention (optional, lightweight):** when storing durable facts in `agent-memory-mcp`, include `project:<name>` plus a type tag such as `type:decision`, `type:bugfix`, `type:preference`, `type:pattern`, `type:proposal`, or `type:incident`; add `status:*`/`source:*` only when useful. Keep entries small, factual, and non-secret.
