# Feature Handoff Brief: Interactive Web Cockpit, Live Terminal Wall & @ai-town/sdk (apps/)

**Target Agent:** `agy` (Master / Planner)
**Target Repository:** `ai-town` (Windows-first, Bun runtime)
**Workflow:** Execute using `skills/spec-kit/SKILL.md`:
`speckit-constitution` (if placeholders remain) -> `speckit-specify` -> `speckit-plan` -> `speckit-tasks` -> **STOP at Plan/Tasks review gate**.

> **How to use this brief with Spec Kit (CRITICAL):**
> - Feed **Part A** into `$speckit-specify`. Keep `spec.md` strictly technology-agnostic so `checklists/requirements.md` passes with zero implementation leaks.
> - Feed **Part B** and **Part C** into `$speckit-plan` and `$speckit-tasks`. All stack, security, integration, and repo-hygiene decisions are locked — do not re-open them unless a Phase 0 empirical check fails.
> - Do **not** write application code until the user approves `plan.md` and `tasks.md`.

---

## Pre-Flight Check for `agy` (Before `$speckit-plan`)

1. Inspect `.specify/memory/constitution.md`. It currently contains unpopulated template placeholders (`[PROJECT_NAME]`, `[PRINCIPLE_1_NAME]`, etc.).
2. Before running `$speckit-plan`, populate `.specify/memory/constitution.md` via `$speckit-constitution` derived strictly from `AGENTS.md` and `town/RULES.md` (Single Writer, Memory Write-Gate, Zero State Duplication, Local-First/No Secrets, Token Economy, Test-Backed Verification, Independent Verifier) and present the constitution diff for quick user confirmation.

---

## PART A — Feature Specification Input (WHAT & WHY — for `$speckit-specify`)

**Suggested short name:** `interactive-town-ui`

### A1. Problem & Goal
Operators currently monitor and control `ai-town` agents, task state, human approval gates, and memory reviews across separate terminal windows and CLI invocations. This feature adds a local-only, browser-based interactive workspace ("Town Cockpit") and a reusable app extension kit so an operator can observe and control all running agents, inspect and approve work items, and add modular views without introducing a separate database or changing existing agent workflows.

### A2. Actors & Permissions
- **Local Operator (Human):** Launches the local UI from their machine, views all agents/tasks/metrics/events, explicitly unlocks individual agent terminals before typing, approves human SDLC gates (`intent`, `spec`, `plan`, `awaiting_user`), and reviews/applies/rejects pending learnings.
- **External / Unauthenticated Browser Tab or Process:** Must be denied all reads, streams, and mutations.
- **Mini-App Extension:** Declares required capabilities upfront; restricted to read-only operations unless explicit write capabilities are declared and granted.

### A3. Prioritized User Stories (Independently Testable)

- **US1 (Priority: P1 — MVP): Live Multi-Agent Terminal Wall**
  - **Journey:** The operator launches the local UI and opens it in a desktop browser. All currently active terminal panes managed by the host workspace appear automatically, and the operator can also start new interactive agent/shell panes directly from the browser. The operator can split, tab, drag, resize, and zoom panes freely. Every terminal pane opens in **Read-Only (Observe)** mode to prevent accidental keystrokes; clicking an explicit **Unlock** control enables interactive typing for that pane only. Refreshing the browser restores recent scrollback and the saved panel layout.
  - **Independent Test:** Start the local UI, observe live colored output from at least one host pane and one web-started pane simultaneously, verify keystrokes are blocked while locked, unlock a pane and send a command, resize the pane and verify output reflows cleanly, reload the page and confirm layout and recent scrollback restore.

- **US2 (Priority: P1 — MVP): Live Task Board & Artifact Inspector**
  - **Journey:** The operator views all active work items grouped by lifecycle state (`draft`, `ready`, `claimed`, `in_progress`, `blocked`, `awaiting_user`, `submitted`, `verifying`, `closed`, `rejected`). When any external terminal updates a work item, the board reflects the change automatically without manual refresh. Selecting a task opens an inspector panel showing its brief, plan, report, verification result, fact ledger, handoff notes, and transition log.
  - **Independent Test:** Run task lifecycle commands from an external CLI while the board is open; verify the board updates automatically within 300ms and the inspector renders each task artifact accurately.

- **US3 (Priority: P2): Human Approval Gates & Learning Review**
  - **Journey:** The operator opens a dedicated Gates panel listing every work item waiting on human input (unaccepted `intent`/`spec`/`plan` artifacts and `awaiting_user` questions) and pending learning proposals. With a single action, the operator can accept an artifact, submit an answer to unblock a task, or apply/reject a pending learning proposal. Every action produces the exact same recorded stamps, audit trail entries, and state transitions as the existing CLI tools, with clear visual confirmation or error feedback.
  - **Independent Test:** Create a task with a draft plan and a pending learning proposal; accept the plan and apply/reject the learning from the UI; verify resulting files pass existing validation checks and append matching audit entries.

- **US4 (Priority: P3): Live Metrics, Event Stream & Knowledge Graph Explorer**
  - **Journey:** The operator opens panels showing live delivery metrics (verify queue length, first-pass rate, stale tasks, failure codes), a filterable real-time operational event stream, and an interactive visual explorer for the town learning graph. The operator can switch visual themes (matching the town's four palettes) and persist layout and theme preferences locally.
  - **Independent Test:** Trigger task transitions and verify metrics, event feed rows, and graph views update live; switch themes and reload to confirm persistence.

- **US5 (Priority: P3): Reusable Mini-App Extension Kit**
  - **Journey:** A developer creates a new self-contained mini-app panel with declared metadata, capability requirements, and mount/unmount lifecycle hooks, registers it in the cockpit host, and interacts with town state and live updates without modifying server internals.
  - **Independent Test:** Register a minimal sample panel using the extension contract, verify it renders inside the dockable shell, receives live state updates, and is blocked from mutations it did not declare.

### A4. Functional Requirements (Tech-Agnostic)
- **FR-001:** System MUST operate strictly on the local machine (`loopback-only`) and require a per-launch session credential before serving data, live streams, or actions.
- **FR-002:** System MUST reject cross-origin mutation and live-stream upgrade attempts from untrusted origins.
- **FR-003:** System MUST list and stream both externally managed workspace panes and browser-started interactive panes under one unified pane view.
- **FR-004:** System MUST default every browser terminal pane to Read-Only (Observe) mode and enforce lock state on the server so keystrokes to locked panes are rejected.
- **FR-005:** System MUST preserve bounded recent terminal output (scrollback) per web-managed pane so browser reloads do not lose active session context.
- **FR-006:** System MUST keep the existing repository files (`work/`, `memory/`, `temp/events.jsonl`, `town/`) as the sole source of truth without creating a separate database.
- **FR-007:** System MUST execute all task and learning mutations through the same validation, locking, and audit-logging rules as the existing CLI workflows, and MUST NEVER allow bypassing independent verification or scope rules.
- **FR-008:** System MUST redact known secret patterns (API keys, bearer tokens, private keys) from outbound views and logs while keeping local workspace paths readable for the local operator; shareable exports MUST strip local paths and user identifiers.
- **FR-009:** System MUST store only layout geometry and visual theme preference in browser storage — never credentials, task contents, memory notes, or terminal output.
- **FR-010:** System MUST degrade gracefully when the optional host multiplexer (`hc`) is unavailable, still serving the board, gates, metrics, and web-started terminal panes with a clear non-blocking status indicator.
- **FR-011:** System MUST cleanly terminate all browser-started child terminal processes on server shutdown so no orphaned processes remain.
- **FR-012:** System MUST propagate panel resize events to the underlying terminal session and support smooth animations and keyboard navigation between docked panels without hijacking typing when a terminal pane is unlocked.

### A5. Key Entities
- **Pane:** Unified terminal target (`id`, `source` = host-managed | web-managed, `title`, `status`, `cwd`, `cols`, `rows`, `locked`, `capabilities`).
- **Work Item / Board Row:** Projected task state (`id`, `title`, `project`, `kind`, `role`, `state`, `owner`, `updated`) plus linked artifacts (`intent`, `spec`, `plan`, `task`, `report`, `verify`, `facts`, `handoff`, `log`).
- **Human Gate:** Actionable approval item (`id`, `gateType` = intent | spec | plan | awaiting_user | learning, `title`, `project`, `summary`, `targetPath`, `createdAt`).
- **Town Event:** Operational audit record (`ts`, `type`, `actor`, `state`, `detail`, `source`, `meta`).
- **Town App Definition:** Registered mini-app module (`id`, `title`, `icon`, `capabilities`, `defaultPlacement`, `mount`, `unmount`).

### A6. Non-Goals (Explicit Exclusions for v1)
- No remote/LAN/internet exposure (`0.0.0.0`) or multi-user authentication.
- No desktop packaging (Electron/Tauri) or mobile/touch layout.
- No relational/document database for tasks or layouts.
- No in-browser code editor or git merge/push UI (ship approvals only record gate state or hand back to master).
- No changes to existing agent boot surfaces (`AGENTS.md`, `town/BOOT.md`, `town/RULES.md`, `town/roles/*`).

### A7. Measurable Success Criteria (Tech-Agnostic)
- **SC-001:** Starting the local UI reaches ready-to-use state in under 1.5 seconds on Windows.
- **SC-002:** External task state changes appear on the live Task Board within 300ms.
- **SC-003:** Six concurrent streaming agent terminal panes remain responsive (`>= 30fps`, zero dropped connections, bounded scrollback memory).
- **SC-004:** 100% of unauthenticated requests, invalid-origin mutations, and keystrokes sent to locked panes are rejected with explicit error codes.
- **SC-005:** 100% of UI-triggered task and learning actions pass existing repository validation and produce complete audit logs.
- **SC-006:** Adding the interactive UI causes zero increase in per-role agent boot tokens (`<= 2500` tokens).

---

## PART B — Locked Technical Architecture & Contracts (HOW — for `$speckit-plan`)

All stack choices below are **final**. Do not ask the user to choose between frameworks.

### B1. Locked Stack Table

| Layer | Choice | Exact Package / API | Explicit Contract & Constraints |
| :--- | :--- | :--- | :--- |
| **Runtime & Workspaces** | Bun workspaces | `"workspaces": ["apps/*"]` (requires Bun `>= 1.3.14` for Windows ConPTY `Bun.Terminal`) | Single runtime; no Vite/Webpack/Node build chain. |
| **Server & Bundler** | Native `Bun.serve()` | HTML route imports + built-in `/ws` WebSocket + `bun --hot` | Bind strictly `127.0.0.1`, port `Number(process.env.AI_TOWN_UI_PORT ?? 4173)`. Serve `.wasm` assets with `Content-Type: application/wasm`. |
| **UI Framework** | Preact + Signals | `preact`, `@preact/signals` | JSX via `"jsx": "react-jsx"`, `"jsxImportSource": "preact"`. |
| **Styling** | Tailwind CSS v4 | `tailwindcss` + `bun-plugin-tailwind` in `bunfig.toml` (`[serve.static] plugins = ["bun-plugin-tailwind"]`) | Phase 0 check: verify `bun-plugin-tailwind` compatibility with installed Tailwind v4; if version-mismatched, swap to `tailwindcss-bun-plugin` in `bunfig.toml`. Map `@theme` CSS variables directly from `THEMES` and `TONE_RGB` in `scripts/lib/ascii-ui.ts` (`sunset`, `cyber`, `matrix`, `mono`). |
| **Motion** | GSAP (free license) | `gsap` (core + `Flip`) | Panel focus/transition animations, gate approval feedback, subtle alert pulses. Respect `prefers-reduced-motion`. |
| **Dockable Layout** | Dockview Vanilla TS | `dockview-core` (**NOT** `dockview` / `dockview-react`, which pull in React) | Use `createDockview()` + `IContentRenderer` adapter mounting Preact roots via `render()`. Set `renderer: 'always'` on terminal panels so tab switches do **not** destroy live terminal DOM/WASM state. Bind focus/split/zoom shortcuts from `configs/herdr/keys.json` only when no terminal is unlocked/focused. |
| **Browser Terminal** | Ghostty WASM | `ghostty-web` (`await init()`, `new Terminal(...)`) | Isolated behind `<TownTerminal />` in `apps/sdk/src/ui/`. **Phase 0 Kill-Switch:** benchmark 6 simultaneous streaming panes in Dockview; if WASM memory/stability fails, swap the single adapter file to `@xterm/xterm` + `@xterm/addon-fit` without changing any caller. |
| **Server Terminal Bridge** | Hybrid `TerminalProvider` | 1) `HerdrDriver` wrapping `createRuntimeAdapter()` (`scripts/adapters/runtime-adapter.ts`) + 2) `BunPtyDriver` using `Bun.spawn({ terminal })` | Unified IDs: `herdr:<paneId>` and `pty:<id>`. **HerdrDriver:** if Phase 0 confirms native live stream on installed `hc`, use it; otherwise use adaptive diff-polling (`hc read` @ 250ms focused / 1000ms visible / paused hidden) + `hc send` when unlocked. **BunPtyDriver:** 100 KB / 2,000-line ring buffer per PTY, clean kill on `SIGINT`/`SIGTERM`, document Windows ConPTY SGR mouse-tracking limitation (`?1000h`/`?1006h`). |
| **Transport** | 1 Multiplexed WebSocket | `ws://127.0.0.1:<port>/ws` | Single socket for `town` events + all `term:<id>` channels; subscribe/unsubscribe per channel; 16ms output frame coalescing; exponential-backoff auto-reconnect. |
| **Validation** | Valibot | `valibot` | Validates all HTTP request bodies, WS frames, and `defineTownApp()` manifests. |

### B2. Exact Workspace Layout

```text
ai-town/
├── bunfig.toml                        # [serve.static] plugins = ["bun-plugin-tailwind"]
├── package.json                       # Add workspaces + ui / test:apps / typecheck:apps scripts
├── tsconfig.json                      # UNCHANGED (root Node/Bun scripts only)
├── scripts/lib/                       # EXISTING — single source of truth
│   ├── task-model.ts                  # Extract collectBoard() here from scripts/cli/task.ts
│   └── common.ts                      # Single state-path resolver (ready for future $AI_TOWN_HOME)
└── apps/
    ├── sdk/                           # @ai-town/sdk
    │   ├── package.json
    │   ├── tsconfig.json              # strict, exactOptionalPropertyTypes, noUncheckedIndexedAccess
    │   └── src/
    │       ├── core/                  # Bun-only: reads scripts/lib/*, TownBus (debounced fs.watch), CLI mutation runner
    │       ├── terminal/              # Bun-only: TerminalProvider, HerdrDriver (wraps runtime-adapter.ts), BunPtyDriver
    │       ├── client/                # Browser-safe: typed HTTP client + multiplexed WS client
    │       ├── contract/              # Shared: defineTownApp(), Capability union, Valibot HTTP/WS schemas
    │       └── ui/                    # Browser: <TownTerminal/>, Dockview Preact bridge, ascii-ui CSS theme tokens
    ├── server/                        # @ai-town/server
    │   ├── package.json
    │   ├── tsconfig.json
    │   └── src/
    │       ├── index.ts               # Bun.serve() entry (HTML routes, API, /ws, WASM static, graceful shutdown)
    │       ├── security.ts            # Per-launch token, cookie exchange, Host/Origin check, secret redaction
    │       ├── routes/                # board.ts, tasks.ts, gates.ts, panes.ts, metrics.ts, memory.ts, events.ts
    │       └── ws.ts                  # Multiplexed channel router + server-side pane lock enforcement + 16ms batching
    └── cockpit/                       # @ai-town/cockpit
        ├── package.json
        ├── tsconfig.json              # lib: ES2023+DOM, jsx: react-jsx, jsxImportSource: preact, moduleResolution: Bundler
        └── src/
            ├── index.html             # Bun HTML entrypoint
            ├── main.tsx               # Preact root + Dockview host + top status/theme bar + command bar
            ├── styles/app.css         # @import "tailwindcss"; + dockview-core CSS + ascii-ui @theme palettes
            └── panels/                # Each registered via defineTownApp()
                ├── terminal-wall.tsx  # Pane list + individual terminal panel (Lock/Unlock + Spawn modal)
                ├── task-board.tsx     # Live board + Task Inspector tabs (task/plan/report/verify/facts/log)
                ├── human-gates.tsx    # Intent/spec/plan accept + awaiting_user reply + learning review
                ├── metrics.tsx        # Live town-metrics charts & cards
                └── memory-graph.tsx   # Event stream filter + interactive learning-graph canvas/SVG
```

### B3. Exact Integration with Existing `ai-town` Modules (Zero Guesswork)

| Concern | Exact Repo Module | Exact Integration Pattern |
| :--- | :--- | :--- |
| **Board & Task Reads** | `scripts/lib/task-model.ts` + `scripts/cli/task.ts` | Move `collectBoard(root)` and `BoardRow` from `scripts/cli/task.ts` into `scripts/lib/task-model.ts` (re-export / call from `task.ts`). `apps/sdk/core` imports `collectBoard`, `readMarkdownDoc`, `readFacts`, `getTaskDir`, `getTaskLogPath` directly. |
| **Task Mutations** (`accept`, `resume`, `block`, `ready`, etc.) | `scripts/cli/task.ts` | Spawn `bun scripts/cli/task.ts <subcmd> ... --json` via `Bun.spawn` (`cwd: root`) so 100% of `withLock`, DoR, transition guards, callbacks, and `log.jsonl`/`events.jsonl` behavior stays identical. Human accepts pass `--by user --confirm-user`. |
| **Learning Review & Apply/Reject** | `scripts/lib/learning.ts` + `scripts/cli/learning.ts` | Read status/pending proposals via `scripts/lib/learning.ts`; execute `apply`/`reject` via `bun scripts/cli/learning.ts apply|reject ... --role master --json`. |
| **Metrics** | `scripts/cli/town-metrics.ts` | Import exported `computeMetrics(root)` directly (zero duplication). |
| **Events** | `scripts/lib/event-log.ts` | Import `queryEvents`, `readEvents`, `getEventLogPath` directly; watch `temp/events.jsonl` in `TownBus`. |
| **Learning Graph** | `scripts/lib/learning-graph.ts` | Read `memory/graph/graph.json` via existing loader; trigger rebuild via `bun scripts/cli/memory-graph.ts build`. |
| **Herdr Panes** | `scripts/adapters/runtime-adapter.ts` | `HerdrDriver` wraps `createRuntimeAdapter({ root })` — inherits `READY`/`DEGRADED`/`MISSING`/`DISABLED` states and Windows `os error 5` handling. |
| **Themes** | `scripts/lib/ascii-ui.ts` | Mirror exact RGB values from `THEMES` (`sunset`, `cyber`, `matrix`, `mono`) and `TONE_RGB` (`ok`, `warn`, `err`, `info`, `muted`) into `apps/sdk/src/ui/themes.css`. |
| **State Path Resolution** | `scripts/lib/common.ts` | Route all `work/`, `temp/`, `memory/`, `.personal/` reads through a single `resolveTownPaths(root)` helper in `apps/sdk/src/core/paths.ts` (reading `process.env.AI_TOWN_HOME` when later adopted). |

### B4. Security & Redaction Specification (Exact Implementation Rules)

1. **Startup Token & Cookie Exchange:**
   - Generate 32-byte random hex token at server boot (`crypto.randomBytes(32).toString('hex')`). Print `http://127.0.0.1:<port>/?token=<TOKEN>` to stdout only (never write token to disk or `events.jsonl`).
   - `GET /?token=<TOKEN>`: verify with `crypto.timingSafeEqual`, set `Set-Cookie: ai_town_session=<TOKEN>; HttpOnly; SameSite=Strict; Path=/`, return `302 Location: /` (strips token from URL/history).
   - Every `/api/*` route and `/ws` upgrade validates `ai_town_session` cookie (`401 Unauthorized` on failure).
2. **Host & Origin Verification:**
   - Validate `Host` is `127.0.0.1:<port>` or `localhost:<port>`.
   - On all non-GET HTTP requests and `/ws` upgrades, validate `Origin` exactly equals `http://127.0.0.1:<port>` or `http://localhost:<port>` (`403 Forbidden` on mismatch or missing Origin).
3. **Server-Side Pane Lock:**
   - Every pane initializes with `locked: true` in server memory.
   - WS `term:input` frames for a locked pane MUST be dropped and return `{ ch: 'term:<id>', type: 'error', code: 'PANE_LOCKED' }`.
   - Unlocking/locking requires an explicit authenticated action (`POST /api/panes/:id/lock` with `{ locked: boolean }`).
4. **Redaction Split:**
   - **Live UI / API / Terminal Streams:** Apply `redactSecrets()` (`scripts/lib/guardrails-core.ts`) to strip API keys, Bearer tokens, and private keys without mangling local file paths or breaking ANSI CSI escape sequences.
   - **Shareable Exports (Copy Diagnostic / Export Report):** Apply full `redactText()` (`scripts/lib/redact.ts`) to strip home paths, usernames, and project identifiers.

### B5. Repo Hygiene & Verification Gates (Must Be Included in `tasks.md`)

- `.gitignore`: add `apps/*/dist/`.
- `package.json`: add `"workspaces": ["apps/*"]`, `"ui": "bun run --cwd apps/server dev"`, `"test:apps": "bun test ./apps/"`, `"typecheck:apps": "bunx tsc -p apps/sdk/tsconfig.json --noEmit && bunx tsc -p apps/server/tsconfig.json --noEmit && bunx tsc -p apps/cockpit/tsconfig.json --noEmit"`.
- `scripts/cli/manifest.ts`: add `'apps'` to `MANAGED_DIRS`, skip `'dist'` in `walkFiles()`, and refresh `temp/manifest.system.json` (`bun scripts/cli/manifest.ts --write`).
- `scripts/cli/leak-check.ts`: add `rel.startsWith('apps/')` to `inScope()` (skipping `dist/` and `node_modules/`).
- **Mandatory Verification Suite:** `bun test ./tests/` + `bun run test:apps` + `bun run typecheck` + `bun run typecheck:apps` + `bun run check` + `bun scripts/cli/leak-check.ts` + `bun scripts/cli/doctor.ts boot-tokens` (`<= 2500` per role).

---

## PART C — Exact Execution Checklist for `agy`

1. Load `skills/spec-kit/SKILL.md` and read only the active reference file per step.
2. **Step 1 (`$speckit-constitution`):** Populate `.specify/memory/constitution.md` from `AGENTS.md` + `town/RULES.md` if placeholders are still present.
3. **Step 2 (`$speckit-specify`):** Generate `specs/<NNN>-interactive-town-ui/spec.md` using **Part A only** (keep `spec.md` 100% tech-agnostic so `checklists/requirements.md` passes cleanly).
4. **Step 3 (`$speckit-plan`):** Use **Part B** to populate `plan.md`, `research.md`, `data-model.md`, `contracts/`, and `quickstart.md`.
   - In **Phase 0 (`research.md`)**, run empirical checks on this machine and record exact command outputs:
     1. `bun --version` (confirm `>= 1.3.14` and smoke-test `Bun.spawn({ terminal })` on Windows ConPTY).
     2. `hc --help` / `hc ls --json` (confirm whether installed `hc` has streaming observe/control or uses `hc read` + `hc send` fallback).
     3. Verify `bun-plugin-tailwind` vs `tailwindcss` v4 with `Bun.serve()` HTML import + Preact JSX.
     4. Verify `ghostty-web` local `.wasm` loading and 6-pane stability in `dockview-core` (`renderer: 'always'`) vs `@xterm/xterm` fallback decision.
   - In **Phase 1 (`contracts/`)**, define exact schemas for: REST endpoints (`openapi` or JSON schemas), multiplexed `/ws` frame types, `defineTownApp()` TypeScript interface, and `TerminalProvider` driver interface.
5. **Step 4 (`$speckit-tasks`):** Generate `tasks.md` organized by Setup -> Foundational -> US1..US5 -> Polish/Hygiene, with `[P]` parallel markers and exact repo-relative file paths.
6. **STOP AND REPORT:** Present a concise summary of generated paths, Phase 0 empirical findings, and any Constitution/Checklist items for user approval before starting `$speckit-implement`.