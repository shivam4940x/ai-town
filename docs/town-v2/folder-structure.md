# Folder Structure v2

Goal: every directory has one owner, one purpose, and one lifecycle (committed / local / ephemeral). An agent should know what a path is from its name alone.

## Target layout

```text
ai-town/
├── AGENTS.md                  # target ≤ 60 lines (guardrail 15 cap updated in Phase 3): what the town is + links. No rules duplicated.
├── README.md                  # human onboarding
├── town/                      # ★ NEW — the town's operating system (committed)
│   ├── BOOT.md                # the ONLY boot checklist (≤ 30 lines). Everyone links here.
│   ├── RULES.md               # the ONLY guardrail list (replaces rules-and-guidelines.md), numbered, 1 line each + link to detail
│   ├── roles/                 # one card per role, ≤ 25 lines each
│   │   ├── master.md
│   │   ├── builder.md
│   │   ├── scout.md
│   │   ├── reviewer.md        # = verifier (fresh-context check)
│   │   └── ops.md
│   ├── schemas/               # machine contracts, validated by scripts
│   │   ├── task.schema.json
│   │   ├── report.schema.json
│   │   └── verify.schema.json
│   ├── templates/             # artifact templates (replace top-level templates/)
│   │   ├── intent.md
│   │   ├── spec.md
│   │   ├── plan.md
│   │   ├── task.md
│   │   ├── report.md
│   │   └── verify.md
│   └── MISTAKES.md            # "things agents get wrong" — short, promoted from LEARNINGS (see context-and-evals.md)
├── work/                      # ★ NEW — work items (COMMITTED: the audit trail)
│   ├── board.json             # generated index (only git-ignored file here): id, title, state, owner, pane, parent, updated
│   ├── T-261220-01/           # one folder per work item
│   │   ├── intent.md          # optional for small tasks
│   │   ├── spec.md            # optional
│   │   ├── plan.md            # required for builder tasks
│   │   ├── task.md            # the brief (front-matter + body)
│   │   ├── report.md          # worker output
│   │   ├── verify.md          # verifier output
│   │   └── log.jsonl          # state transitions (append-only)
│   └── _archive/YYYY-MM/      # closed items moved by `task.ts archive`
├── evals/                     # ★ NEW — town behavior evals (committed)
│   ├── town/                  # replayed tasks: prompt + expected checks
│   └── run.ts
├── docs/
│   ├── town-v2/               # this plan
│   ├── architecture/
│   └── adr/                   # ★ NEW — decision records, 1 file per decision (ADR-NNN-title.md)
├── skills/                    # unchanged; SKILL.md ≤ 150 lines, no boot rules inside
├── plugins/  mcp/  configs/  scripts/  tests/  types/   # unchanged
├── memory/                    # unchanged structure; see context-and-evals.md for promotion flow
├── temp/                      # SHRINKS to scratch only: responses/, scratch/, device-status.json
└── .personal/                 # unchanged (device-local)
```

## Why each change

| Change | Fixes | Reason |
|--------|-------|--------|
| `town/` holds BOOT/RULES/roles/schemas/templates | D1, D8 | One home for the operating rules; a rule edit touches one file |
| `work/<id>/` folder per item instead of `temp/tasks/` + `temp/reports/` | D3, D4, D5 | Brief, plan, report, verify sit together; `ls work/T-...` shows the whole story |
| `work/board.json` | D3 | One cheap read answers "what is open"; generated, never hand-edited |
| `evals/town/` | D9 | Rule and skill changes get a regression check |
| `docs/adr/` | D5 | Town design decisions keep their *why*; agents stop re-litigating |
| `town/MISTAKES.md` | D10 | Short, high-signal list loaded every boot (LEARNINGS.md is too long to load) |
| `temp/` becomes scratch only | D7 | Anything durable has a real home; `temp/` can be wiped safely |

## Lifecycle per directory

| Path | Git | Who writes | Wipe-safe |
|------|-----|-----------|-----------|
| `town/` | committed | master (via PR) | no |
| `work/<id>/`, `work/_archive/` | committed | task owner for own item; CLI for `log.jsonl` | no — audit trail |
| `work/board.json` | ignored | `task.ts` (generated) | yes |
| `docs/metrics/` | committed | ops | no |
| `evals/` | committed | master/ops | no |
| `memory/projects/*` | ignored | master/ops | no |
| `temp/` | ignored | anyone | yes |

## Migration map (old → new)

| Old | New | How |
|-----|-----|-----|
| `templates/*.md` | `town/roles/*.md` (role card) + `town/templates/task.md` | split: identity → role card; brief → template |
| `rules-and-guidelines.md` | `town/RULES.md` | keep numbered guardrails; move detail into skills |
| Boot checklist in AGENTS.md / CLAUDE.md / hook | `town/BOOT.md` | others become a 1-line link |
| `temp/tasks/NNN-role.md` + `temp/reports/NNN-role.md` | `work/_archive/legacy/` | one-shot move script; no conversion |
| `temp/plans/*` | `work/<id>/plan.md` (new work) / `_archive/legacy` (old) | |
| Project files in `temp/` (API dumps, project plans, diffs) | that project's repo or `memory/projects/<name>/` | manual, once |
| `skills/town-dispatch` brief template | link to `town/templates/task.md` | remove duplicate |

Cutover (README Phase 3): v1 and v2 coexist; legacy files move only after 7 days with no v1 writes and no `working` pane on a v1 brief. Until then `scripts/cli/task.ts` also accepts legacy `temp/tasks/<id>-<role>.md` paths and `lint-brief.ts` accepts both formats, so running panes don't break mid-migration.

Privacy: committing `work/` means briefs must hold no secrets; `redact.ts` runs in `task.ts submit`. Confidential project work keeps its `work/` folder inside that project's repo.
