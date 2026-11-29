---
name: town-dispatch
description: Orchestrate AI Town agents via Herdr (`hc`) using structured task briefs and reports, respecting whichever harness is configured as `master` and local role assignments.
---

# Town Dispatch (`hc`)

Use this skill whenever the configured **`master`** (Coordinator/Lead — any supported harness: `agy`, `claude`, `opencode`, `kilo`, `pi`, or `hermes`) delegates recon, implementation, review, or ops tasks across installed AI Town harnesses:
- **Core Infrastructure:** `hc` (Herdr), `node`, `git`, `npx`.
- **Supported Harnesses:** `agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude` (each takes whatever role is configured in `local.config.json`).

> **Onboarding & Availability Gate:**
> 1. Check `local.config.json` (`roles`). If `roles` is missing or empty (`{}`), **stop and guide the user to choose a `master` and configure `roles` and `personalization`** (or run `node scripts/bootstrap.mjs --master <harness>`) before dispatching work.
> 2. Always check `temp/device-status.json` (or `hc ls`) before dispatching so unavailable harnesses are skipped gracefully on secondary machines.

## Brief Template (`<AI_TOWN_ROOT>/temp/tasks/<id>-<role>.md`)

```markdown
# Task <id>: <Short Title>
- **Harness / Role:** <configured-harness (configured-role)>
- **Target Repo / Paths:** <absolute path(s)>
- **Report Path:** `<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`

## Goal
<Clear, single-purpose objective.>

## Constraints & Out-of-Scope
- <Enforce configured role boundaries / Single-writer / Memory write-gate>

## Acceptance Criteria
- <Concrete, verifiable checks.>
```

## Report Template (`<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`)

```markdown
# Report <id>: <Short Title>

## Findings / Changes
- <Concise bullet summary>

## Files Touched or Referenced
- `<path>` — <why>

## Blockers / Risks
- None (or list)

## Verification
- `<command>` — <result>
```

## Herdr (`hc`) Dispatch Rules

1. **Launch in background (`--bg`)** when spawning a harness pane (add `--exclude-tools edit,write` when launching a read-only scout if supported by that harness):
   ```sh
   hc run --bg --name <agent> --cwd <AI_TOWN_ROOT_or_project_repo> <agent>
   hc wait <agent>
   ```
2. **Dispatch a brief** to a live pane with `hc send`. If you want an explicit callback, resolve Master's pane ID first via `hc ls` (or `$env:HC_TERMINAL_ID` / `$HC_TERMINAL_ID` when inside a Herdr pane), pass that **literal pane ID** (e.g. `<pane-id>`), and tell the worker to run `hc send` via its **shell/bash tool**:
   ```sh
   hc send <agent> "Read <AI_TOWN_ROOT>/temp/tasks/<id>-<role>.md, execute within your configured role boundaries, write your report to <AI_TOWN_ROOT>/temp/reports/<id>-<role>.md, and notify Master by running in bash/shell: hc send <master-pane-id> 'Done <id>-<role>'"
   ```
3. **Collect results** without polling loops:
   - Preferred: use `hc wait <agent>` (or `hc wait --children any`) from the Master pane—no callback needed. Then read `hc read --lines 60 <agent>` and `<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`.
4. **Never nest `tmux` inside Herdr panes** so Herdr's OSC status indicators (`idle`, `working`, `blocked`, `done`) stay visible.
5. **Respect Guardrails & Personalizations:** Enforce the Single-Writer Rule, Memory Write-Gate, and any user preferences in `local.config.json` (`personalization`).

## Fallback When `hc` Is `MISSING` or `DEGRADED` (`os error 5`)

- If `hc.exe` is not on `PATH` (`MISSING`) or Windows named-pipe ACL/elevation mismatch blocks `hc ls --json` (`Access is denied` / `os error 5` -> `DEGRADED`), `RuntimeAdapter` (`scripts/adapters/runtime-adapter.mjs`) falls back to manual/shell mode without failing.
- In fallback mode: write the structured brief to `temp/tasks/<id>-<role>.md` as usual, print the exact command/prompt for the user to run in a separate terminal (or run non-interactive build/test commands via shell), and collect the worker's output from `temp/reports/<id>-<role>.md`.
