# Graph Report - ai-town  (2026-12-02)

## Corpus Check
- 40 files · ~69,344 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .example 1, .lock 1)

## Summary
- 526 nodes · 1193 edges · 19 communities (17 shown, 2 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 5 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `020a6ba7`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- common.ts
- doctor.ts
- lib/project-context.ts
- ai-town-guardrails.ts
- scan-conflicts.ts
- createRuntimeAdapter
- report.ts
- compilerOptions
- opencode.json
- scripts
- lib/learning.ts
- event-log.ts
- mcp.json
- self-improvement-loop.sh
- learning-graph.ts
- memory-graph.ts
- legacyStatus
- resolveCommand

## God Nodes (most connected - your core abstractions)
1. `getRootDir()` - 26 edges
2. `syncConfigs()` - 23 edges
3. `applyLearningProposal()` - 21 edges
4. `loadLocalConfig()` - 20 edges
5. `run()` - 18 edges
6. `compilerOptions` - 18 edges
7. `AgentMemoryClient` - 16 edges
8. `createRuntimeAdapter()` - 15 edges
9. `normalizePathForCompare()` - 15 edges
10. `main()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `checkRolesConfig()` --calls--> `findMasterAgent()`  [EXTRACTED]
  scripts/doctor.ts → scripts/common.ts
- `checkMemoryFreshness()` --calls--> `scanMemoryFreshness()`  [EXTRACTED]
  scripts/doctor.ts → scripts/lib/memory.ts
- `createContextProvider()` --calls--> `readProjectContext()`  [EXTRACTED]
  scripts/adapters/context-provider.ts → scripts/lib/project-context.ts
- `createRuntimeAdapter()` --calls--> `getRootDir()`  [EXTRACTED]
  scripts/adapters/runtime-adapter.ts → scripts/common.ts
- `createRuntimeAdapter()` --calls--> `loadLocalConfig()`  [EXTRACTED]
  scripts/adapters/runtime-adapter.ts → scripts/common.ts

## Import Cycles
- None detected.

## Communities (19 total, 2 thin omitted)

### Community 0 - "common.ts"
Cohesion: 0.06
Nodes (68): createContextProvider(), readPreferenceDocs(), formatPersonalContextMarkdown(), readOptionalText(), resolvePrefsRoot(), stripTemplateComments(), truncateBounded(), applyCliOverrides() (+60 more)

### Community 1 - "doctor.ts"
Cohesion: 0.06
Nodes (31): SUPPORTED_HARNESSES, args, availableAgents, Check, checkMemoryFreshness(), checkRolesConfig(), checks, CheckState (+23 more)

### Community 2 - "lib/project-context.ts"
Cohesion: 0.10
Nodes (27): FreshnessResult, assertContained(), DEFAULT_PROJECT_CONTEXT_MAX_CHARS, DEFAULT_PROJECT_STALE_AFTER_DAYS, finalizeBounded(), formatProjectContextMarkdown(), FormatProjectContextOptions, inspectFile() (+19 more)

### Community 3 - "ai-town-guardrails.ts"
Cohesion: 0.11
Nodes (30): ALLOWED_ENV_EXAMPLES, ALLOWED_MEMORY_ROLES, applyCompactionContext(), applyToolExecuteAfter(), checkShellCommand(), checkToolExecuteBefore(), detectGitCheckoutKind(), extractPatchPaths() (+22 more)

### Community 4 - "scan-conflicts.ts"
Cohesion: 0.09
Nodes (34): ensureSkillsJunction(), getHomeDir(), normalizePathForCompare(), readJsonSafe(), checkDotEnv(), checkManagedManifest(), checkMemoryDb(), checkSkillsJunction() (+26 more)

### Community 5 - "createRuntimeAdapter"
Cohesion: 0.30
Nodes (9): createRuntimeAdapter(), probe(), requireSession(), resolveActiveRuntime(), spawnShell(), extractPipeErrorMessage(), formatManualCommand(), parseJsonSafe() (+1 more)

### Community 6 - "report.ts"
Cohesion: 0.18
Nodes (17): DEFAULT_SECRET_PATTERNS, escapeRe(), normalizePath(), patchLeaks(), RedactContext, redactObject(), walk(), RedactResult (+9 more)

### Community 7 - "compilerOptions"
Cohesion: 0.10
Nodes (20): compilerOptions, esModuleInterop, exactOptionalPropertyTypes, forceConsistentCasingInFileNames, isolatedModules, lib, module, moduleResolution (+12 more)

### Community 8 - "opencode.json"
Cohesion: 0.10
Nodes (19): command, environment, type, command, type, type, url, MEMORY_DB_PATH (+11 more)

### Community 9 - "scripts"
Cohesion: 0.09
Nodes (23): devDependencies, @types/bun@^1.4.5, @types/node@^26.6.11, typescript@^7.0.2, name, private, scripts, bootstrap (+15 more)

### Community 10 - "lib/learning.ts"
Cohesion: 0.06
Nodes (67): main(), parseSince(), printProposal(), readOption(), readPositiveIntOption(), resolveRole(), resolveRoot(), run() (+59 more)

### Community 11 - "event-log.ts"
Cohesion: 0.29
Nodes (7): checkEventLogHealth(), appendEvent(), checkEventLog(), EventLogCheck, getEventLogPath(), readEvents(), TownEvent

### Community 12 - "mcp.json"
Cohesion: 0.29
Nodes (6): MEMORY_DB_PATH, agent-memory-mcp, {{HOME}}/.caveman/bin/caveman-mcp{{EXE_EXT}}, agent-memory, caveman, context7

### Community 15 - "learning-graph.ts"
Cohesion: 0.10
Nodes (41): addEdge(), buildClusters(), buildEdges(), buildLearningGraph(), BuildLearningGraphOptions, buildTimeline(), connectedComponents(), edgeKey() (+33 more)

### Community 16 - "memory-graph.ts"
Cohesion: 0.10
Nodes (28): AgentMemoryClient, AgentMemoryClientOptions, asRecord(), JsonRpcResponse, normalizeEntry(), normalizeTags(), parseToolPayload(), AgentMemoryInput (+20 more)

### Community 17 - "legacyStatus"
Cohesion: 0.33
Nodes (6): legacyCore, legacyHarnesses, legacyOptional, legacySetup, legacyStatus(), printSection()

### Community 18 - "resolveCommand"
Cohesion: 0.40
Nodes (5): resolveCommand(), checkCoreClis(), checkHarnesses(), checkOptionalClis(), checkRtkIntegration()

## Knowledge Gaps
- **3 isolated node(s):** `agent-memory-mcp`, `MEMORY_DB_PATH`, `{{HOME}}/.caveman/bin/caveman-mcp{{EXE_EXT}}`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 189 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `getRootDir()` connect `common.ts` to `doctor.ts`, `lib/project-context.ts`, `ai-town-guardrails.ts`, `scan-conflicts.ts`, `createRuntimeAdapter`, `report.ts`, `lib/learning.ts`, `event-log.ts`, `memory-graph.ts`?**
  _High betweenness centrality (0.066) - this node is a cross-community bridge._
- **What connects `agent-memory-mcp`, `MEMORY_DB_PATH`, `{{HOME}}/.caveman/bin/caveman-mcp{{EXE_EXT}}` to the rest of the system?**
  _3 weakly-connected nodes found - possible missing edges._
- **Should `common.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05613951266125179 - nodes in this community are weakly interconnected._
- **Why does `AgentMemoryClient` connect `memory-graph.ts` to `lib/learning.ts`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Should `doctor.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05555555555555555 - nodes in this community are weakly interconnected._
- **Why does `createRuntimeAdapter()` connect `createRuntimeAdapter` to `common.ts`, `doctor.ts`?**
  _High betweenness centrality (0.028) - this node is a cross-community bridge._
- **Should `lib/project-context.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09803921568627451 - nodes in this community are weakly interconnected._