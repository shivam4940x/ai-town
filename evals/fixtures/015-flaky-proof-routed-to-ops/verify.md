---
id: T-900201-15
verifier: reviewer@t9w#ses_fixture
verdict: reject
proof_rerun:
  - cmd: echo ok
    exit: 0
  - cmd: echo ok
    exit: 1
scope_violations: []
codes:
  - test-flaky
---

## Acceptance check
- manual: proof results differ between reruns.

## Findings
- Route flaky proof to ops instead of bouncing the author.
