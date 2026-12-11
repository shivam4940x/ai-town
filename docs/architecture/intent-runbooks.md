# AI-Town Intent Runbooks

Short, tool-backed runbooks for ai-town maintenance scripts. These are operational aids, not policy replacements. Policy lives in `AGENTS.md` and `rules-and-guidelines.md`.

## Guardrails
- No LifeOS personal install/setup flow; borrow patterns only.
- Read-only by default for scans/checks; explicit flags for writes (`--write`, `--apply` where present).
- Preserve single-writer, memory write-gate, and secret isolation.
- Prefer `--dry-run`/`--check` before mutation.

## Runbooks

### Dispatch / research fanout
- **Intent:** Delegate recon/review/implementation across harnesses without losing evidence or guardrails.
- **Use:** `skills/town-dispatch/SKILL.md` pattern. For recon, split into narrow read-only scouts with claim schema (`Facts found`, `Claims`, `Unknowns`), deadline, and fail-open behavior.
- **Merge:** Main session dedupes claims, marks conflicts, separates facts/hypotheses; run skeptic pass for high-stakes decisions.
- **Guardrails:** No scout writes to `memory/` or product code; single-writer for implementation; use `temp/tasks` and `temp/reports`.

### Bootstrap / configure
- **Intent:** Initialize local ai-town files/config, ensure required dirs/junction, run preflight and sync/doctor.
- **Command:** `bun scripts/cli/bootstrap.ts [--configure] [--dry-run|--plan] [--non-interactive ...]`
- **Writes:** `.env`, `.personal/local.config.json` (when missing/selected), required dirs/junction (unless dry-run), then invokes sync-configs/doctor (unless dry-run).
- **Preflight:** runs `scan-conflicts.ts` report; warns on conflicts but continues. Resolve unexpected conflicts before trusting output.
- **Verify:** `bun scripts/cli/doctor.ts --json`

### Sync configs
- **Intent:** Render managed harness config templates and sync only managed targets.
- **Commands:** `bun scripts/cli/sync-configs.ts --check` (read-only drift check), `bun scripts/cli/sync-configs.ts` (apply).
- **Writes:** only managed targets; backups on first overwrite; marker-merge for CLAUDE.md/AGENTS marker blocks where configured.
- **Verify:** rerun `--check`; `bun scripts/cli/doctor.ts --json`.

### Doctor
- **Intent:** Machine-readable and human health audit.
- **Commands:** `bun scripts/cli/doctor.ts --json` or `bun scripts/cli/doctor.ts`
- **Check states:** `pass`, `warn`, `fail`, `not-run` (legacy `status` preserved for compatibility).
- **Required for readiness:** core CLIs `bun`,`git` present and >=1 supported harness installed. Other checks may warn/fail without changing required-ready semantics unless they indicate required drift (see check details).
- **Decline optional checks:** `bun scripts/cli/doctor.ts --decline <check|cli|harness>`; required checks are guarded and cannot be declined. Restore with `--undecline`.
- **Artifacts:** writes `temp/device-status.json` atomically.

### Scan conflicts (preflight)
- **Intent:** Read-only detection of risky config/memory/skill/manifest drift before mutation.
- **Command:** `bun scripts/cli/scan-conflicts.ts --json`
- **Checks:** config parse, memory DB canonical path drift, skills junction drift, skill case collisions, sync-configs managed drift, managed manifest drift.
- **Exit:** 0 no conflicts, 1 conflicts found.

### Managed manifest attestation
- **Intent:** Detect drift in ai-town-managed files against an explicit manifest.
- **Commands:**
  - Write/refresh: `bun scripts/cli/manifest.ts --write temp/manifest.system.json`
  - Check: `bun scripts/cli/manifest.ts --check --manifest temp/manifest.system.json --json`
- **Scope:** managed root files/dirs (scripts, mcp, plugins, configs, docs/architecture, skills, key root docs/examples). Excludes temp, memory projects, local secrets/config, runtime DB.
- **Behavior:** missing manifest is not auto-created by doctor/scan; doctor warns with explicit write command.

### Event log (STATVS-lite)
- **Intent:** Append-only local operational audit trail.
- **Commands:**
  - Check: `bun lib/event-log.ts --check --json`
  - Append: `bun lib/event-log.ts --append --type <type> --actor <actor> --state <ok|warn|fail> --detail "..." [--source <src>]`
  - Tail: `bun lib/event-log.ts --tail 20 --json`
  - Rotate: `bun lib/event-log.ts --rotate --yes` (explicit only)
- **Artifact:** `temp/events.jsonl` (gitignored temp). No secrets.

### Redacted report
- **Intent:** Build a shareable diagnostic bundle without publishing.
- **Commands:** `bun scripts/cli/report.ts --dry-run` or `bun scripts/cli/report.ts --write temp/reports/<name>.md`
- **Includes:** doctor, scan-conflicts, manifest check, git status (short), device-status summary; best-effort redaction.
- **Never:** auto-publishes issues/PRs; do not include secrets.

## Suggested safe sequence
```sh
bun scripts/cli/scan-conflicts.ts --json
bun scripts/cli/sync-configs.ts --check
bun scripts/cli/manifest.ts --check --manifest temp/manifest.system.json --json
bun scripts/cli/doctor.ts --json
bun lib/event-log.ts --check --json
bun scripts/cli/report.ts --dry-run
```
