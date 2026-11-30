---
name: council
description: Run a multi-perspective debate to weigh options and find the best path. Use for architecture decisions, tradeoffs, specs, or when the user asks for council/debate/multiple perspectives.
---

# Council

Use Council for collaborative deliberation, not pure adversarial attack (use `red-team` for that).

## When to use
- Design/architecture tradeoffs
- Competing proposals or unclear direction
- Need multiple stakeholder perspectives before committing

## Inputs to collect
- Decision/question
- Constraints, non-goals, success criteria
- Relevant facts/files/links
- Desired depth: **DEBATE** (default) or **QUICK**

## Protocol

### 1. Frame
State the decision, constraints, and what evidence is available. Do not debate a vague question.

### 2. Build 3-4 distinct member briefs
Each member must have:
- **Name/role**
- **Perspective/stance**
- **What they optimize for**
- **What they will challenge**

Pick perspectives relevant to the question (e.g., user/operator, implementer, security/risk, simplicity/cost, performance). Avoid duplicate personas.

### 3. Run rounds
- **QUICK:** 1 round - initial positions + key risks.
- **DEBATE:** 3 rounds
  1. Initial positions with evidence
  2. Rebuttals - members answer each other's actual points by name
  3. Convergence - what changed, what remains disputed

If using subagents/herdr workers, split by available harnesses/roles when useful; do not invent unavailable agents. If a member fails/unavailable, name it explicitly.

### 4. Synthesize
Deliver:
- **Verdict / recommended path**
- **Why** (evidence and tradeoffs)
- **Disagreements that remain**
- **Risks / mitigations**
- **Next action / cheapest validation**

## Quality bar
- Members engage the supplied facts, not generic opinions.
- No fake consensus; preserve real disagreement.
- Recommendations must respect stated constraints and ai-town guardrails.
- End only when the synthesis is complete; do not hand off mid-round.
