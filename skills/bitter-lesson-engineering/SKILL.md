---
name: bitter-lesson-engineering
description: Audit prompts, AGENTS/skills/rules, and workflows for over-prescriptive brittle guidance. Use when instructions are bloated, agents are over-constrained, or maintenance cost is rising.
---

# Bitter Lesson Engineering

Prefer general, scalable, verifiable mechanisms over long brittle prompt rules when the model/capability can handle it.

## Audit questions
- Is this rule compensating for a model limitation that no longer exists?
- Is it a hard safety/correctness constraint, or stylistic micromanagement?
- Can it be enforced by code/tooling/tests instead of prose?
- Does it duplicate another rule?
- Is the rule specific, testable, and necessary?

## Keep
- Security/privacy/data-loss boundaries.
- Repo-specific invariants and ownership boundaries.
- Verification requirements.
- Non-obvious domain constraints.

## Trim / replace
- Verbose step-by-step scripts the agent can infer.
- Redundant style guidance.
- Rules better enforced by linter/typecheck/tests/CI.
- Large prompt blocks with low signal.

## Output
- **Keep** - rule + reason.
- **Trim** - rule + why removable/risky.
- **Replace with mechanism** - rule + script/check/test/tool.
- **Net effect** - expected clarity/maintenance/context improvement.
