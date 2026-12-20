# Lavish skill — how it works and how to implement it

## What Lavish is

Lavish (npm package `lavish-axi`) turns agent-generated HTML into a browser-based review surface. A human can open the artifact, annotate elements / selected text, queue prompts, and send feedback back to the agent via `lavish-axi poll`.

## How to use it

1. **Generate** an interactive HTML artifact per the user's request.
2. **Save** it under `.lavish/` in the current working directory (default location).
3. **Open** it: `npx -y lavish-axi <html-file>` — opens/resumes a Lavish Editor session in the browser.
4. **Wait for feedback**: `npx -y lavish-axi poll <html-file>` — foreground, long-polls until feedback arrives.
5. **Reply without waiting**: `npx -y lavish-axi reply <html-file> --agent-reply "<message>"`.
6. **End session**: `npx -y lavish-axi end <html-file>` (agent-initiated) or `Send & End` (user-initiated).
7. **Export portable copy**: `npx -y lavish-axi export <html-file> [--out <path>]`.
8. **Share**: `npx -y lavish-axi share <html-file> [--private | --password <pw>]` (via ht-ml.app).

No global install needed — always invoke via `npx -y lavish-axi ...`. If the CLI prints a follow-up command starting with `lavish-axi`, run it as `npx -y lavish-axi ...`.

## Playbooks (pick one or more before writing HTML)

| id | use when |
|----|----------|
| diagram | relationships, flows, state, architecture, concepts |
| table | dense records → scan-friendly review surface |
| comparison | options, tradeoffs, current vs target behavior |
| plan | product or technical plan before implementation |
| code | source, patches, PR diffs, before/after code |
| input | agent needs structured user feedback (decisions, triage, scope) |
| explanation | explain an existing system/PR/incident/decision |
| slides | a presentation is requested |

One artifact can combine several playbooks — open each via `npx -y lavish-axi playbook <id>`.

## Design direction (strict priority)

1. User-requested look / named design system.
2. Match the subject project's design system (Tailwind, theme config, CSS variables, component library).
3. Otherwise use Tailwind CSS browser runtime v4 + DaisyUI v5 via CDN.

Run `npx -y lavish-axi design` for the CDN snippet and component reference. State which source you used when you deliver.

## Key rules

- Artifacts stay portable (render identically without the Lavish server running).
- Local assets (images, CSS, fonts, scripts) go in the same directory as the HTML; reference with relative paths, never root `/`.
- Public shares by default; use `--private` for password-protected pages.

## Implementation example

```bash
# 1. Write your artifact
cat > .lavish/plan.html <<'INNER_EOF'
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Plan</title>
<script src="https://cdn.tailwindcss.com"></script>
<link href="https://cdn.jsdelivr.net/npm/daisyui@5" rel="stylesheet" />
</head>
<body class="p-6">
  <h1 class="text-2xl font-bold mb-4">Implementation Plan</h1>
  <table class="table zebra">
    <thead><tr><th>Step</th><th>Owner</th><th>Status</th></tr></thead>
    <tbody>
      <tr><td>Recall memory</td><td>ops</td><td class="badge badge-success">done</td></tr>
      <tr><td>Load skills</td><td>claude</td><td class="badge badge-info">done</td></tr>
    </tbody>
  </table>
</body>
</html>
INNER_EOF

# 2. Open for review
npx -y lavish-axi .lavish/plan.html

# 3. Poll for feedback
npx -y lavish-axi poll .lavish/plan.html
```

## Where it fits in AI Town

- `skills/lavish/SKILL.md` — skill entry (defers to the CLI as source of truth).
- Load `token-economy` every task; add `lavish` when producing a visual/review artifact (max 3 skills total).
