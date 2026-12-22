---
name: profile
description: View, draft, or update ai-town personal/DA identity preferences safely. Use when asked to personalize ai-town, set owner/assistant identity, edit preferences, or operational preferences.
---

# Profile / Personalization

Manage machine-local personalization through `.personal/local.config.json` (machine settings + core personalization) and `.personal/profile.md` (single compact user profile, git-ignored).

## Sources (Machine-Local Only — Never Committed)

- **Machine & core config:** `.personal/local.config.json` → `personalization.{ownerName,defaultBranch,commitStyle,preferredSkills,notes}` + `roles`, `projectsRoot`, `extraAllowedPaths`.
- **User profile (read-only to agents):** `.personal/profile.md` — YAML front-matter + `## Preferences` (core, always loaded) + `## Master Context` (on-demand for master).
- **Projection:** `.personal/context/personal-context.md` is generated read-only context by `sync-configs`; do not edit directly.

## Workflow

1. **Inspect** `.personal/local.config.json` (`personalization`) and `.personal/profile.md`.
2. **Classify** change:
   - Structured field (`ownerName`, `defaultBranch`, `commitStyle`, `preferredSkills`) → update `.personal/local.config.json`.
   - Narrative/workflow preference → draft an edit for `.personal/profile.md`.
3. **Apply safely:**
   - Guardrails block agent writes to `.personal/preferences/**` and `.personal/profile.md` — provide ready-to-paste markdown for the user to approve/apply.
   - Never copy project-specific facts into `.personal/profile.md` (project facts belong in `memory/projects/<name>/`).
4. **Verify:** run `bun run sync` then `bun run check`.

## Guardrails

- No secrets, tokens, or credentials in `.personal/`.
- Keep `.personal/profile.md` ≤ 35 lines; never invent user preferences.
