# 04 — Open-Source Hygiene

## Found in tracked files (`git grep` on `main` @ `46a2fae`)

| File | Hit | Severity | Fix |
|------|-----|----------|-----|
| `docs/town-v2/README.md:32` | local user path `C:\Users\<user>\VsCode\ai-town` | Med (exposes OS username) | replace with `<AI_TOWN_ROOT>` |
| `docs/town-v2/task-protocol.md:46` | same path in a YAML example | Med | `<AI_TOWN_ROOT>` |
| `town/STATUS.md` | session state: task ids, pane ids, worktree paths | Low–Med | untrack |
| `town/agents.json`, `town/agents.json.ai-town.bak` | generated from local config (roles, harness set) | Low | untrack; keep `agents.base.json` |
| `memory/town/LEARNINGS.md` (15.8 KB) | lessons written during private project work | **Unknown → treat as Med** | untrack; publish only via `learning.ts export-town` (see 02) |
| `docs/metrics/pilot-1.md` | personal pilot results | Low | untrack or genericize |
| `LICENSE` | copyright handle | none (intended) | — |
| `tests/*`, `scripts/lib/redact.ts` | path patterns used as test data | none | — |

`leak-check.ts` passed (143 files, **4 denylist terms**). It did not flag the user-path hits above because the denylist holds project names, not the OS username or home path.

## Gate gaps

1. **Denylist is too narrow.** Add at check time (not stored in repo): OS username (`os.userInfo().username`), home dir, every `memory/projects/*` name, every `projectsRoot` child folder name, git `user.email`. `redact.ts` already knows `home`; reuse it in `leak-check.ts`.
2. **Gate runs on staged files only via `.githooks/pre-commit`.** It only runs if `core.hooksPath` is set. Add the same check to the CI workflow (`.github/workflows/town-evals.yml` exists; add one step `bun scripts/cli/leak-check.ts --all-tracked`).
3. **Generated files can bypass review.** Any file written by a script and tracked (`town/agents.json`) is a leak path. Rule: scripts write only to `$AI_TOWN_HOME` or to ignored paths. Add a test: run `sync-configs.ts` into a temp root and assert `git status --porcelain` is empty.

## Policy to adopt (one line each, for `town/RULES.md`)

- The repo holds code, templates, schemas, and generic lessons only.
- Scripts never write to tracked paths.
- Anything leaving the machine (commit, PR text, weekly metrics, exported lesson) passes `redact.ts` and `leak-check.ts`.
- Real examples in docs use `<AI_TOWN_ROOT>`, `<HOME>`, `<project>` placeholders.

## Cleanup steps (when implementing)

1. Replace the two user-path hits with placeholders.
2. `git rm --cached town/STATUS.md town/agents.json town/agents.json.ai-town.bak memory/town/LEARNINGS.md docs/metrics/pilot-1.md`; add to `.gitignore` (or move per 01).
3. Ship a public seed `town/MISTAKES.md` only (already generic).
4. Decide on history: the files stay in past commits. If any lesson holds sensitive text, history rewrite (`git filter-repo`) before the first public release; otherwise accept.
