---
name: profile
description: View, draft, or update ai-town personal/DA identity preferences safely. Use when asked to personalize ai-town, set owner/assistant identity, edit preferences, TELOS, or operational preferences.
---

# Profile / Personalization

Manage ai-town personalization through the canonical sources: `.personal/local.config.json` (structured personalization) and `.personal/preferences/*.md` (readable identity/preference docs).

## Ideal State

- Personal context is accurate, current, and non-secret.
- Agents get clear identity, operating preferences, and DA persona without guessing.
- User-owned preference files are never silently overwritten by agents.

## Sources

- **Structured config:** `.personal/local.config.json` → `personalization.ownerName`, `defaultBranch`, `commitStyle`, `preferredSkills`, `notes`.
- **Preference docs (Tier 1, read-only to agents):** `.personal/preferences/`
  - `IDENTITY.md` — user identity/working style
  - `DA_IDENTITY.md` — assistant persona/voice/boundaries
  - `PRINCIPAL_IDENTITY.md` — principal goals/constraints
  - `OPERATIONAL_PREFERENCES.md` — tool/git/safety preferences
  - `AI_WRITING_PATTERNS.md` — writing voice/patterns
  - `TELOS.md` — mission/goals/problems
  - `PROJECTS.md` — active project priorities
- **Projection:** `.personal/context/personal-context.md` is generated read-only context; do not edit directly.

## Workflow

1. **Inspect** current context: read `.personal/local.config.json` personalization, check `.personal/preferences/` files, and read `.personal/context/personal-context.md` if present.
2. **Classify** change:
   - Structured field → propose/update `.personal/local.config.json.personalization` via normal config flow.
   - Narrative/identity preference → draft markdown for the correct preference file.
3. **Apply safely**:
   - Guardrails block agent writes to `.personal/preferences/**`. Do **not** bypass.
   - If user asked to update preference files, provide the exact file path + ready-to-paste content, or ask the user to run `bun scripts/cli/bootstrap.ts` to scaffold missing templates.
   - Master/ops may update `.personal/local.config.json` only when explicitly requested and consistent with role/config rules.
4. **Verify**: run `bun scripts/cli/sync-configs.ts --check` or `bun scripts/cli/bootstrap.ts --dry-run` as appropriate; confirm `.personal/context/personal-context.md` reflects changes after sync.

## Guardrails

- No secrets, tokens, credentials, or private keys in personalization files.
- Keep files small, factual, and current; add/update `updated` frontmatter when editing templates/content.
- Do not invent user identity/goals/preferences. Ask when unknown.
- Preference docs are user-owned; agents propose/draft, user approves/writes.
