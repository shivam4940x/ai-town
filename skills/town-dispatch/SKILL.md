---
name: town-dispatch
description: Orchestrate AI Town agents via Herdr (`hc`) using structured task briefs and reports, respecting whichever harness is configured as `master` and local role assignments.
---

# Town Dispatch (`hc`)

Use this skill whenever the configured **`master`** (Coordinator/Lead - any supported harness: `agy`, `claude`, `opencode`, `kilo`, `pi`, `hermes`) delegates recon, implementation, review, or ops tasks across installed AI Town harnesses:
- **Core Infrastructure:** `hc` (Herdr), `node`, `git`, `npx`.
- **Supported Harnesses:** `agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude` (each takes whatever role is configured in `.personal/local.config.json`).

> **Onboarding & Availability Gate:**
> 1. Check `.personal/local.config.json` (`roles`). If missing or empty (`{}`), stop and guide user to choose `master` and configure `roles` + `personalization` (or run `bun scripts/cli/bootstrap.ts --master <harness>`).
> 2. Always check `temp/device-status.json` (or `hc ls`) before dispatching so unavailable harnesses are skipped on secondary machines.

## Dispatch Modes

Pick the lightest mode that fits:

| Mode | When | Pattern |
|---|---|---|
| **Single brief** | One scoped task, one owner | Write brief -> dispatch -> collect report |
| **Parallel recon / research fanout** | Need facts from multiple areas/sources | Multiple read-only scouts, each with narrow question + claim/report schema; merge in main session |
| **Parallel implementation** | Independent tasks or separate worktrees | One writer per worktree; never two writers in same git worktree |
| **Critic panel / review** | Risky plan, spec, or diff | Independent reviewers/critics produce findings; main session dedupes, ranks, decides |

## Research Fanout Pattern

Use for codebase recon, doc research, option comparison, incident fact gathering. **Do not import LifeOS JS workflow runtime; use as dispatch/runbook pattern.**

1. **Define question and deadline.** State what decision research informs and when to stop.
2. **Split into narrow scouts.** Each gets one area/question, allowed sources/tools, explicit "do not implement" constraint.
3. **Require structured claims, not prose dumps.** Each scout report: `Question`, `Facts found` (paths/URLs/commands/evidence), `Claims` (claim, confidence, evidence, caveat), `Unknowns / not checked`.
4. **Fail open.** If scout stalls/fails, proceed with available reports and name gap. Don't block on one missing scout unless hard gate.
5. **Verify by stakes.** Low-stakes: light spot-checks. High-stakes: run skeptic pass — another read-only agent falsifies key claims or finds counterevidence.
6. **Merge in main session.** Deduplicate claims, keep conflicts visible, separate facts from hypotheses, decide or ask user on material tradeoffs.

**Guardrails:** scouts read-only/report-only (`temp/reports/`); no scout writes `memory/`; no scout makes product decisions; cite evidence; mark uncertainty; default-exclude generated/cached dirs (`.git/`, `node_modules/`, `build/`, `.dart_tool/`, `dist/`, caches, venvs); ask user explicit permission before inspecting any. Graphify writes subagent-only: on Graph Refresh brief, scout writes only target repo's `graphify-out/` and runs graph build/refresh after writer finishes; Master/writers never run directly.

## Execution Pattern

1. **Preflight**: confirm `roles`, check `hc ls` / `temp/device-status.json`, run `bun scripts/cli/scan-conflicts.ts --json`, map work to existing panes (§4.12) — reuse before spawn.
2. **Write brief** in `temp/tasks/` with scope, constraints, output path, deadline, claim/report schema. If project has memory, run `bun scripts/cli/project-context.ts --project <name> --strict-freshness`; include only that output. If strict mode exits 2, keep warning, don't rely on omitted files. Never paste personal prefs or unfiltered memory.
3. **Dispatch fire-and-forget:** send the brief via `hc send`, then continue with other work. Do not run `hc wait` or poll in the same turn; the worker writes the report and calls back.
4. **Collect passively:** read `temp/reports/<id>-<role>.md` or the event log when you need the result. Dedup claims, mark conflicts, skeptic pass when stakes high. Workers propose learnings; only master/ops promote to `memory/town/LEARNINGS.md`.
5. **Refresh Graph:** After repo changes, dispatch Graph Refresh to pi/kilo/any — never run Graphify yourself. Runs `graphify update <repo-root>`, records command/result. Never concurrent with writer in same worktree.
6. **Close** by acknowledging completion, persisting learnings if memory-worthy (write-gate: only master/ops write `memory/`), and running `bun scripts/cli/skill-audit.ts` when skill adoption matters for the wave.

### Dispatch rules (mandatory)

- **Master:** fire-and-forget. `hc send` the brief, record the task id/pane, and continue. Never block the master turn on `hc wait` or a polling loop unless the result gates the next action.
- **Task taker:** execute, write the report, then send exactly one callback: `hc send <master-pane> "DONE <id>-<role>"` or `hc send <master-pane> "ASSIST <id>-<role>: <blocker>"`. Mandatory; no callback means the task is not closed.
- **Busy master/closure:** still send (Herdr queues it); if `hc send` fails, write the report, retry once, leave the path. Closed = report exists + callback sent/acknowledged, not master waiting.

## Brief Template (`<AI_TOWN_ROOT>/temp/tasks/<id>-<role>.md`)

```markdown
# Task <id>: <Short Title>
- **Master / Coordinator:** <master-harness (pane-id)>
- **Harness / Role:** <configured-harness (configured-role)>
- **Status:** <idle|running|done|blocked> — owner updates before every `hc send`
- **Skills:** <skill names loaded, or `none` + why>
- **Reuse:** `<pane-id>` reused, or `new spawn: <reason>`
- **Master Pane:** `<HC_TERMINAL_ID>`
- **Model Tier:** `fast|medium|high`
- **Model:** `<model from model-router>`
- **Session:** `new` (no `--continue`/`-c`); reuse only if same tier/model/context and budget
- **Callback:** `hc send <master-pane> "DONE <id>-<role>"` or `"ASSIST <id>-<role>: <blocker>"` — mandatory; no reply means the task is not closed.
- **Target Repo / Paths:** <absolute path(s)>
- **Project Memory:** `<name>` or `none`
- **Report Path:** `<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`
- **Graph Refresh:** `none` or `<repo-root>` (dispatch after writer; scouts write `graphify-out/`)
- **Loop Breaker:** Self-heal a missing parent dir/temp path once, then max 2 failed attempts before `## Assistance Request` + `ASSIST ...` to Master. Ask a peer pane first for technical/context help; Master for permissions/scope. See `skills/agent-communication`.

## Goal
<Clear, single-purpose objective.>

## Project Context
<Only `bun scripts/cli/project-context.ts --project <name> --strict-freshness` output, or "none". No personal prefs. If strict mode omits file, keep warning.>

## Constraints & Out-of-Scope
- Enforce role boundaries / Single-writer / Memory write-gate
- Default-exclude `.git/`, `node_modules/`, `build/`, `.dart_tool/`, `dist/`, `out/`, caches, venvs. Need one? Name exact path + reason; worker gets explicit user permission.
- Workers propose evidence-backed learnings; only master/ops promote.

## Acceptance Criteria
- <Concrete, verifiable checks.>
```

Briefs wire into `skills/town-auto/SKILL.md` and `bun scripts/cli/town-loop.ts` for autonomous wave tracking and `ASSIST` circuit-breaking.

Dispatch rule: brief without Status line is not dispatchable. Sender sets status before `hc send`; worker updates when done/blocked; every `hc send` names task id and current status word.

## Report Template (`<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`)

```markdown
# Report <id>: <Short Title> — Callback: <DONE|ASSIST> to `<master-pane>` via `hc send` at <time>; report `<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`.

## Findings / Changes
- <Concise bullet summary>

## Skills Used
- Loaded: <names> — <why this task matched>
- Considered / not loaded: <names> — <why not>

## Files Touched or Referenced
- `<path>` — <why>

## Blockers / Risks
- None (or list)

## Assistance Request (only if stuck after 2 attempts)
- **Blocker / Error:** <exact symptom or error>
- **Tried:** <2 attempts summary>
- **Needed from Master:** <missing context, split, permission, or escalation>

## Verification
- `<command>` — <result>
- `graphify update <repo-root>` — <exit code / result; required after repo changes, including "no changes">

## Learning Proposal (optional)
- **Trigger:** failure / user correction / repeated friction
- **Project scope:** `project:<name>`
- **Symptom:** <what went wrong>
- **Evidenced root cause:** <cause verified against code/tests/logs>
- **Prevention:** <specific change or check>
- **Verification:** <command/test that proves it>
- **Confidence:** high / medium / low

> Optional and evidence-backed only. Do not persist one-off corrections or global personal preferences to project memory; project facts stay in project memory and lessons/improvements go to `memory/town/LEARNINGS.md`. Only master/ops promote after review.
```

## Herdr (`hc`) Dispatch Rules

0. **Reuse before spawn (mandatory):** run `hc ls --table` and `bun scripts/cli/town-status.ts` first. If pane already owns this task/repo/role, `hc send` it the brief instead of launching another. Spawn only when no live pane fits, never spawn for command/status checks Master can run directly. Model/context fit is part of reuse: same tier/model and within budget; otherwise spawn a new pane/session with the explicit model. Do not blindly reuse an idle opencode session.
1. **Launch in background (`--bg`)** when spawning harness pane (add `--exclude-tools edit,write` for read-only scout if supported):
   ```sh
   hc run --bg --name <agent> --cwd <AI_TOWN_ROOT_or_project_repo> <agent>
   hc wait <agent>
   ```
2. **Dispatch brief** to live pane with `hc send`. For explicit callback, resolve Master's pane ID via `hc ls` (or `$env:HC_TERMINAL_ID` / `$HC_TERMINAL_ID` inside Herdr pane), pass literal pane ID (e.g. `<pane-id>`), tell worker to run `hc send` via its shell/bash tool:
   ```sh
   hc send <agent> "Read <AI_TOWN_ROOT>/temp/tasks/<id>-<role>.md, execute within your configured role boundaries, write your report to <AI_TOWN_ROOT>/temp/reports/<id>-<role>.md, and notify Master by running in bash/shell: hc send <master-pane-id> 'Done <id>-<role>'"
   ```
3. **Collect results** without polling loops:
   - Preferred: `hc wait <agent>` (or `hc wait --children any`) from Master pane — no callback needed. Then read `hc read --lines 60 <agent>` and `<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`.
4. **Never nest `tmux` inside Herdr panes** so OSC status indicators (`idle`, `working`, `blocked`, `done`) stay visible.
5. **Respect Guardrails & Personalizations:** Enforce Single-Writer Rule, Memory Write-Gate, user preferences in `.personal/local.config.json` (`personalization`).

## Fallback When `hc` Is `MISSING` or `DEGRADED` (`os error 5`)

- If `hc.exe` not on `PATH` (`MISSING`) or Windows named-pipe ACL/elevation mismatch blocks `hc ls --json` (`Access is denied` / `os error 5` -> `DEGRADED`), `RuntimeAdapter` (`scripts/adapters/runtime-adapter.ts`) falls back to manual/shell mode without failing.
- In fallback: write structured brief to `temp/tasks/<id>-<role>.md` as usual, print exact command/prompt for user to run in separate terminal (or run non-interactive build/test via shell), collect worker output from `temp/reports/<id>-<role>.md`.
