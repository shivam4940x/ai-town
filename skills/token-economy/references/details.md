# Token Economy — Reference Details

Detailed rules extracted from `SKILL.md` to keep boot payload lean.

## Model Tier & Fresh Session (§2.1)

- Every brief carries `Model Tier` (`fast`/`medium`/`high`), `Model`, and `Session: new`. Resolve with `bun run model-router resolve --agent <harness> --tier <tier|auto> --brief <brief> --json`; `fast` = cheap/well-defined, `high` = strong/ambiguous. Full tables: `skills/model-routing`.
- Fresh session by default; no `--continue`/`-c` on tier/model/context change. Reuse only same tier/model/context; never blindly reuse idle `opencode`. No silent upgrades: ambiguity/blocker -> `ASSIST`; Master may reassign `high` in a new session.

## Harness Reuse Before Spawn (§2.5)

1. **Enumerate live:** `hc ls --table`, `bun scripts/cli/town-status.ts`, `temp/device-status.json`.
2. **Match:** same task ID, repo/worktree, role, and required capabilities.
3. **Reuse when it fits:** `hc send <pane> "..."` (`idle`/`done` take new work; `working` only for same-task follow-up).
4. **Spawn only when nothing fits:** different repo/worktree, role boundary, missing capability, dead/blocked pane, or approved parallel fanout.
5. **Record it:** `Reuse: <pane-id>` or `New spawn: <reason>` in plan and brief.

Hard rules:
- One harness per task.
- Sequential `graph-refresh` (one per repo after writer handoff; reuse idle refresh pane).
- No spawns for trivia (commands, status checks, single-file reads, `git`/`docker` queries).
- Restart if context/tier is contaminated by another repo/task.

## First-Principles Deconstruction (§4)

1. State the irreducible goal, not the current mechanism.
2. Classify elements: **Hard constraint** (invariant/security/math, needs evidence), **Soft constraint** (convention/budget/preference), **Assumption** (unverified belief).
3. Reconstruct from hard constraints + verified facts only.
4. Name the most limiting assumption.

## Systems-Thinking Lens (§5)

1. Define boundary & time horizon.
2. Map elements, flows, dependencies, incentives.
3. Identify feedback loops & delays.
4. Target leverage points; state second-order effects + metrics.
5. Prefer small rules/automation over heavy process.

## Skill Selection (§6)

Use the boot catalog (`bun scripts/cli/guard.ts boot`). Read only `SKILL.md` files whose trigger matches the task, max 3 total including `token-economy`. Record loaded vs considered skills in brief/report.

## Dispatch Discipline (§7)

- **Fire-and-forget:** Masters send briefs and continue; never poll or block on `hc wait`.
- **Mandatory callback:** Workers end with `hc send <master-pane> "DONE <id>-<role>"` or `"ASSIST <id>-<role>: <blocker>"`.
- **Herdr required:** If `hc` is unavailable, stop and fix runtime; no shell fallback.
