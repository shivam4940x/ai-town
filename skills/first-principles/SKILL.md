---
name: first-principles
description: Deconstruct problems to fundamental truths, classify hard constraints vs assumptions, and rebuild solutions from what must be true. Use when user asks for first-principles thinking, to challenge assumptions, or to redesign from fundamentals.
---

# First Principles

Use this skill when a problem is trapped by analogy, habit, or inherited constraints.

## Ideal outcome
- Identify the irreducible goal/outcome (not the current mechanism).
- Classify every relevant element as **hard constraint**, **soft constraint**, or **assumption**.
- Rebuild a solution from hard constraints and verified facts only.
- State which assumption was most limiting.

## Process

### 1. Deconstruct
- State the problem in plain terms.
- Break it into components/facts/costs/requirements.
- Ask: "What is this irreducibly trying to achieve?"

### 2. Challenge
For each element, assign one label:
- **Hard constraint** - physics, math, law, security boundary, explicit non-negotiable requirement, or verified invariant.
- **Soft constraint** - policy, convention, budget choice, team habit, tool preference, reversible tradeoff.
- **Assumption** - unverified belief; needs evidence or experiment.

Require evidence for "hard constraint" claims. If evidence is missing, downgrade to assumption.

### 3. Reconstruct
- Build from hard constraints + verified facts.
- Ignore inherited implementation unless it survives scrutiny.
- Compare rebuilt approach vs current approach.
- Name risks, unknowns, and cheapest validation.

## Output format (adapt to depth)
- **Brief:** irreducible goal, key classifications, rebuilt recommendation, biggest limiting assumption.
- **Full:** component breakdown, constraint table, reconstruction, comparison, validation/next experiment.

## AI-town guardrails
- Do not bypass security, privacy, data-loss, or authorization constraints by calling them "soft".
- Preserve user intent and explicit requirements.
- Prefer small verifiable experiments before large irreversible changes.
