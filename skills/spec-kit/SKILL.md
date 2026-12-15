---
name: spec-kit
description: Spec-Driven Development workflow using GitHub Spec Kit (`specify` CLI, `.specify/` templates, and phase guides). Use when creating feature specs, constitutions, technical plans, task breakdowns, checklists, or converging implementations.
---

# Spec Kit (`specify`)

Use GitHub Spec Kit (`specify-cli` v1.5.0) for structured Spec-Driven Development.

## Town Core Setup

- **CLI:** `specify` (`specify version`, `specify check`, `specify init --here --force --non-interactive --ignore-agent-tools`).
- **Town Templates & Scripts:** `.specify/` (`memory/constitution.md`, `templates/`, `scripts/powershell/`, `workflows/speckit/workflow.yml`).
- **Detailed Phase Guides (`references/`):** Read only the phase file you need before running that step.

## Workflow Phases

1. **Constitution** (`references/speckit-constitution.md`): Create or update project principles.
2. **Specify** (`references/speckit-specify.md`): Write feature spec from user intent.
3. **Clarify** (`references/speckit-clarify.md`, optional): Resolve underspecified requirements before planning.
4. **Plan** (`references/speckit-plan.md`): Generate architecture and technical plan.
5. **Checklist** (`references/speckit-checklist.md`, optional): Validate requirement quality and completeness.
6. **Tasks** (`references/speckit-tasks.md`): Break plan into dependency-ordered tasks.
7. **Analyze** (`references/speckit-analyze.md`, optional): Check cross-artifact consistency before coding.
8. **Implement** (`references/speckit-implement.md`): Execute tasks from `tasks.md`.
9. **Converge** (`references/speckit-converge.md`): Verify implementation matches spec and close gaps.

## Rules

- Read only the active phase file in `references/`.
- Keep ephemeral specs/plans inside `temp/plans/` unless working in a target repo that uses `.specify/specs/`.
