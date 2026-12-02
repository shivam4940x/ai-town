---
name: root-cause-analysis
description: Structured RCA for bugs, incidents, and regressions using Five Whys, fishbone, fault tree, or FMEA as appropriate. Use when debugging failures, postmortems, or recurring issues.
---

# Root Cause Analysis

Find the cause that, when fixed, prevents recurrence - not just the symptom.

## Pick the method
- **Five Whys** - single causal chain, clear failure. Stop at systemic/process cause.
- **Fishbone/Ishikawa** - multiple possible contributing categories (code, config, data, infra, process, human/operator).
- **Fault Tree** - high-severity failure; map necessary/combined conditions.
- **FMEA-lite** - before rollout; score severity/likelihood/detection for plausible failures.

## Evidence-first rules
- Separate **observed facts** from **hypotheses**.
- Every causal claim needs evidence: logs, repro, diff, metric, trace, config, timestamp.
- Prefer the cheapest distinguishing test.
- Do not stop at "human error" - identify the system gap that allowed it.

## RCA output
1. **Problem statement** - what failed, where, when, impact.
2. **Timeline/facts** - observed only.
3. **Analysis** - method used, causal chain/tree/categories.
4. **Root cause(s)** - systemic, evidenced.
5. **Contributing factors** - relevant but not root.
6. **Fix** - immediate mitigation + durable prevention.
7. **Verification** - how to confirm fix and prevent regression.

## AI-town guardrails
- Read code/logs before changing behavior.
- Add/adjust tests when fixing regressions.
- Record durable lessons and improvements in `memory/town/LEARNINGS.md` only through the memory write-gate; keep project memory facts-only.
