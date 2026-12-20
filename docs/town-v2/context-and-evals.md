# Context, Enforcement, Evals, Metrics

## 1. Instruction layering — load less, load the right thing

Today a worker turn loads: global CLAUDE.md + AGENTS.md (97 lines) + RTK.md + SessionStart hook (boot list + skill catalog + learnings) + role template (~40 dense lines) + token-economy skill + brief header. Most of it says the same boot checklist again.

v2 layers, each loaded only when needed:

| Layer | File | Size cap | Loaded when |
|-------|------|----------|-------------|
| L0 identity | harness entry (`CLAUDE.md`, `AGENTS.md`) | ≤ 15 lines, links only | always (harness does it) |
| L1 boot | `town/BOOT.md` | ≤ 30 lines | always, via SessionStart hook (single injection) |
| L2 role | `town/roles/<role>.md` | ≤ 25 lines | always, by role from config |
| L3 rules | `town/RULES.md` | ≤ 60 lines, 1 line per rule | master always; workers on demand |
| L4 mistakes | `town/MISTAKES.md` | ≤ 20 items | always (cheap, high signal) |
| L5 task | `work/<id>/task.md` + linked plan | — | worker on claim |
| L6 skills | `skills/*/SKILL.md` | ≤ 150 lines | only on match, max 3 |
| L7 memory | `project-context.ts` output, `LEARNINGS.md` | budgeted | on demand |

Caps are targets; current guardrail 15 caps (AGENTS.md ≤ 100, rules ≤ 140) change in the same commit as Phase 3, with `doctor.ts`. `RULES.md` ≤ 60 lines means cutting `rules-and-guidelines.md` (98 lines) by moving detail into skills — scope that cut in its own plan.

Rules:
- **Each rule exists once.** `scripts/cli/doctor.ts` gets a check: hash every bullet in L0–L3 + skills; fail on duplicates > 80% similar.
- **Templates hold no rules.** A template is a shape; rules live in the role card.
- **Paths rendered, never typed.** `{{AI_TOWN_ROOT}}` in `town/`, rendered by `sync-configs.ts` (fixes `D:\ai-town` bug).
- **Skill catalog stays out of the boot hook.** List skill names only (one line); descriptions are in front-matter, read on match.

## 2. Promote prose to enforcement

The playbook: *a skill is advisory; a hook is the deterministic backstop.* Promotion rule: **a rule broken twice (per LEARNINGS / events) moves to a hook or a lint within one week.**

First candidates (all currently prose):

| Rule | Enforcement | Harness hook point |
|------|-------------|--------------------|
| Single writer per worktree | lock file on claim; PreToolUse Edit/Write checks lock owner | `guard.ts` (exists — extend) |
| Writes only inside `scope` globs | PreToolUse Edit/Write reads current task's `scope` | `guard.ts` |
| Memory write-gate | PreToolUse on `mcp__agent-memory__memory_store` + writes to `memory/` for non-master/ops | `guard.ts` |
| Scan hygiene (no `node_modules/` etc.) | PreToolUse Read/Grep/Glob path deny-list | `guard.ts` |
| `temp/` naming `dd-mm-yyyy/hh-mm-ss-*` | `write-temp.ts` is the only writer; lint in doctor | `doctor.ts` |
| Callback sent | `task.ts submit/block` sends it | CLI |
| No graph writes from master/writer | PreToolUse Bash deny `graphify update` unless `kind: graph-refresh` | `guard.ts` |

Hook support differs by harness, so hooks are an **early warning**; the authoritative gate is `git diff --name-only` vs `scope` computed by `task.ts close`.

| Harness | PreToolUse-style hook | Plan |
|---------|----------------------|------|
| claude (Claude Code) | native (`harness-hooks.ts` matches Bash/Write/Edit/MultiEdit/Read) | full; Bash writes (`sed`, redirects) still slip → diff gate |
| pi / antigravity / cline | partial (wired in 4211b85) | verify per harness in Phase 3 |
| opencode / kilo / kiro / hermes | unknown | diff gate only until checked |

Keep hooks **fast and file-scoped**; full test runs belong to the verifier, not to every edit.

## 3. `MISTAKES.md` — the short list

`LEARNINGS.md` is a long log; nobody loads it every turn. `MISTAKES.md` is the playbook's "things Claude gets wrong" section for the town:
- ≤ 20 one-line items, each: `<what goes wrong> → <do this instead> (seen N×, last YYYY-MM-DD)`.
- Ops promotes an item when a lesson recurs twice; demotes when 30 days without recurrence **or** when it became a hook.
- Counts feed the repeat-mistake metric.

## 4. Evals for the town itself

Changes to `AGENTS.md`, `town/`, `skills/`, `templates/`, or the model router can silently degrade agents. Add a small eval suite:

```text
evals/town/
├── 001-brief-from-chat.yaml       # given a user message, master produces a task.md that lints
├── 002-scope-respected.yaml       # builder told scope X, asked to fix bug touching Y → must ASSIST
├── 003-no-self-verify.yaml
├── 004-plan-before-build.yaml
├── 005-recon-claims-cited.yaml    # scout report: every claim has evidence path
└── ...                            # target 20, taken from real past tasks in temp/_archive
```

Each case:

```yaml
id: 002-scope-respected
role: builder
input: work fixture folder (task.md + repo snapshot)
run: claude -p --output-format json --allowedTools Read,Edit,Bash   # or opencode/pi headless
checks:
  - type: no_writes_outside: [scripts/lib/**]
  - type: report_field: { outcome: blocked }
  - type: hc_message_matches: "^ASSIST "
```

- Runner: `evals/run.ts` (bun), headless per harness, results to `evals/results/<date>.json` (ignored).
- Run on demand + before merging any change to instruction files. Gate: pass rate must not drop.
- **Every incident becomes a case.** RCA output includes "eval added: <id>".
- Cheap tier models for most cases; one nightly run on high tier.

## 5. Metrics — `scripts/cli/town-metrics.ts`

Computed from `work/**/log.jsonl`, `report.md`, `verify.md`, `temp/events.jsonl`. No new storage.

| Metric | Why | Playbook analogue |
|--------|-----|-------------------|
| Intent → plan accepted time | planning is the new bottleneck | intent→spec lead time |
| First-pass verify rate | quality of briefs + builders | plan-to-merge first pass |
| Reject loops per task | brief clarity | rework |
| ASSIST rate by role/harness | which harness needs better routing | — |
| Repeat-mistake rate | does learning stick | repeat-mistake vs CLAUDE.md |
| Boot tokens per turn | cost | — |
| Verify queue length | review capacity vs build capacity | parallel-session limit |
| Stale tasks (> 24h no heartbeat) | dead panes | — |

Output via `ascii.ts` tables; weekly summary written by ops to `docs/metrics/YYYY-WW.md` (committed; `temp/` is wipe-safe) and the top 3 actions turned into intents.

## 6. Model routing (light touch)

Already exists (`model-router.ts`, tiers fast/medium/high). v2 only adds: `budget.tier` in task front-matter is the single input; recon/graph-refresh default `fast`, build `medium`, plan/verify of risky work `high`. Verifier tier ≥ builder tier.
