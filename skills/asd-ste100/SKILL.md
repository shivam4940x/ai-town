---
name: asd-ste100
description: "Use when English text must be parsed without a human to resolve ambiguity — tool descriptions, error messages, inter-agent instructions, system prompts, status reports — and misreading has a real cost, or when text reads as dense, hedged, or easy to misparse. Triggers: disambiguate, STE100 rewrite, apply Simplified Technical English, plain-language rewrite, controlled-language rewrite, rewrite so an agent cannot misread this. Not for creative or marketing copy."
metadata:
  version: 0.4.1
---

# Simplified Technical English (ASD-STE100)

ASD-STE100 is a controlled-language standard from aerospace/defense to stop technicians from misreading instructions. It removes the two biggest misreading sources: words with multiple meanings, and sentences with multiple structures.

This skill applies that discipline for **AI agents or downstream systems** parsing English strings — error messages, tool descriptions, inter-agent instructions, status reports — without a human to resolve ambiguity.

## When to Use

- Agent output reads as dense, jargon-heavy, or ambiguous.
- Text consumed by another agent, translation pipeline, or non-native reader; misparsing has cost.
- Writing prompts, system messages, tool descriptions — remove ambiguity before a model sees it.
- Want before/after comparison showing which rule was violated and how rewrite fixes it.

Not for creative or marketing copy — STE is deliberately flat and literal.

## Two Modes

**Strict** — procedures, error messages, tool/function descriptions, inter-agent instructions, safety text. Apply every rule including hard length caps and one-word-one-meaning discipline.

**STE-flavored** — READMEs, PR descriptions, changelogs, explanatory prose. Apply structural rules fully; lexical rules advisory. Keep sentence length caps, active voice, simple tenses, no phrasal verbs, no semicolons, no nominalization, no marketing adjectives; drop one-word-one-meaning lockdown.

## Core Rewrite Rules

### Structural rules — apply these

| Rule | Do | Don't |
|---|---|---|
| Active voice | "The agent deletes the file." | "The file is deleted (by the agent)." — unless actor genuinely unknown/irrelevant |
| No phrasal verbs | "Remove the panel." / "Start the job." | "Take off the panel." / "Spin up the job." |
| One instruction per sentence | "Open the file. Read line 3." | "Open the file and read line 3, then check if it matches." |
| Sentence length | ≤20 words instructions/procedures, ≤25 words descriptions | Long compound/subordinate-clause sentences |
| No semicolons | Split into separate sentences | Any semicolon — STE bans the mark outright |
| Noun clusters | ≤3 words ("fuel pump valve") | 4+ word stacks ("high pressure fuel pump inlet valve assembly") |
| No ellipsis | Keep subject, verb, article explicit | Drop words ("Files not backed up will be lost") |
| Keep modality | "The request **may have** failed." | Promote hedge to fact ("The request failed.") |
| Paragraph limits | One topic per paragraph, ≤6 sentences | Multi-topic paragraphs |
| Lists for sequences | Numbered/bulleted list for 3+ steps | Bury sequence in prose sentence |

### Lexical rules — direction of travel only

| Rule | Do | Don't |
|---|---|---|
| One word, one meaning | Pick one verb per action, reuse it ("check" not "check/verify/confirm") | Rotate synonyms for same idea |
| One part of speech per word | "Apply oil to the valve" (oil = noun) | "Oil the valve" (oil = verb) |
| Verb, not noun | "Analyze the log." | "Perform an analysis of the log." |
| Domain terms | Keep necessary technical terms, define once if not common English | Use jargon without defining it |

### Simple tenses — apply with one exception

STE permits infinitive, imperative, simple present, simple past, simple future, past participle as adjective. Excludes present perfect: "we received the report", not "we have received the report".

**Exception:** Where compound form carries information simple form cannot — current relevance ("the job has completed" = output available now) or hedge ("may have failed") — keep it and flag the departure.

## Scan Checklist (six mechanical habits)

1. **Synonym rotation** — same thing, several names ("user", "customer", "client"). Fix: pick one, use every time.
2. **Hedge stacking** — helpers pile up until sentence asserts nothing. Fix: state claim or delete it.
3. **Nominalization** — action frozen into noun ("perform an analysis of"). Fix: use verb ("analyze").
4. **Marketing adjectives** — seamless, robust, powerful, cutting-edge, effortless, blazing-fast. Fix: delete or replace with measurement.
5. **Run-on sentences** — several ideas joined by semicolons/em dashes. Fix: one idea per sentence.
6. **Soft phrasal verbs** — spin up, reach out, dive into, kick off. Fix: single plain verb (start, contact, read, begin).

## Process

1. Pick mode (Strict or STE-flavored). Say which only when user asks for rule table.
2. Read input once for meaning — don't rewrite before understanding.
3. Walk sentence by sentence. Flag every rule violation. In STE-flavored mode, flag lexical rules but don't enforce. Run `scripts/ste-lint.py` for mechanical first pass (checks semicolons, sentence length, phrasal verbs, nominalization, marketing adjectives, synonym rotation, dangling-conjunction, passive voice, compound tenses). `--baseline N` tolerates N hard violations; `--disable rule1,rule2` silences named rules.
4. Rewrite each flagged sentence preserving meaning exactly. If rewrite drops necessary precision (safety condition, scope qualifier, number), keep longer phrasing and flag it.
   - **Check modality before rewrite.** Hedges ("may", "could", "sometimes", "is likely to") carry confidence — a shorter sentence upgrading hedge to fact is a different claim.
   - Never add a fact the source did not state.
5. Output rewritten text (see Output Format). Keep mode choice and rule analysis internal unless user asks.
6. If input already complies, say so — don't force changes.

## Output Format

**Default: rewritten text only.** Most callers want a result to paste into tool description, error string, or prompt. Print simplified text alone. No preamble, mode announcement, violation count, summary, rule table, or closing offer.

**One permitted addition:** if step 4 kept longer phrasing on purpose, add single line after text prefixed `Kept as-is:` naming the phrase and precision that would be lost.

**On request: rule table.** When user asks "show the diff", "which rules did it break", "explain changes", "before/after":

```markdown
| Rule violated | Original | Simplified |
|---|---|---|
| Present perfect tense | "We have received your request." | "We received your request." |
| Noun cluster (4+ words) | "the agent task queue priority handler" | "the handler that sets task-queue priority" |

Mode: Strict. 7 violations found.
```

Follow with one-line note on anything deliberately not simplified and why.

## Boundaries

**Will:**
- Rewrite ambiguous/dense English into short, single-meaning, active-voice sentences.
- Return rewritten text alone by default; name rules applied when user asks.
- Preserve every fact, condition, scope qualifier.
- Preserve strength of every hedge; add no claim source didn't make.
- Suggest one-line glossary entry for domain terms that must stay.

**Will not:**
- Reproduce ASD's ~900-word dictionary verbatim — treat official download as source of truth.
- Simplify creative, marketing, or persuasive copy where voice/nuance are the point.
- Silently drop safety condition, exception, or scope qualifier — flag trade-off instead.
- Convert "may have failed" → "failed", or "could be caused by X" → "X is the cause".
- Guarantee aerospace/defense-grade STE compliance — this is a general-purpose clarity tool.
- Make weak content true or useful — STE fixes form, not substance.
- Shorten past clarity — stop when unambiguous, not when shortest.

## Additional Resources

- `references/writing-rules.md` — fuller summary of 9 rule sections and dictionary structure with citations.
- `examples/before-after.md` — worked examples: rule illustrations, agent-output examples.
- `scripts/ste-lint.py` — deterministic stdlib-only linter for structural rules. Exit 1 when hard violations exceed `--baseline` (default 0); advisory findings never fail; `--disable` silences named rules. Never flags hedges or modality.
