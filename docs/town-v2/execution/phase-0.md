# Phase 0 — Hygiene, baseline, leak gates

Goal of phase: fix known defects, stop leaks, measure the baseline. Nothing here changes how panes receive or report work. Total ≈ ½–1 day.

---

### WP-0.1 — Find the real source of the role templates
- Role / harness: scout (suggested: pi) | Size: S | Depends: —
- Goal: decide whether root `templates/*.md` (contain `D:\ai-town`) is a stale rendered copy of `configs/herdr-core/templates/*.md` or an independent source.
- Read first: `templates/*.md`, `configs/herdr-core/templates/*.md`, `scripts/cli/sync-configs.ts:330-332,404,441-444`, `rg -n "templates/" scripts tests configs skills AGENTS.md`.
- Files: none (read-only). Report only.
- Steps:
  1. Diff each `templates/<x>.md` against `configs/herdr-core/templates/<x>.md`.
  2. List every code/config reference to root `templates/` (path:line).
  3. Check `git log --oneline -- templates/` for who/what last wrote it.
- Acceptance: report states one of: (a) root `templates/` is unreferenced stale copy → delete in WP-0.2; (b) referenced source → fix placeholders in WP-0.2; with evidence.
- Proof: n/a (report).
- Out of scope: editing anything.

### WP-0.2 — Remove hardcoded drive paths
- Role / harness: builder (opencode) | Size: S | Depends: WP-0.1
- Goal: no instruction/template file contains a literal drive path for the town root.
- Read first: WP-0.1 report; `sync-configs.ts` `renderTemplate` (:27-34).
- Files: `templates/*.md` (delete or edit per WP-0.1), `configs/herdr-core/templates/*.md` if they contain literals, `tests/guardrails.test.ts` or new `tests/no-hardcoded-paths.test.ts`.
- Steps:
  1. Replace `D:\ai-town` / `D:/ai-town` / any `[A-Z]:\\…\\ai-town` literal with `{{AI_TOWN_ROOT}}` in **source** templates (or delete stale copies per WP-0.1).
  2. Add test: scan `configs/`, `skills/`, `templates/` (if kept), `AGENTS.md`, `rules-and-guidelines.md` for regex `\b[A-Z]:[\\/](?!\{\{)` (excluding docs that quote it as an example); fail with file:line list.
  3. `bun run sync` then `bun run check`.
- Acceptance: test passes; rendered herdr templates in `%APPDATA%/herdr-core/templates` show this device's root.
- Proof: `bun test tests/no-hardcoded-paths.test.ts` · `bun run check` · `bunx tsc --noEmit`
- Out of scope: moving templates to `town/` (Phase 3).

### WP-0.3 — Make doctor usable as a gate (`--strict`) and add `boot-tokens`
- Role / harness: builder (opencode) | Size: M | Depends: —
- Goal: `doctor.ts --strict` exits 1 on any `fail`; `doctor.ts boot-tokens` prints the always-loaded instruction token estimate.
- Read first: `scripts/cli/doctor.ts:45-52,82,594,634,686-739`.
- Files: `scripts/cli/doctor.ts`, `tests/doctor.test.ts` (new).
- Steps:
  1. Add `--strict`: after checks run, `process.exit(checks.some(c => c.state === 'fail') ? 1 : 0)`. Default behavior unchanged (exit 0).
  2. Add subcommand `boot-tokens`: sum chars/4 (estimate; comment `shortcut: chars/4 estimate, swap for tokenizer if precision needed`) of: `AGENTS.md`, `~/.claude/CLAUDE.md` if present, output of `readTownBootLines(root, role)` for each configured role, `configs/herdr-core/templates/<role>.md`, `skills/token-economy/SKILL.md`. Print per-file + total; `--json`.
  3. Write baseline to `docs/metrics/baseline-2026-12.md` (numbers only, no paths outside repo).
- Acceptance: strict exits 1 when a check fails (test with a fixture root missing `.env`); boot-tokens prints a total and per-file table.
- Proof: `bun test tests/doctor.test.ts` · `bun scripts/cli/doctor.ts boot-tokens --json` · `bunx tsc --noEmit`
- Out of scope: reducing tokens (Phase 3).

### WP-0.4 — Fix guard false positive on quoted/heredoc text
- Role / harness: builder (claude or opencode) | Size: M | Depends: —
- Goal: destructive-command detection matches **executed** commands, not text inside quotes, heredocs, or `-m "<msg>"` args.
- Read first: `scripts/lib/guardrails-core.ts:219-300,361`; `tests/guardrails.test.ts` destructive-git cases.
- Files: `scripts/lib/guardrails-core.ts`, `tests/guardrails.test.ts`.
- Steps:
  1. Add `stripInertText(cmd)`: remove heredoc bodies (`<<'X' … X`, `<<X … X`, `<<-X`), single-quoted strings, double-quoted strings that follow `-m`, `--message`, `echo`, `printf`, and content after `#` comments. Keep `bash -c "…"` / `sh -c` / `powershell -Command "…"` payloads (they execute) — run checks on those payloads recursively.
  2. Run `checkShellCommand` / `findDestructiveGitCommand` / `isDangerousShellDelete` on the stripped command.
  3. Tests: block `git reset --hard`, `bash -c "git reset --hard"`, `cmd && git push -f`; allow a heredoc containing the text, `git commit -m "explain git reset --hard"`, `grep "git reset --hard" file`.
- Acceptance: all existing guardrail tests still pass + ≥ 6 new cases.
- Proof: `bun test tests/guardrails.test.ts` · `bunx tsc --noEmit`
- Out of scope: full shell parser dependency (no new deps).
- Risks: under-blocking. Bias: when unsure (unterminated quote), keep current behavior (block).

### WP-0.5 — Leak gates G1/G2/G7/G8 for town memory
- Role / harness: builder (opencode) | Size: M | Depends: —
- Goal: town-committed files cannot contain project sections or project identifiers.
- Read first: `docs/town-v2/project-isolation-and-interview.md` §3.3, §4b Gates; `scripts/lib/redact.ts:42-110`; `memory/projects/_example/README.md`.
- Files: `scripts/lib/project-denylist.ts` (new), `scripts/cli/doctor.ts` (new check), `scripts/cli/leak-check.ts` (new CLI for pre-commit), `tests/leak-check.test.ts`, `memory/projects/_example/README.md` (add `denylist:` front-matter example), `.githooks/pre-commit` (new) + doc line in `docs/INSTALLATION.md` (`git config core.hooksPath .githooks`).
- Steps:
  1. `project-denylist.ts`: read every `memory/projects/*/README.md` (skip `_example`); collect folder name, front-matter `repo:`, `denylist: [..]`, `aliases: [..]`; return unique terms (length ≥ 3, case-insensitive).
  2. `leak-check.ts [--staged] [files…]`: for each file under `memory/town/`, `docs/`, `skills/`, `configs/`, `town/`: fail on (G1/G8) `^## project:` heading other than `project:ai-town`/`town`; (G7/G2) any denylist term; also run `patchLeaks` on staged diff. Print file:line:term; exit 1 on hit.
  3. doctor check `townLeaks` calling the same function.
  4. `.githooks/pre-commit`: `bun scripts/cli/leak-check.ts --staged || exit 1`.
  5. Tests with fixture root: clean passes; project heading fails; denylisted term fails; `project:ai-town` passes.
- Acceptance: running on current repo passes (after 2026-12-20 cleanup); fixtures behave as above; empty denylist (fresh clone, no project memory) → passes with a `warn`.
- Proof: `bun test tests/leak-check.test.ts` · `bun scripts/cli/leak-check.ts` · `bunx tsc --noEmit`
- Out of scope: rewriting git history (user decision); G3–G6 (Phase 1).
- Note: denylist comes from git-ignored files, so it never itself leaks.

### WP-0.6 — Split `temp/` by project (local move, no git)
- Role / harness: ops (suggested: kilo/pi with write to temp/) | Size: S | Depends: —
- Goal: every non-town file in `temp/` lives under `temp/<project>/`; town files under `temp/town/` or existing typed folders.
- Read first: `ls temp/`, `ls temp/responses temp/plans`; project names from `ls memory/projects`.
- Files: moves only inside `temp/`; write a manifest `temp/town/migrations/2026-12-temp-split.md` (old → new path list).
- Steps:
  1. Classify each top-level file/folder in `temp/` (town vs which project) by name/content heading; uncertain → `temp/_unsorted/`.
  2. Move project files to `temp/<project>/{scratch,plans,responses}/`.
  3. Normalize `temp/responses/YYYYMMDD-*.md` → `temp/<project>/responses/dd-mm-yyyy/hh-mm-ss-<title>.md` (time unknown → `00-00-00`).
  4. **Do not move** `temp/tasks/`, `temp/reports/`, `temp/verify/`, `temp/town-state.json`, `temp/events.jsonl`, `temp/device-status.json`, `temp/.locks/`, `temp/worktrees/` (live v1 state).
- Acceptance: manifest lists every move; `bun test ./tests/` still passes; no file deleted.
- Proof: `bun test ./tests/` · `ls temp`
- Out of scope: changing `write-temp.ts` (WP-1.7).

### WP-0.7 — Create `town/` skeleton and missing project memory folders
- Role / harness: ops | Size: S | Depends: —
- Goal: homes exist for later phases.
- Files: `town/README.md` (purpose + "populated in Phase 1–3"), `town/roles/.gitkeep`, `town/templates/.gitkeep`, `town/schemas/.gitkeep`, `town/examples/.gitkeep`, `docs/adr/README.md` (ADR format: `ADR-NNN-title.md` with Context/Decision/Consequences), `docs/metrics/.gitkeep`; local only: `memory/projects/<name>/README.md` + `notes.md` for projects that have `LEARNINGS.md` but no README (copy `_example`).
- Acceptance: folders exist; `bun run check` passes; doctor `--strict` has no new fails.
- Proof: `bun run check` · `bun scripts/cli/doctor.ts --strict`
- Out of scope: content of role cards/templates.
