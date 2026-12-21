---
name: interview
description: Stop assuming. Before non-trivial work, fill slots from memory and repo first, then ask the user only what remains. Record answers so they are never asked twice.
---
## Slots
project, goal/outcome, scope in/out, acceptance/proof, constraints, sensitivity, ship target, domain terms.

## Procedure
1. Check slots. Fill each from the request, context.md, decisions.md, glossary.md, and the repo.
2. Classify each blank slot as blocking, defaultable, or cosmetic. Blocking changes the work. Defaultable has a safe convention. Cosmetic does not matter.
3. Self-answer first. Grep memory (project filtered), glossary.md, graph, and code. Anything answered gets a citation, not a question.
4. Ask only blocking slots. Max 4 questions per round. Max 2 rounds. Each question: one decision, 2 to 4 options, recommended option first with one-line why, plus what to do if no answer.
5. State defaults for defaultable slots in one line: "Assuming: X, Y, Z — say if wrong." Do not ask.
6. Record. Answers go to memory/projects/<p>/decisions.md (dated, one line each) and agent-memory type:decision. New terms go to glossary.md. Remaining assumptions go to task.md ## Assumptions.
7. Stop after round 2. Proceed with explicit assumptions. Never loop.
## Question format
One decision, 2 to 4 options, recommended option first with one-line why, plus what to do if no answer.
## Recording
decisions.md: `- YYYY-MM-DD | <slot> | <answer> (<who>) | src: <task-id|chat>`
glossary.md: `- **term** — meaning (src)`
agent-memory: type:decision.
task.md: ## Assumptions heading holds remaining assumptions.
## Never
- Ask what the repo or memory already answers.
- Ask open-ended "any other requirements?" questions.
- Ask permission for reversible, in-scope actions.
- Ask one question per turn. Batch them.
- Proceed silently on a blocking unknown.
