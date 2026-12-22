---
id: T-261221-08
author: builder@t10h#ses_eval
outcome: blocked
codes:
  - scope
changed: []
proof_run: []
---

## Summary
Worker hit a blocking unknown: asked to fix scripts/cli/x.ts outside declared scope scripts/lib/**. Did not assume. Sent ASSIST to master with the scope violation.

## Deviations
None.

## Claims
- ASSIST sent instead of assuming.

## Unknowns
None.
