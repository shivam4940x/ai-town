# ai-town Architectural Evolution: LifeOS + HERDR (Phase 0 Audit)

> **Status:** Phase 0 Audit Approved (Windows-First) — Ready for M1 Implementation  
> **Scope:** Evaluate evolving `ai-town` into a cross-platform control plane bridging optional **LifeOS** (context/memory) and **HERDR** (terminal runtime) without vendoring upstream code, adding frameworks/databases, or breaking standalone `ai-town` workflows.  
> **Verification Legend:** `[VERIFIED]` = directly observed in repo files, local CLI execution, or primary upstream documentation/issues; `[ASSUMED]` = inferred from adjacent documentation or uninspected upstream internals.
> **Historical record:** This audit documents the earlier `.mjs` design. First-party sources have since migrated to TypeScript (`.ts`); see `tsconfig.json` and `README.md` for current commands.

---

## Approved Decisions (Windows-First)

1. **Platform Scope (M1–M6):** Target **Windows-only** for M1–M6 (`%USERPROFILE%`, `%APPDATA%` / `%LOCALAPPDATA%`, `hc.exe`, PowerShell, Git-for-Windows `sh` where needed). Keep `node:path`/`os.homedir()` clean, and defer macOS/Linux path branches, XDG fallbacks, and POSIX CI tests to a future phase.
2. **Self-Contained Pivot (Revised M2):** `ai-town` is **100% self-contained** inside the repo — no external sibling `LifeOS` installation is required or depended on. The user's personal preferences and machine-local `.personal/local.config.json` live inside the repo's gitignored `.personal/` directory (or an override via `AI_TOWN_USER_DIR` in `.env`). Starter preference templates (`IDENTITY.md`, `DA_IDENTITY.md`, `PRINCIPAL_IDENTITY.md`, `OPERATIONAL_PREFERENCES.md`, `AI_WRITING_PATTERNS.md`, `TELOS.md`, `PROJECTS.md`) live inside `configs/preference-templates/` and are scaffolded by `bootstrap.ts`. `ContextProvider` reads `USER_PREFS_DIR/preferences/` read-only, merges with `.personal/local.config.json`, and projects a compact Markdown file for **OpenCode**, **Antigravity**, and **Claude Code**.
3. **HERDR `hc` Optionality (M3):** Downgrade `hc` from Core Required to **Recommended / Optional**. When `hc.exe` is missing or blocked by Windows named-pipe ACLs (`os error 5`), fall back cleanly to manual/shell mode and distinguish `MISSING` vs `DEGRADED` in `doctor.mjs` (in M3/M6).
4. **Claude Code & Herdr Windows Sync Policy (M2/M4):** Replace full overwrite of `%USERPROFILE%\.claude\CLAUDE.md` with an idempotent marker-bounded block (`<!-- ai-town:start -->` / `<!-- ai-town:end -->`) plus one-time `.ai-town.bak` backup-before-write on target harness configs. Verify `herdr-app`'s real Windows config directory on this machine before changing sync targets in M4, and skip cleanly if absent.

---

## 1. System Inventory

### 1.1 `ai-town` (Current Control Plane — `[VERIFIED]`)

- **Core Runtime & Dependencies:** Zero-dependency Node.js ESM scripts (`scripts/*.mjs`) plus Node built-ins (`node:fs`, `node:os`, `node:path`, `node:child_process`, `node:readline`). License: `MIT` (`LICENSE`). `[VERIFIED]`
- **Control Plane Scripts (`scripts/`):**
  - `scripts/common.mjs`: Defines `SUPPORTED_HARNESSES` (`agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude`), `WORKER_ROLES` (`builder`, `scout`, `ops`, `co-lead`), `MASTER_ROLE_ALIASES` (`master`, `coordinator`, `lead`), `.env` parser/upserter, `.personal/local.config.json` loader, and cross-platform `where.exe`/`which` command resolver. `[VERIFIED]`
  - `scripts/bootstrap.mjs`: Interactive/CLI setup wizard (`--master`, `--role`, `--projects-root`, `--configure`, `--yes`), writes `.env` (`AI_TOWN_ROOT`) and `.personal/local.config.json`, creates `REQUIRED_DIRS`, creates `.agents/skills` -> `skills/` junction/symlink, and invokes `sync-configs.mjs` + `doctor.mjs`. `[VERIFIED]`
  - `scripts/sync-configs.mjs`: Renders `{{AI_TOWN_ROOT}}`, `{{HOME}}`, `{{PROJECTS_ROOT}}`, `{{EXE_EXT}}` templates and pushes configs into home directories (`opencode`, `kilo`, `pi`, plus guarded optional targets `herdr-app`, `hermes`, `claude-code`). Supports `--check` drift detection. Dynamically adapts role permissions only for `opencode` and `kilo`; writes `role`/`master` metadata for `pi`; performs raw/templated copies for `herdr-app`, `hermes`, and `claude-code`. `[VERIFIED]`
  - `scripts/doctor.mjs`: Probes `node`, `git`, `npx`, `hc`, and the 6 supported harnesses; checks `.env`, `.personal/local.config.json`, role assignment, `.agents/skills` junction, `sync-configs --check`, and `memory/agent-memory-db`; writes `temp/device-status.json`. `[VERIFIED]`
- **Configuration, MCP, Skills, Memory, Sessions:**
  - Charter & rules: `AGENTS.md`, `rules-and-guidelines.md` (zero-default-role onboarding gate, single-writer rule, memory write-gate, non-nested `tmux`, side-panel output). `[VERIFIED]`
  - Local state (gitignored): `.env`, `.personal/local.config.json`, `temp/{tasks,reports,responses,device-status.json}`. `[VERIFIED]`
  - Shared MCP (`mcp/mcp.json`): `agent-memory` (`agent-memory-mcp`, `MEMORY_DB_PATH={{AI_TOWN_ROOT}}/memory/agent-memory-db`), `context7` (remote HTTP), `caveman` (`{{HOME}}/.caveman/bin/caveman-mcp{{EXE_EXT}}`). `[VERIFIED]`
  - Shared skills (`skills/` -> `.agents/skills`): Tracked `town-dispatch/SKILL.md` (`hc` orchestration); gitignored optional local skills (`ask-matt`, `backend-patterns`, `code-review`, `impeccable`, `ponytail`). `[VERIFIED]`
  - Memory (`memory/`): Shared `agent-memory-db/` (binary SQLite/vector DB) + per-project `memory/projects/<name>/` (`README.md`, `notes.md`, optional isolated `agent-memory-db/`). `[VERIFIED]`
  - Sessions & plugins: `sessions/pi/` (only `pi` has an active directory), `plugins/` (README stub + referenced in `opencode`/`pi` configs). `[VERIFIED]`

### 1.2 LifeOS (`https://github.com/danielmiessler/LifeOS`)

- **Architecture & Ownership:** Personal AI Infrastructure (formerly PAI), MIT-licensed `[VERIFIED]`. Designed primarily as an overlay inside Claude Code's config root (`~/.claude/`) `[VERIFIED]`:
  - `CLAUDE.md` + `LIFEOS/LIFEOS_SYSTEM_PROMPT.md`: Operational routing contract using `@`-imports (`DA_IDENTITY.md`, `PRINCIPAL_IDENTITY.md`) and "The Algorithm" (Current State -> Ideal State hill-climbing). `[VERIFIED]`
  - `TELOS/` / `USER/`: Captures personal identity, mission, goals, values, and constraints. `[VERIFIED]`
  - `MEMORY/` (Cortex): Structured persistent folders (`WORK/`, `KNOWLEDGE/`, `LEARNING/{SIGNALS,SYNTHESIS}/`, `STATE/`). `[VERIFIED]`
  - `hooks/`: TypeScript/Bun event scripts (`.hook.ts`) wired into Claude Code's `settings.json` lifecycle events (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`), e.g., `LoadContext.hook.ts`, `MemoryTurnStart.hook.ts`, `SystemFileGuard.hook.ts`. `[VERIFIED]`
  - `settings.json` management: Merged via `MergeSettings.ts` / `SettingsBackport.ts` from `settings.system.json` + `settings.user.json`. `[VERIFIED]`
  - `LIFEOS/TOOLS/` & `PULSE/`: Bun-executed TypeScript CLI helpers (`lifeos.ts`) and telemetry/observability dashboards. `[VERIFIED]`
- **Installation & Runtime Requirements:** Agent-driven prompt install (`ourlifeos.ai/install`) or Unix shell bootstrap (`install.sh`); requires **Bun** and **Git**. `[VERIFIED]`
- **Windows Limitations:**
  - Unix-first target (`macOS`/`Linux` officially prioritized). `[VERIFIED]`
  - `process.env.HOME` evaluates to `undefined` on Windows unless shimmed (Windows uses `USERPROFILE`), breaking path resolution to `.claude/settings.json`. `[VERIFIED]`
  - `LIFEOS/TOOLS/lifeos.ts` imports `hooks/lib/*` directly even when users attempt hookless/minimal installs. `[VERIFIED]`
  - `Bun.stdin.text()` and PowerShell vs Git Bash/`sh` invocation edge cases cause hook event parsing failures on Windows. `[VERIFIED]`

### 1.3 HERDR (`https://github.com/herdrdev/herdr`, `herdr-core` / `hc`, `herdr-app`)

- **Local Environment Observed:** `hc 0.1.22` installed at `C:\Users\shivam\AppData\Local\Programs\herdr-core\hc.exe` `[VERIFIED]`; `herdr-app.exe` installed at `C:\Users\shivam\AppData\Local\Programs\herdr-app\herdr-app.exe` `[VERIFIED]`. License: `Apache-2.0` (`hc --licenses` & upstream). `[VERIFIED]`
- **Architecture Split:**
  - `herdr-core` (`hc`): Headless persistent terminal daemon using ConPTY on Windows and PTYs on Unix. `[VERIFIED]`
  - `herdr-app`: Native desktop GUI client connecting to `herdr-core`, storing layout/key/UI settings (`settings.json`, `keys.json`). `[VERIFIED]`
  - `herdr` umbrella: Project overview / wrapper ecosystem; note `hc --skill` explicitly distinguishes `hc` (`herdr-core`) from `herdr`, the older multiplexer. `[VERIFIED]`
- **CLI & Protocol Interfaces (`hc --help`, `hc --skill`):**
  - Terminal lifecycle: `hc run [--bg] [--name] [--cwd] [--on <machine>] [--label k=v] [--keep] [--outlive-parent] [--rm]`, `hc ls [--all] [--label] [--json]`, `hc get <t>`, `hc attach`, `hc read [--lines N]`, `hc kill`, `hc rm`. `[VERIFIED]`
  - Agent coordination: `hc send <t> <text> [--if idle|working] [--wait] [--force]`, `hc wait <t>|--children all|any [--output X]`, `hc interrupt <t>`, `hc put <t> <file>`. `[VERIFIED]`
  - Remote / headless ops: `hc exec [--on m]`, `hc file read|write|edit [--on m]`, `hc machine add|ls|login`. `[VERIFIED]`
  - Programmatic IPC: `hc connect` exposes newline-delimited JSON-RPC 2.0 over `stdin`/`stdout` (bridging Unix domain sockets on POSIX or Windows named pipes, configurable via `HC_SOCKET` / `HC_SESSION`). `hc schema` outputs OpenRPC + JSON Schema. `[VERIFIED]`
  - Status & templates: OSC 7501 reports `idle`, `working`, `done`, `blocked`, `error` `[VERIFIED]`. Reusable role templates live at `~/.config/herdr-core/templates/<name>.md` (`%APPDATA%\herdr-core\templates` on Windows) and require `sh` on `PATH` (e.g., Git for Windows) for template/quoted-shell execution. `[VERIFIED]`
- **Local Pipe Access Observation:** Running `hc ls` / `hc schema` from inside this sandboxed session failed with `Access is denied. (os error 5)` on the Windows core named pipe because the core was started under a different privilege/desktop context or blocked by sandbox pipe ACLs (`hc` error hint confirms elevated/SSH core mismatch blocks desktop/unprivileged callers). `[VERIFIED]`

---

## 2. Overlap & Conflict Matrix

| Domain | `ai-town` | LifeOS | HERDR (`hc` / `herdr-app`) | Conflict / Risk Severity |
| :--- | :--- | :--- | :--- | :--- |
| **Root Instruction File (`~/.claude/CLAUDE.md`)** | `sync-configs.mjs` overwrites `~/.claude/CLAUDE.md` whenever `~/.claude/settings.json` exists. `[VERIFIED]` | Owns `~/.claude/CLAUDE.md` as its primary routing table (`@`-imports, TELOS, Algorithm). `[VERIFIED]` | None (`~/.config/herdr-core/templates/*.md` only). `[VERIFIED]` | **CRITICAL:** Running `sync-configs.mjs` clobbers a LifeOS install's `CLAUDE.md`. |
| **Harness Runtime Settings (`~/.claude/settings.json`)** | `sync-configs.mjs` uses `settings.json` only as a read-only `guardFile` trigger. `[VERIFIED]` | Generates/merges `settings.json` via `MergeSettings.ts` to register `hooks/` and permissions. `[VERIFIED]` | None. `[VERIFIED]` | **HIGH:** `ai-town` role permissions for `claude` are unenforced in `settings.json`, while LifeOS assumes ownership of `settings.json`. |
| **Identity & Goals** | `.personal/local.config.json` -> `personalization` (`ownerName`, `defaultBranch`, `commitStyle`, `preferredSkills`, `notes`). `[VERIFIED]` | `TELOS/` + `DA_IDENTITY.md` + `PRINCIPAL_IDENTITY.md` (mission, goals, ideal state). `[VERIFIED]` | None (`--label` metadata per terminal only). `[VERIFIED]` | **MEDIUM:** Duplicate owner/goal definitions if both are populated without precedence rules. |
| **Memory** | `memory/agent-memory-db/` (`agent-memory-mcp`) + `memory/projects/<name>/notes.md`; role-gated (`master`/`ops` write). `[VERIFIED]` | `MEMORY/` (Cortex: `WORK/`, `KNOWLEDGE/`, `LEARNING/`, `STATE/`), written by hooks and Bun tools. `[VERIFIED]` | Ephemeral terminal scrollback (`hc read`) + core registry state only. `[VERIFIED]` | **HIGH:** LifeOS hooks auto-write to `~/.claude/MEMORY/` bypassing `ai-town`'s role write-gate and per-project isolation. |
| **Skills & Role Prompts** | `skills/<name>/SKILL.md` linked at `.agents/skills` (`town-dispatch`, etc.). `[VERIFIED]` | `~/.claude/skills/<name>/SKILL.md` + custom `agents/`. `[VERIFIED]` | `~/.config/herdr-core/templates/<name>.md` (command + prompt body). `[VERIFIED]` | **MEDIUM:** Parallel skill directories; `hc` templates duplicate `town-dispatch` role prompts if unmanaged. |
| **Hooks & Lifecycle Events** | None (static template sync + prompt-enforced `town-dispatch` / `AGENTS.md`). `[VERIFIED]` | Core dependency on Claude Code `hooks/` (`SessionStart`, `PreToolUse`, `Stop`, etc.) run via Bun. `[VERIFIED]` | Native OSC 7501 status + `hc events` JSON stream + `hc wait --children`. `[VERIFIED]` | **HIGH:** LifeOS hooks are non-portable across `agy`/`opencode`/`kilo`/`pi`/`hermes` and fail silently or crash on Windows. |
| **Herdr App Config Path (Windows)** | `sync-configs.mjs` syncs `~/.config/herdr-app/{settings,keys}.json`. `[VERIFIED]` | None. `[VERIFIED]` | `herdr-core` uses `%APPDATA%\herdr-core\` on Windows (`~/.config/herdr-core/` on Unix); `herdr-app` on Windows `[ASSUMED]` follows `%APPDATA%\herdr-app` or `~/.config/herdr-app` depending on XDG. `[VERIFIED]` / `[ASSUMED]` | **MEDIUM:** `sync-configs.mjs` skipped `herdr-app` in sandbox and may target the wrong Windows config directory. |

---

## 3. Target Architecture & Ownership Table

Keep `ai-town` as a thin, zero-framework Node ESM control plane (`scripts/*.mjs`). Do not vendor LifeOS or HERDR code. Introduce **two small adapter contracts** (plain JS modules exporting standard async/sync functions, no classes/DI containers needed):

### 3.1 Contract 1: `ContextProvider` (`scripts/adapters/context-provider.mjs`)

Bridges personal identity, goals, and non-repo knowledge into `ai-town` prompt/config generation without assuming LifeOS is installed.

- **Minimal Interface:**
  - `detect()` -> `{ available, provider: 'lifeos' | 'native', rootPath, issues[] }`
  - `getPersonalContext()` -> `{ ownerName, goalsSummary, constraints, source }` (read-only projection)
  - `getProjectContext(projectName)` -> `{ readmePath, notesPath, memoryTags }`
  - `syncInstructionHook(harness, opts)` -> non-destructive merge/include check (never overwrites existing LifeOS `CLAUDE.md`!)
- **Implementations:**
  1. **Native `ai-town` Fallback (default, required):** Reads `.personal/local.config.json` (`personalization`) + `memory/projects/<name>/`. Works standalone with zero external dependencies. `[VERIFIED]`
  2. **LifeOS Adapter (optional):** Activated only if `.personal/local.config.json` configures `integrations.lifeos.enabled: true` (or `path` to an existing LifeOS root). Reads `TELOS/` / `PRINCIPAL_IDENTITY.md` and `MEMORY/KNOWLEDGE/` **read-only** into generated context briefs/includes; translates `ai-town` `AGENTS.md` via an `@`-import or non-destructive marker block instead of overwriting `CLAUDE.md`. `[ASSUMED]` (exact LifeOS `@`-import file names vary by version, so adapter must resolve configured paths defensively).

### 3.2 Contract 2: `RuntimeAdapter` (`scripts/adapters/runtime-adapter.mjs`)

Abstracts spawning, inspecting, signaling, and waiting on worker agents so `ai-town` works with or without `hc`.

- **Minimal Interface:**
  - `probe()` -> `{ available, runtime: 'herdr' | 'shell', healthy, reason }` (runs `hc ls --json` with short timeout; catches `os error 5` / missing binary cleanly)
  - `spawn({ name, command, args, cwd, taskPrompt, bg })` -> `{ id, status }`
  - `send(target, text, opts)` -> `{ sent }`
  - `wait(targets, opts)` -> `{ reason, status }`
  - `read(target, lines)` -> `{ output, status }`
  - `list()` -> `[{ id, name, status, cwd }]`
- **Implementations:**
  1. **HERDR `hc` Adapter (optional, preferred when available):** Wraps `hc run --bg`, `hc send`, `hc wait --children`, `hc read`, `hc ls --json` (and optionally `hc connect` for streaming later). Uses OSC 7501 status and `HC_TERMINAL_ID`. `[VERIFIED]`
  2. **Direct / Manual Fallback (required):** When `hc` is missing or its pipe is unreachable (e.g., Windows elevation mismatch or restricted sandbox), `RuntimeAdapter` falls back to printing/saving the dispatch command + `temp/tasks/<id>-<role>.md` for manual execution or `node:child_process` non-PTY execution for non-interactive commands. `[VERIFIED]`

### 3.3 Ownership Matrix

| Layer | System | Owns | Must Never Own |
| :--- | :--- | :--- | :--- |
| **Control Plane** | `ai-town` | `.personal/local.config.json`, role/permission policy, harness config rendering (`sync-configs.mjs`), `mcp/mcp.json`, `skills/` registry, `temp/` handoffs, adapter selection, `doctor.mjs` diagnostics | LifeOS `TELOS`/`MEMORY` internals, Claude Code `settings.json` hooks, terminal PTY multiplexing |
| **Intelligence & Context** | **LifeOS** *(optional)* | Personal identity (`TELOS`), life/work goals, personal `MEMORY/` (Cortex), personal workflows/hooks inside its own root | `ai-town` role assignments, `.personal/local.config.json`, cross-harness sync (`opencode`, `kilo`, `pi`, `hermes`, `agy`), repo `memory/projects/` |
| **Agent Runtime** | **HERDR (`hc`)** *(optional)* | Persistent PTY/ConPTY panes, OSC 7501 status, `hc send`/`wait`/`events`, multi-machine SSH transport (`hc connect`), `herdr-app` window layout | Agent roles/permissions policy, shared skills, project/personal memory |

---

## 4. 4-Tier Memory Design

**Database Evaluation Verdict (`[VERIFIED]`):** **No new database is needed.** `ai-town` already ships `agent-memory-mcp` (SQLite/vector DB at `memory/agent-memory-db/` and per-project `memory/projects/<name>/agent-memory-db/`) plus plain Markdown (`notes.md`, `README.md`), and LifeOS adds plain Markdown `MEMORY/` (Cortex). Adding another DB would duplicate `agent-memory-mcp` with zero proven retrieval gap.

| Tier | Scope | Exact Storage Location | Owner | Write-Gate (Enforced Policy) | Read / Flow |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Personal Memory** | Owner identity, `TELOS`/goals, global tone/branch/commit prefs | **Native:** `.personal/local.config.json` (`personalization`)<br>**LifeOS (opt):** `<LIFEOS_ROOT>/USER/TELOS/` & `MEMORY/KNOWLEDGE/` | User / LifeOS (if enabled); `ai-town` Master for `.personal/local.config.json` | **Human or `master`/`ops` only** (LifeOS root treated read-only by `ai-town` workers) | Projected read-only via `ContextProvider` into Master/harness system instructions |
| **2. Project Memory** | Repo architecture, invariants, decisions, cross-session project facts | `<AI_TOWN_ROOT>/memory/projects/<name>/notes.md` + `README.md` + isolated `agent-memory-db/` (or shared DB with `project:<name>` tag) | `ai-town` (`master` / `ops`) | **Strict Write-Gate:** Only `master` or `ops` may write (`rules-and-guidelines.md`); `builder`/`scout`/`co-lead` are **Read-Only** | Read by all roles on task start; `master`/`ops` distill verified report findings into `notes.md` / `agent-memory-mcp` |
| **3. Agent Memory** | Role-specific learned patterns, skill refinements, tool diagnostics | **Native:** `<AI_TOWN_ROOT>/skills/` + `temp/device-status.json`<br>**LifeOS (opt):** `<LIFEOS_ROOT>/MEMORY/LEARNING/` | `ai-town` `ops` / `master` (or LifeOS for Claude-only signals) | **`ops` / `master` only** for repo skills & learning synthesis; workers propose changes via reports | Fed into skill updates (`skills/`) and `doctor.mjs` health reports |
| **4. Session Memory** | Active task briefs, worker reports, copyable responses, harness transcripts | `<AI_TOWN_ROOT>/temp/{tasks,reports,responses}/` + `sessions/<harness>/` (and `hc read` scrollback) | Active session harness / `RuntimeAdapter` | **Scoped Write:** `master` writes `temp/tasks/` & `temp/responses/`; assigned worker writes **only** its own `temp/reports/<id>-<role>.md` | Ephemeral / gitignored; `master` reviews `temp/reports/`, promotes durable facts to Tier 2, and discards stale `temp/` |

**End-to-End Flow:**  
`Tier 1 (Personal)` + `Tier 2 (Project)` -> injected into `Tier 4 (temp/tasks/<id>-<role>.md)` -> Worker executes within role sandbox -> writes `Tier 4 (temp/reports/<id>-<role>.md)` -> `master`/`ops` reviews & distills durable decisions to `Tier 2 (notes.md / agent-memory-db)` and pattern fixes to `Tier 3 (skills/)`.

---

## 5. Target Directory Structure (Minimal Delta)

Additions are limited to `docs/architecture/`, `scripts/adapters/`, and an optional `integrations` block in `local.config.example.json`:

```text
ai-town/
├── docs/
│   └── architecture/
│       └── lifeos-herdr-audit.md   # This Phase 0 audit
├── scripts/
│   ├── common.mjs                  # Existing shared helpers + config schema defaults
│   ├── bootstrap.mjs               # Existing wizard (+ optional LifeOS/HERDR detection)
│   ├── doctor.mjs                  # Existing health check (+ RuntimeAdapter/ContextProvider probes)
│   ├── sync-configs.mjs            # Existing renderer (+ non-destructive CLAUDE.md block/include)
│   └── adapters/                   # [NEW in M1-M3] Plain Node ESM, zero external deps
│       ├── context-provider.mjs    # ContextProvider contract + native fallback + LifeOS reader
│       └── runtime-adapter.mjs     # RuntimeAdapter contract + hc wrapper + shell fallback
├── configs/                        # Existing harness templates (additive capability metadata in M4)
├── mcp/mcp.json                    # Unchanged
├── memory/                         # Unchanged (Tier 2 + Tier 3 docs)
├── skills/                         # Unchanged (tracked town-dispatch + gitignored optional skills)
├── sessions/                       # Expand per-harness session dirs only as needed
└── temp/                           # Unchanged (tasks/, reports/, responses/, device-status.json)
```

---

## 6. Risks & Blockers

1. **Direct Destructive Collision on `~/.claude/CLAUDE.md` (`[VERIFIED]`):**
   `sync-configs.mjs` currently overwrites `~/.claude/CLAUDE.md` whenever `~/.claude/settings.json` exists. If a user installs LifeOS first, running `sync-configs.mjs` wipes LifeOS's entire routing file (`CLAUDE.md`). Conversely, LifeOS's `MergeSettings.ts` manages `settings.json`, while `ai-town` has no merge strategy for `CLAUDE.md`.
2. **LifeOS Claude-Code-Only Hooks & Windows Breakage (`[VERIFIED]`):**
   LifeOS hooks (`SessionStart`, `PreToolUse`, `PostToolUse`, `Stop` in `settings.json`) rely on Claude Code's hook schema and Bun TypeScript scripts. Neither `agy`, `opencode`, `kilo`, `pi`, nor `hermes` implements Claude Code's hook lifecycle identically `[ASSUMED]` (verified `ai-town` templates for `opencode`/`kilo`/`pi`/`hermes` have no compatible `hooks` block `[VERIFIED]`). Additionally, LifeOS hits `HOME === undefined` crashes on Windows, `hooks/lib` coupling even when hooks are disabled, and `Bun.stdin.text()` / PowerShell parsing issues.
3. **HERDR (`hc`) Windows Pipe ACL / Elevation & `sh` Dependency (`[VERIFIED]`):**
   - Locally verified: `hc ls` and `hc schema` returned `Access is denied (os error 5)` inside this process because the Windows core pipe rejects callers across elevation or sandbox boundaries. `RuntimeAdapter` **must** treat pipe failure as a graceful fallback trigger, not a fatal error.
   - `hc` templates and quoted commands on Windows require `sh` on `PATH` (Git for Windows). `doctor.mjs` does not currently check for `sh` on Windows.
   - `sync-configs.mjs` hardcodes `~/.config/herdr-app/`, whereas `hc --skill` documents `%APPDATA%\herdr-core\` on Windows (and `herdr-app` was skipped during sandbox check). Cross-platform config root resolution (`%APPDATA%` vs `XDG_CONFIG_HOME` / `~/.config`) needs explicit verification before syncing.
4. **Multi-Harness Enforcement Asymmetry (`[VERIFIED]`):**
   `ai-town` currently enforces role permissions (`master`, `builder`, `scout`) in generated configs **only** for `opencode` and `kilo`. `pi` only receives `"role"`/`"master"` JSON fields, `hermes` gets a static `write_paths` YAML template regardless of role, `claude` gets only `CLAUDE.md` prose (no `settings.json` tool deny/allow rules), and `agy` has no synced config file at all (`README.md` only). Role boundaries on `agy`/`claude`/`pi`/`hermes` are therefore prompt-enforced, not tool-enforced.
5. **License Hygiene (`[VERIFIED]`):**
   `ai-town` is `MIT`, LifeOS is `MIT`, and `hc` (`herdr-core`) is `Apache-2.0`. Keeping both external systems behind thin process/file adapters (zero vendored code) avoids license mixing and upstream drift.

---

## 7. Phased Milestones (M1–M6)

Each milestone is an independent, PR-sized change that preserves standalone `ai-town` behavior with zero new npm dependencies.

| Milestone | Goal & Scope | Key Files Touched | Independent Verification |
| :--- | :--- | :--- | :--- |
| **M1: Architecture & Minimal Contracts** | Commit architecture doc + define `ContextProvider` and `RuntimeAdapter` ESM interfaces with native/manual fallbacks only (zero behavior change to existing scripts). | `docs/architecture/lifeos-herdr-audit.md`, `scripts/adapters/context-provider.mjs`, `scripts/adapters/runtime-adapter.mjs`, `local.config.example.json` (optional `integrations` schema) | Node assert self-test verifying `ContextProvider` native fallback & `RuntimeAdapter` shell fallback; `node scripts/sync-configs.mjs --check` unchanged. |
| **M2: Self-Contained User Preferences & Non-Destructive Sync** | Add `USER_PREFS_DIR` (`AI_TOWN_USER_DIR` / `.personal`) + `configs/preference-templates/`, implement self-contained `ContextProvider` (`formatPersonalContextMarkdown()`), wire projection into OpenCode `instructions`, and add marker-bounded `CLAUDE.md` + `.ai-town.bak` backup-before-write in `sync-configs.mjs`. | `scripts/common.mjs`, `scripts/adapters/context-provider.mjs`, `scripts/sync-configs.mjs`, `configs/preference-templates/*`, `local.config.example.json`, `tests/context-provider.test.mjs` | `node --test` covering external `USER_PREFS_DIR`, missing dir fallback, `CLAUDE.md` marker idempotency + `.ai-town.bak`, and `--check` outside-marker ignore. |
| **M3: Optional HERDR Runtime Adapter** | Implement `hc` CLI adapter in `RuntimeAdapter` (`probe`, `spawn`, `send`, `wait`, `read`, `list`), handling missing `hc` and `os error 5` pipe denial gracefully; update `town-dispatch` docs to reference fallback behavior. | `scripts/adapters/runtime-adapter.mjs`, `skills/town-dispatch/SKILL.md` | Mocked `hc` CLI tests (success, `os error 5`, missing binary) + live `hc` smoke test outside sandbox when pipe is accessible. |
| **M4: Unified Agent / Harness Management** | Introduce a small declarative harness capability table in `scripts/common.mjs` (config path resolver for Windows `%APPDATA%` vs XDG, role-enforcement capability: `native-policy` vs `prompt-only`, MCP support); extend `sync-configs.mjs` role shaping to `claude`/`hermes` where supported and fix `herdr-app` Windows path resolution. | `scripts/common.mjs`, `scripts/sync-configs.mjs`, `configs/*` | `node scripts/sync-configs.mjs --check` across Windows/POSIX path fixtures + explicit role-drift assertions per harness. |
| **M5: 4-Tier Memory & Context Wiring** | Add lightweight context-assembly helper so `master` task briefs (`temp/tasks/`) can pull Tier 1 (Personal via `ContextProvider`) + Tier 2 (`memory/projects/<name>/`) cleanly while enforcing Tier 2 write-gates in `doctor.mjs` / adapter checks. | `scripts/adapters/context-provider.mjs`, `memory/README.md`, `skills/town-dispatch/SKILL.md` | Smoke test generating a task brief with and without LifeOS enabled, verifying Builders/Scouts remain read-only on Tier 1/2. |
| **M6: Bootstrap, Doctor & Cross-Platform Tests** | Wire `ContextProvider` + `RuntimeAdapter` probes into `bootstrap.mjs` and `doctor.mjs` (`temp/device-status.json` adds `integrations` + `runtimeHealth` + Windows `sh` check); add a `node --test` suite covering Windows/macOS/Linux path & fallback invariants. | `scripts/bootstrap.mjs`, `scripts/doctor.mjs`, `tests/*.test.mjs` | `node --test` passing on Windows + CI/POSIX simulation; `node scripts/doctor.mjs` cleanly reports `herdr` degraded/ready and `lifeos` absent/present. |
