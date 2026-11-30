---
name: red-team
description: Adversarially stress-test plans, designs, specs, or code changes by attacking load-bearing claims and ranking findings by severity. Use when user asks to red-team, poke holes, find weaknesses, or stress test.
---

# Red Team

Attack the argument/design, not the author. Use `council` for collaborative path-finding.

## Modes
- **Quick** - 4-6 strongest objections/findings.
- **Full** - claim decomposition, adversarial passes, severity ranking, mitigations, steelman + counterargument.

## Protocol

### 1. Identify load-bearing claims
Extract the claims/assumptions that would cause failure if false (security, correctness, operability, cost, adoption, performance, data integrity).

### 2. Attack
For each important claim, test:
- Evidence: is it supported?
- Failure modes: how does it break?
- Edge cases: what inputs/states/environments were ignored?
- Incentives/operations: who maintains it, what drifts, what gets abused?
- Reversibility: blast radius and rollback.

### 3. Rank findings
Severity:
- **Critical** - likely severe security/data-loss/system failure
- **High** - major correctness/availability/cost/compliance risk
- **Medium** - plausible degradation or maintainability risk
- **Low** - minor concern/noise (discard unless useful)

Each finding must include: **claim**, **attack**, **evidence/reasoning**, **impact**, **severity**, **mitigation**.

### 4. Report
- **Strongest failure mode first**
- **Ranked findings**
- **Steelman** - best case for the proposal
- **Counterargument / residual risk** - what remains even after mitigations
- **Go/No-go or guarded next step**

## AI-town guardrails
- Do not recommend bypassing security/privacy/write-gates/single-writer rules.
- Be concrete; no vague “might be risky”.
- If evidence is missing, label as assumption and propose a cheap test.
