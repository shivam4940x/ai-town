---
name: systems-thinking
description: Analyze systems as interacting parts with feedback loops, delays, incentives, and leverage points. Use for architecture, process, reliability, or recurring organizational/technical problems.
---

# Systems Thinking

Use when local fixes keep failing or behavior emerges from interactions.

## Core lens
- **Elements** - components/actors.
- **Interconnections** - flows, dependencies, information, incentives.
- **Purpose/function** - what the system actually optimizes for (not stated intent).
- **Feedback loops** - reinforcing (amplifying) or balancing (stabilizing).
- **Delays** - lag between action and effect causes oscillation/overshoot.

## Method
1. Define boundary and time horizon.
2. Map stocks/flows or key dependencies.
3. Identify feedback loops and delays.
4. Find leverage points (information flow, rules, incentives, constraints, goals).
5. Propose intervention with expected second-order effects.
6. Define signals/metrics to detect improvement or harm.

## Output
- System map (textual is fine)
- Key loops/delays
- Root structural cause
- Leverage-point intervention
- Risks/unintended consequences
- Verification signals

## AI-town use
- Good for multi-agent orchestration, config drift, memory/process hygiene, and CI/review bottlenecks.
- Avoid large process additions when a small rule/automation fixes the loop.
