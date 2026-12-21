---
id: T-261221-11
verifier: claude-code@t74#master-verify-11
verdict: pass
proof_rerun:
  - {"cmd":"bun run evals -- --dry-run","exit":0}
  - {"cmd":"bun test tests/evals.test.ts","exit":0}
scope_violations: []
codes: []
---

## Acceptance check
- ✅ 3 YAML + 3 fixture folders validate — diff ba4f292..1e539d0, dry-run re-run by close
- ✅ tests/evals.test.ts passes — re-run by close
- ✅ manual: workflow runs dry-run only (checkout, setup-bun, install, dry-run); bun.lock present for --frozen-lockfile

## Findings
- Important: none
- Nit: none

