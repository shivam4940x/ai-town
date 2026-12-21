# AI Town v2 — Work Summary

Branch: `v2` @ `8e3f247` (clean). Updated: 2026-12-21.
Plan: `docs/town-v2/execution/phase-{0..4}.md`. Task board: `bun scripts/cli/task.ts board`.

## How to resume (read first)

1. Two unmerged branches hold most remaining work — see **Unmerged branches**. Do not redo it.
2. Order: finish WP-3.4 + WP-3.6 on the Phase 3 branch → independently verify Phase 3 branch → merge into `v2` → verify + merge Phase 4 branch (both touch `scripts/cli/task.ts`; expect a small conflict) → on main checkout run `bun test ./tests/`, `bunx tsc --noEmit`, `bun run evals -- --dry-run`, `bun run check`.
3. `bun run sync` rewrites the user's home configs (`~/.claude`, `%APPDATA%/herdr-core`, opencode, kilo, pi…). Ask the user before running it.
4. After merges: dispatch a Graph Refresh brief to a subagent (guardrail 8). Not done this session.
5. Dispatch gotchas learned this session:
   - `plan: inline` needs ≥ 3 numbered steps **under `## Goal`** or `task.ts claim` refuses (`ambiguous-spec: plan not accepted`).
   - DoR: every `## Acceptance` bullet must name a proof command or start with `manual:`.
   - `verify.md` needs `---` front-matter fences with `verdict: pass` or `close` refuses.
   - `task.ts submit` needs state `in_progress` (send one `heartbeat` after `claim`).
   - `close` re-runs proof in a clean worktree; full suite takes minutes.

## Completed & closed

- **Phase 0** (`WP-0.1..0.7`) — hygiene, leak gates, baseline, `town/` skeleton.
- **Phase 1** (`WP-1.1..1.10`) — `task.ts`, schemas, templates, fact ledger, lesson flow, mini-evals, pilot passed.
- **Phase 2** (`WP-2.1..2.7`, `T-261221-01..08`) — intent/spec/plan chain, plan gate, drift, interview skill, verifier, throttle, budgets.
- **WP-3.1** (`T-261221-09`, closed) — herdr templates + dispatch skills on v2 `task.ts` protocol.
- **WP-3.5** (`T-261221-10`, closed) — active-task hooks (scope, cross-project read, memory tag, graphify) + `docs/town-v2/execution/hook-matrix.md`.
- **WP-3.2a** (`T-261221-12`, closed, merged `8e3f247`) — `learning.ts review` also scans `work/T-*/report.md` + `work/_archive/legacy/reports/`; `verify-task.ts` falls back to `work/_archive/legacy/{tasks,reports}`; `.gitignore` has `work/_archive/legacy/`. No files moved.
- **WP-4.1a** (`T-261221-11`, closed, merged `2b0a6bf`) — eval cases `009..011` + `.github/workflows/town-evals.yml` (dry-run only). 11/20 cases exist.

## Unmerged branches (built, NOT independently verified)

### Phase 3 lane — branch `worktree-agent-a9e70fce2cfc34c69`
Worktree `.claude/worktrees/agent-a9e70fce2cfc34c69`. Details: `temp/reports/21-12-2026/phase3-lane-paused.md`.
- `f1cb8ca` **WP-3.3 done** — `town/BOOT.md`, `town/RULES.md`; `AGENTS.md` → 28 lines; `rules-and-guidelines.md` → pointer; `readTownBootLines` static-first; doctor `rule duplicates` (`scripts/lib/instruction-lint.ts`). Rules inventory 65/65 placed: `temp/town/migrations/rules-inventory.md`.
- `226b293` **WP-3.7 done** — `town/MISTAKES.md` (16 items), caps updated, doctor `instruction caps`.
- `87790c4` **WP-3.4 partial (wip)** — `task.ts claim` renders role Identity + `{{PROJECT_STACK}}`/`{{PROJECT_DOMAIN}}` into `context.md`. Full suite not run on this commit.
- Builder proof (3.3/3.7): `bun test` 375/0, tsc 0, evals dry-run OK. `bun run check` drifts from the worktree (compares vs real home configs); clean in a throwaway home.
- Boot tokens (master): 7992 → 4769; target 2.5k missed (`skills/token-economy/SKILL.md` 2058; home `CLAUDE.md` not re-synced).

### Phase 4 lane — branch `v2-wp4-metrics` (base `ba4f292`)
Worktree `.claude/worktrees/agent-a2e3f821438af4a93`. Details: `temp/reports/21-12-2026/phase4-lane-paused.md`.
- `7b70614` **WP-4.2 done** — `scripts/cli/town-metrics.ts` (`--table|--json|--write-weekly|--update-agents`), leak-check before weekly write.
- `5efc2e1` **WP-4.4 done** — `--html` → `temp/town/dashboard.html`, no network.
- `c3a1fe8` **WP-4.3 done** — `task.ts suggest <id>`, `suggestHarness` in `scripts/cli/model-router.ts`, `routing.minPassRate: 0.7` in `configs/model-tiers.json`; exits 1 without `town/agents.json`.
- `132e1d8` **WP-4.5 done** — `scripts/adapters/usage.ts` (Claude session JSONL; others null), `task.ts heartbeat --auto-usage`, Usage column in hook-matrix.
- Builder proof: `bun test` 390/0, tsc OK. Null metrics (no data source): ledger_effect, context_hit_rate, intent_to_plan_hours, repeat_mistake_rate, tokens_per_closed_task.
- Unchecked: Claude JSONL parser vs a real session file.

## Remaining (not started)

- **WP-3.4 rest** — write `town/roles/{master,builder,scout,reviewer,ops,co-lead}.md` (≤ 25 lines, sections per spec); add claim test; herdr templates → front-matter + `{{ROLE_CARD}}` rendered in `sync-configs.ts` `buildHerdrTemplateTargets`.
- **WP-3.6** — `town/agents.base.json` + generated `town/agents.json`. Shape (Phase 4 code depends on it): `{"generated": "<iso>", "agents": {"<harness>": {"roles": [...], "tier": "fast|medium|high", "strengths": [...], "tools": [...], "hooks": "native|diff-gate", "pass_rate": {"<kind>": number|null}}}}`.
- **WP-3.2 move** — on/after **2026-12-28** (7 days after WP-3.1, no v1 writes): move `temp/{tasks,reports,plans}` → `work/_archive/legacy/`, then drop v1 lint path.
- **WP-4.1 rest** — mine 9 more eval cases from `work/T-*` (v2, project ai-town) + `temp/events.jsonl`; fixtures synthetic, no project data.
- **Cleanup** — skills over 8 KB cap: `town-dispatch`, `token-economy`, `asd-ste100`. Boot-token gap to 2.5k.
- **Graph refresh** after merges (subagent only).
