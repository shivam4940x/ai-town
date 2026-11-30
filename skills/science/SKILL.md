---
name: science
description: Hypothesis-driven debugging and investigation. Use when cause is unclear, multiple explanations fit, or you need the cheapest decisive experiment.
---

# Science

Use the scientific method for debugging and technical investigation.

## Loop
1. **Observe** - gather facts, exact errors, repro steps, scope, recent changes.
2. **Hypothesize** - list plausible explanations. Prefer >=3 when uncertainty is real.
3. **Predict** - for each hypothesis, what would be true/false if it holds?
4. **Test** - run the cheapest decisive test first. Change one variable when possible.
5. **Conclude** - supported / refuted / inconclusive. Update model.
6. **Iterate** - until root cause is evidenced or blocked by missing access/data.

## Rules
- Facts before theories.
- Make hypotheses falsifiable.
- Record negative results; they narrow the search.
- Do not claim certainty without evidence.
- If tests require risky/destructive action, get explicit confirmation.

## Output
- **Observed facts**
- **Hypotheses** (with confidence/rationale)
- **Tests run** (command/action + result)
- **Current best explanation**
- **Next cheapest test** or **fix/verification**
