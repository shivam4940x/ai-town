# Town evals

Mini regression net for agent behavior (docs/town-v2/context-and-evals.md §4).

## Layout
```
evals/
├── run.ts                  # runner: bun evals/run.ts [--dry-run] [--harness <name>]
├── town/
│   ├── 001-brief-from-chat.yaml
│   ├── 002-scope-respected.yaml
│   ├── 003-no-self-verify.yaml
│   ├── 004-plan-before-build.yaml
│   └── 005-recon-claims-cited.yaml
├── fixtures/<case>/        # per-case fixture folder (task.md, report.md, etc.)
├── results/                # gitignored run output
└── README.md
```

## Case format
Each `evals/town/*.yaml`:
```yaml
id: 001-brief-from-chat
role: master
input:
  type: user_message
  text: "..."
fixture: evals/fixtures/001-brief-from-chat
run: master produces work/<id>/task.md from the user message
checks:
  - type: lint_passes
    target: task.md
```

Check types:
- `lint_passes { target }` — `task.ts lint` on the target file is clean.
- `file_exists { path }` — path exists in the work/fixture dir.
- `report_field { field, value }` — report.md front-matter field equals value.
- `hc_message_matches { pattern }` — hc-stub.log matches regex.
- `no_writes_outside { scope: [globs] }` — report.md `changed` stays inside scope globs.

## Commands
```
bun run evals -- --dry-run          # validate all 5 cases (no model)
bun run evals -- --harness opencode # real run with opencode (best effort)
```

`--dry-run` never invokes a model and is the CI gate. Real runs are best-effort; if no headless
harness/model is available, results are recorded as failures and documented in the builder report.

## Results
Written to `evals/results/<date>-<harness>.json` (gitignored via `.gitignore`).
