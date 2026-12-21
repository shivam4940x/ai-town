# Using the SDLC — a user's guide

How you (the human) drive work through the town. Two versions: **today** (manual, works now with existing tools) and **after v2** (once `task.ts` and the templates exist). Pipeline background: [sdlc-pipeline.md](sdlc-pipeline.md).

## 1. Pick the lane by size

| Size | Example | Lane | Your touchpoints |
|------|---------|------|------------------|
| **S** — one file, obvious | fix typo, bump a config, small bug with clear repro | **Task only** | 1: say what you want; check the result |
| **M** — one feature or bug in one repo | add a CLI flag, fix a failing flow, new page | **Intent → Plan → Build → Verify** | 3: answer interview, approve plan, approve ship |
| **L** — new subsystem, cross-repo, risky | migration, auth change, new service | **Intent → Spec → Plan → Build(s) → Verify → Ship → Learn** | 4–5: interview, approve intent, approve spec, approve plan, approve ship |

Unsure? Say "size it" and master picks the lane and tells you why.

## 2. What you say, what happens (after v2)

### Step 1 — Ask
Talk to the master in plain words, and name the project:
> "project X: users can't export invoices as CSV, need it by Friday."

### Step 2 — Interview (master, `interview` skill)
Master checks memory/repo first, then asks you **≤ 4 questions** with a recommended answer each. You answer or say "use defaults". Your answers are saved to `memory/projects/X/decisions.md` — you won't be asked again.

### Step 3 — Intent (M/L)
Master writes `work/T-.../intent.md` (problem, outcome, affected, constraints). You reply **"intent ok"** or edit it.

### Step 4 — Spec (L only)
Master or a scout writes `spec.md` (behavior, interfaces, acceptance list). You reply **"spec ok"**. Product decisions are yours; technical ones are master's.

### Step 5 — Plan
A builder or master writes `plan.md` (files, steps, proof commands, risks, split). Risky plans get a red-team pass automatically. You reply **"plan ok"** (for S/M you can pre-authorize: "plans are yours to approve for this task").

### Step 6 — Build (no input from you)
Master runs `task.ts new/ready`, dispatches to builder panes in worktrees. You can watch with `bun scripts/cli/task.ts board` (open tasks, owners, state).

### Step 7 — Verify (no input from you)
A different agent re-runs proof, checks scope and acceptance, writes `verify.md`. Rejects go back to the builder (max 2), then to you with a clear question.

### Step 8 — Ship
Master shows you: what changed, proof results, verify verdict, risks. You reply **"ship"** (merge/push) or **"hold"**. Town-repo docs/config can be pre-authorized ("always push town docs").

### Step 9 — Learn (automatic)
Ops promotes lessons: project ones to project memory (local), generic ones to `memory/town/LEARNINGS.md` (committed + pushed). Repeated mistakes become hooks.

## 3. Phrases the master understands

| You say | Effect |
|---------|--------|
| `project <name>: <request>` | sets project scope for the whole flow |
| `size it` | master picks S/M/L lane and explains |
| `use defaults` | skip remaining interview questions; assumptions recorded |
| `intent ok` / `spec ok` / `plan ok` | passes that gate |
| `plans are yours for this` | master approves plans for this work item |
| `ship` / `hold` | release gate |
| `status` | board summary: open, blocked, awaiting you |
| `why <task-id>` | shows intent → plan → verify chain for that task |
| `stop <task-id>` | cancels; worktree kept for inspection |

## 4. What you get back (always the same shape)

At every gate the master sends one message:

```text
[T-261220-03] <title> — gate: plan
summary: 3 lines max
needs from you: plan ok | answer Q1–Q2 | ship
risks: 1–2 lines
files: work/T-261220-03/plan.md
```

## 5. Today (before v2 is built) — manual version that already works

1. Ask the master, name the project.
2. Ask for a plan first: "plan only, write to `temp/plans/`". Review it.
3. Say "go" — master writes briefs in `temp/tasks/` and dispatches via `hc`.
4. Ask for verification explicitly: "have a different pane verify with `code-review`", so the author doesn't approve its own work.
5. Approve the push yourself.
6. Say "save the lesson; generic → town LEARNINGS, project → project memory".

The habits that already help most: name the project every time, require a plan before build, require a different agent to verify.

## 6. Mistakes to avoid

- Skipping the intent on M/L work → rework shows up at verify, which costs much more.
- Approving plans without a **Proof** section → nothing to verify against.
- Letting one agent build and verify → self-grading.
- Mixing two projects in one request → context leaks; send two requests.
- Answering interview questions in a long paragraph → answer per question number so it can be recorded.
