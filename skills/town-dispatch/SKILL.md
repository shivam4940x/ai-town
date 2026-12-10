---
name: town-dispatch
description: Orchestrate AI Town agents via Herdr (`hc`) using structured task briefs and reports, respecting whichever harness is configured as `master` and local role assignments.
---

# Town Dispatch (`hc`)

Use this skill whenever the configured **`master`** (Coordinator/Lead - any supported harness: `agy`, `claude`, `opencode`, `kilo`, `pi`, `hermes`) delegates recon, implementation, review, or ops tasks across installed AI Town harnesses:
- **Core Infrastructure:** `hc` (Herdr), `node`, `git`, `npx`.
- **Supported Harnesses:** `agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude` (each takes whatever role is configured in `.personal/local.config.json`).

> **Onboarding & Availability Gate:**
> 1. Check `.personal/local.config.json` (`roles`). If `roles` is missing or empty (`{}`), **stop and guide the user to choose a `master` and configure `roles` and `personalization`** (or run `bun scripts/bootstrap.ts --master <harness>`) before dispatching work.
> 2. Always check `temp/device-status.json` (or `hc ls`) before dispatching so unavailable harnesses are skipped gracefully on secondary machines.

## Dispatch Modes

Pick the lightest mode that fits:

| Mode | When | Pattern |
|---|---|---|
| **Single brief** | One scoped task, one owner | Write brief -> dispatch -> collect report |
| **Parallel recon / research fanout** | Need facts from multiple areas/sources | Multiple read-only scouts, each with a narrow question and claim/report schema; merge in main session |
| **Parallel implementation** | Independent tasks or separate worktrees | One writer per worktree; never two writers in same git worktree |
| **Critic panel / review** | Risky plan, spec, or diff | Independent reviewers/critics produce findings; main session dedupes, ranks, and decides |

## Research Fanout Pattern (LifeOS-inspired, ai-town adapted)

Use for codebase recon, doc research, option comparison, or incident fact gathering. **Do not import LifeOS JS workflow runtime; use this as a dispatch/runbook pattern.**

1. **Define the question and deadline.** State what decision the research informs and when to stop.
2. **Split into narrow scouts.** Each scout gets one area/question, allowed sources/tools, and an explicit "do not implement" constraint.
3. **Require structured claims, not prose dumps.** Each scout report should include:
   - `Question`
   - `Facts found` (file paths/URLs/commands/evidence)
   - `Claims` (claim, confidence, evidence, caveat)
   - `Unknowns / not checked`
4. **Fail open.** If a scout stalls/fails, proceed with available reports and name the gap. Do not block the whole decision on one missing scout unless it is a hard gate.
5. **Verify by stakes.** For low-stakes recon, light spot-checks. For high-stakes decisions, run a skeptic pass: another read-only agent tries to falsify the key claims or find counterevidence.
6. **Merge in the main session.** Deduplicate overlapping claims, keep conflicts visible, separate facts from hypotheses, then decide or ask the user only on material tradeoffs.

**Guardrails:** scouts are read-only/report-only (`temp/reports/`); no scout writes to `memory/`; no scout makes product decisions; cite evidence; mark uncertainty; default-exclude generated/cached/dependency directories (`.git/`, `node_modules/`, `build/`, `.dart_tool/`, `dist/`, caches, venvs) and ask the human user for explicit permission before inspecting any of them. Graphify writes are subagent-only: on an explicit Graph Refresh brief, a scout may write only the target repo's `graphify-out/` and run graph build/refresh commands after the writer finishes; Master and writers never run them directly.

## Execution Pattern

1. **Preflight**: confirm `roles` configured, check `hc ls` / `temp/device-status.json`, run `bun scripts/scan-conflicts.ts --json` before risky fanout/dispatch, and map planned work onto panes that already exist (§4.12) — reuse before you consider a spawn.
2. **Write brief** in `temp/tasks/` with clear scope, constraints, output path, deadline, and claim/report schema when using fanout. If the task targets a project with memory, run `bun scripts/project-context.ts --project <name> --strict-freshness` and include **only that output** in the brief. If strict mode exits 2, keep the omission warning in the brief, do not rely on omitted files, and proceed without that memory only when the task does not depend on it. Never paste personal preferences, neighboring project notes, or unfiltered shared memory into a brief.
3. **Dispatch** via `hc send <pane-or-session> -- "Read and execute <AI_TOWN_ROOT>/temp/tasks/<id>-<role>.md"`. Reuse an existing pane whenever it fits (§4.12); only `hc run` a new harness when nothing live can take the brief, and note `Reuse:`/`New spawn:` in the plan.
4. **Collect reports** from `temp/reports/`. For fanout/critic panels, dedupe claims, mark conflicts, and run a skeptic pass when stakes are high. Worker reports may propose learnings, but only `master`/`ops` verify and promote them into town memory (`memory/town/LEARNINGS.md`), plus a Tier 3 copy when useful.
5. **Refresh Graph:** After repository changes are complete and the writer has handed off, always dispatch a dedicated Graph Refresh brief to pi/kilo/any available harness — never run a Graphify write yourself. It runs `graphify update <repo-root>` (or extract + cluster-only when none exists) and records the command/result. Completion criterion: the refresh exits 0 (or reports no changes) and the subagent report contains the exact command and result. Never run this concurrently with a writer in the same worktree.
6. **Close** by acknowledging completion and persisting durable learnings if memory-worthy (following the town's memory write-gate: only master/ops roles write to `memory/`).

## Brief Template (`<AI_TOWN_ROOT>/temp/tasks/<id>-<role>.md`)

```markdown
# Task <id>: <Short Title>
- **Master / Coordinator:** <master-harness (pane-id)>
- **Harness / Role:** <configured-harness (configured-role)>
- **Status:** <idle|running|done|blocked> — owner updates this line before every `hc send`
- **Reuse:** `<pane-id>` reused, or `new spawn: <reason no live pane fits>`
- **Master Pane:** `<HC_TERMINAL_ID>`
- **Target Repo / Paths:** <absolute path(s)>
- **Project Memory:** `<name>` or `none`
- **Report Path:** `<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`
- **Graph Refresh:** `none` or `<repo-root>` (dispatch after the writer finishes; scouts write only `graphify-out/`)
- **Loop Breaker:** Max 2 consecutive failed attempts on the same blocker before writing `## Assistance Request` and sending `ASSIST <id>-<role>: <blocker>` to Master.

## Goal
<Clear, single-purpose objective.>

## Project Context
<Only the output of `bun scripts/project-context.ts --project <name> --strict-freshness`, or "none". Never paste personal preferences or other projects' notes. If strict mode omits a file, keep the warning and do not rely on its content.>

## Constraints & Out-of-Scope
- <Enforce configured role boundaries / Single-writer / Memory write-gate>
- Default-exclude `.git/`, `node_modules/`, `build/`, `.dart_tool/`, `dist/`, `out/`, caches, venvs, and similar generated/cached dirs. If the task truly needs one, name the exact path and reason here; the worker must obtain explicit user permission before any access and report that access with the approver.
- <Workers propose evidence-backed learnings in the report; only master/ops promote them.>

## Acceptance Criteria
- <Concrete, verifiable checks.>
```

Briefs also wire into `skills/town-auto/SKILL.md` and `bun scripts/town-loop.ts` for autonomous wave tracking and `ASSIST` circuit-breaking.

Dispatch rule: a brief without a Status line is not dispatchable. The sender sets the status before `hc send`; the worker updates it when done or blocked; every `hc send` names the task id and the current status word.

## Report Template (`<AI_TOWN_ROOT>/temp/reports/<id>-<role>.md`)

```markdown
# Report <id>: <Short Title>

## Findings / Changes
- <Concise bullet summary>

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

0. **Reuse before spawn (mandatory):** run `hc ls --table` and `bun scripts/town-status.ts` first. If a pane already owns this task/repo/role, `hc send` it the brief instead of launching another. Spawn only when no live pane fits, and never spawn for a command or status check the Master can run directly.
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
5. **Respect Guardrails & Personalizations:** Enforce the Single-Writer Rule, Memory Write-Gate, and any user preferences in `.personal/local.config.json` (`personalization`).

## Fallback When `hc` Is `MISSING` or `DEGRADED` (`os error 5`)

- If `hc.exe` is not on `PATH` (`MISSING`) or Windows named-pipe ACL/elevation mismatch blocks `hc ls --json` (`Access is denied` / `os error 5` -> `DEGRADED`), `RuntimeAdapter` (`scripts/adapters/runtime-adapter.ts`) falls back to manual/shell mode without failing.
- In fallback mode: write the structured brief to `temp/tasks/<id>-<role>.md` as usual, print the exact command/prompt for the user to run in a separate terminal (or run non-interactive build/test commands via shell), and collect the worker's output from `temp/reports/<id>-<role>.md`.
