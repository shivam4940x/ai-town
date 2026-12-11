---
name: graphify
description: "Use for any question about a codebase, its architecture, file relationships, or project content — especially when graphify-out/ exists, where the question should be treated as a graphify query first. Turns any input (code, docs, papers, images, videos) into a persistent knowledge graph with god nodes, community detection, and query/path/explain tools."
---

# /graphify

Turn any folder of files into a navigable knowledge graph with community detection, an honest audit trail, and three outputs: interactive HTML, GraphRAG-ready JSON, and a plain-language GRAPH_REPORT.md.

## Usage

```
graphify                                             # full pipeline on current directory
graphify <path>                                      # full pipeline on specific path
graphify https://github.com/<owner>/<repo>           # clone repo then run full pipeline
graphify <url1> <url2> ...                           # clone multiple repos, merge into one graph
graphify <path> --mode deep                          # thorough extraction, richer INFERRED edges
graphify <path> --update                             # incremental - re-extract only new/changed files
graphify <path> --force                              # full rebuild allowing graph shrink
graphify <path> --directed                           # build directed graph (preserves edge direction)
graphify <path> --whisper-model medium               # larger Whisper model for transcription
graphify <path> --cluster-only                       # rerun clustering on existing graph
graphify <path> --no-viz                             # skip visualization, just report + JSON
graphify <path> --svg                                # also export graph.svg
graphify <path> --graphml                            # export graph.graphml (Gephi, yEd)
graphify <path> --neo4j                              # generate graphify-out/cypher.txt for Neo4j
graphify <path> --neo4j-push bolt://localhost:7687   # push directly to Neo4j
graphify <path> --falkordb                           # generate graphify-out/cypher.txt for FalkorDB
graphify <path> --falkordb-push falkordb://localhost:6379  # push directly to FalkorDB
graphify <path> --mcp                                # start MCP stdio server for agent access
graphify <path> --watch                              # watch folder, auto-rebuild on changes
graphify <path> --wiki                               # build agent-crawlable wiki
graphify <path> --obsidian --obsidian-dir ~/vaults/my-project  # write vault to custom path
graphify add <url>                                   # fetch URL, save to ./raw, update graph
graphify add <url> --author "Name"                   # tag who wrote it
graphify add <url> --contributor "Name"              # tag who added it to the corpus
graphify query "<question>"                          # BFS traversal - broad context
graphify query "<question>" --dfs                    # DFS - trace a specific path
graphify query "<question>" --budget 1500            # cap answer at N tokens
graphify path "AuthModule" "Database"                # shortest path between two concepts
graphify explain "SwinTransformer"                   # plain-language explanation of a node
```

## What graphify is for

Drop any folder of code, docs, papers, images, or video into graphify and get a queryable knowledge graph. Persistent across sessions, honest audit trail (EXTRACTED/INFERRED/AMBIGUOUS), community detection surfaces cross-document connections you wouldn't think to ask about.

**When a graph is worth building:** AST extraction of code is fast and free, but semantic extraction of docs, papers and images runs the model over every file, which can cost minutes and tokens.

If a graph already exists, query it. With no graph, one targeted lookup ("where is X defined", "what calls Y") is faster and free with `grep`/`Read`. Build one when you expect many questions against this corpus, the corpus is large/unfamiliar, the question needs links text search cannot see (doc to code, across documents), or it is structural (communities, bridges, import cycles).

**Trust rule (existing graph):** Treat `graphify-out/graph.json` as the source of truth for structure and relationships. Answer with `graphify query` / `path` / `explain` / `god-nodes` / `affected` first; read files only to quote exact line-level content the graph cannot represent, or when the query returns no match. If the graph lacks a file type or symbol, close the gap with a refresh/rebuild instead of permanently working around it.

## Pipeline Implementation

The 9-step build pipeline is implemented in `scripts/cli/graphify-pipeline.ts`. The skill orchestrates the pipeline; the script contains the deterministic extraction, clustering, and export logic.

**Fast path — existing graph:** Before doing anything else, check whether `graphify-out/graph.json` exists. If it exists AND the user's request is a natural-language question about the codebase (NOT an explicit rebuild command like `--update`, `--cluster-only`, or a bare path/URL): **skip the pipeline and jump straight to `graphify query "<question>"`**. Run it immediately. Do not run detect. Do not check corpus size. The graph is already built — use it.

## For /graphify query

When `graphify-out/graph.json` already exists and the user asks a question about the corpus, answer from the graph rather than rebuilding it:

```
graphify query "<question>"
```

Before traversal, expand the question against the graph's own vocabulary so a wording mismatch does not collapse the answer to noise. If the `graphify query` CLI is unavailable, fall back to an inline NetworkX traversal of `graphify-out/graph.json`. Answer using only what the graph output contains, and quote `source_location` when citing a specific fact.

## For --update and --cluster-only

Both are non-default subcommands. `--update` re-extracts only new or changed files; `--cluster-only` reruns clustering on the existing graph. See `scripts/cli/graphify-pipeline.ts` for both flows.

## For /graphify add and --watch

Neither is part of the default build. When the user runs `/graphify add <url>` to fetch a URL into the corpus, or passes `--watch` to auto-rebuild on file changes, see `scripts/cli/graphify-pipeline.ts`.

## Honesty Rules

- Never invent an edge. If unsure, use AMBIGUOUS.
- Never skip the corpus check warning.
- Always show token cost in the report.
- Never hide cohesion scores behind symbols - show the raw number.
- Never run HTML viz on a graph with more than 5,000 nodes without warning the user.