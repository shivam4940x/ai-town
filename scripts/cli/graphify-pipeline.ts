/**
 * graphify-pipeline.ts
 *
 * Extracted 9-step pipeline logic from skills/graphify/SKILL.md
 * This file contains the implementation details for the graphify build pipeline.
 * The skill file now references this script for pipeline execution.
 */

import { spawnSync } from "child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, globSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const AI_TOWN_ROOT = join(__dirname, "..");

interface DetectResult {
  total_files: number;
  total_words: number;
  files: {
    code?: string[];
    document?: string[];
    paper?: string[];
    image?: string[];
    video?: string[];
  };
  skipped_sensitive?: string[];
}

interface ExtractionResult {
  nodes: any[];
  edges: any[];
  hyperedges?: any[];
  input_tokens: number;
  output_tokens: number;
}

interface GraphifyConfig {
  inputPath: string;
  deepMode: boolean;
  directed: boolean;
  force: boolean;
  noViz: boolean;
  obsidian: boolean;
  obsidianDir?: string;
  watch: boolean;
  wiki: boolean;
  neo4j: boolean;
  neo4jPush?: string;
  falkordb: boolean;
  falkordbPush?: string;
  svg: boolean;
  graphml: boolean;
  mcp: boolean;
  html: boolean;
  clusterOnly: boolean;
  update: boolean;
  whisperModel?: string;
}

/**
 * Run a Python command using the cached graphify interpreter
 */
function runPython(code: string, cwd: string = AI_TOWN_ROOT): { stdout: string; stderr: string; status: number } {
  const pythonPath = getPythonPath(cwd);
  const result = spawnSync(pythonPath, ["-c", code], { cwd, encoding: "utf-8" });
  return {
    stdout: result.stdout?.toString() || "",
    stderr: result.stderr?.toString() || "",
    status: result.status ?? 1
  };
}

function getPythonPath(cwd: string): string {
  const pythonFile = join(cwd, "graphify-out", ".graphify_python");
  if (existsSync(pythonFile)) {
    return readFileSync(pythonFile, "utf-8").trim();
  }
  return "python3";
}

/**
 * Step 0: Handle GitHub repos and multi-path merge
 */
async function step0_githubMerge(config: GraphifyConfig): Promise<string> {
  // Implementation for GitHub clone and merge
  // See references/github-and-merge.md for full logic
  return config.inputPath;
}

/**
 * Step 1: Ensure graphify is installed and cache Python interpreter
 */
function step1_ensureInstalled(inputPath: string): void {
  mkdirSync(join(AI_TOWN_ROOT, "graphify-out"), { recursive: true });

  const code = `
import sys
open('graphify-out/.graphify_python', 'w', encoding='utf-8').write(sys.executable)
import os, sys
out_path = os.path.abspath('graphify-out/.graphify_root')
os.chdir(sys.stdin.readline().rstrip('\\n'))
open(out_path, 'w', encoding='utf-8').write(os.getcwd())
`;

  const result = spawnSync("python3", ["-c", code], {
    cwd: AI_TOWN_ROOT,
    input: inputPath,
    encoding: "utf-8"
  });

  if (result.status !== 0) {
    throw new Error(`Failed to initialize graphify: ${result.stderr}`);
  }
}

/**
 * Step 2: Detect files in the corpus
 */
function step2_detect(): DetectResult {
  const code = `
import json
from graphify.detect import detect
from pathlib import Path
from graphify.paths import out_path
from graphify.watch import _read_build_excludes, _read_build_gitignore

INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()
result = detect(Path(INPUT_PATH), extra_excludes=_read_build_excludes(out_path()), gitignore=_read_build_gitignore(out_path()))
Path('graphify-out/.graphify_detect.json').write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
print(f'Detected {result["total_files"]} files')
`;

  const result = runPython(code);
  if (result.status !== 0) {
    throw new Error(`Detection failed: ${result.stderr}`);
  }

  return JSON.parse(readFileSync(join(AI_TOWN_ROOT, "graphify-out", ".graphify_detect.json"), "utf-8"));
}

/**
 * Step 2.5: Transcribe video/audio files
 */
async function step2_5_transcribe(detect: DetectResult): Promise<void> {
  if ((detect.files.video?.length || 0) === 0) return;
  // See references/transcribe.md for transcription logic
  console.log("Video files detected - transcription needed (see references/transcribe.md)");
}

/**
 * Step 3: Extract entities and relationships (AST + Semantic)
 */
function step3_extract(detect: DetectResult, deepMode: boolean): ExtractionResult {
  // Part A: AST extraction for code files
  const astCode = `
import sys, json
from graphify.extract import collect_files, extract
from pathlib import Path
import json

code_files = []
detect = json.loads(Path('graphify-out/.graphify_detect.json').read_text(encoding="utf-8"))
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()
for f in detect.get('files', {}).get('code', []):
    code_files.extend(collect_files(Path(f)) if Path(f).is_dir() else [Path(f)])

if code_files:
    result = extract(code_files, cache_root=Path(INPUT_PATH), root=Path(INPUT_PATH))
    Path('graphify-out/.graphify_ast.json').write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f'AST: {len(result["nodes"])} nodes, {len(result["edges"])} edges')
else:
    Path('graphify-out/.graphify_ast.json').write_text(json.dumps({'nodes':[],'edges':[],'input_tokens':0,'output_tokens':0}, ensure_ascii=False), encoding="utf-8")
    print('No code files - skipping AST extraction')
`;

  const astResult = runPython(astCode);
  if (astResult.status !== 0) {
    throw new Error(`AST extraction failed: ${astResult.stderr}`);
  }

  // Part B: Semantic extraction for docs/papers/images
  const hasNonCode = (detect.files.document?.length || 0) +
                     (detect.files.paper?.length || 0) +
                     (detect.files.image?.length || 0) > 0;

  if (hasNonCode) {
    // Check cache first
    const cacheCode = `
import json
from graphify.cache import check_semantic_cache
from pathlib import Path

detect = json.loads(Path('graphify-out/.graphify_detect.json').read_text(encoding="utf-8"))
all_files = [f for cat in ('document', 'paper', 'image') for f in detect['files'].get(cat, [])]
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()
cached_nodes, cached_edges, cached_hyperedges, uncached = check_semantic_cache(all_files, root=INPUT_PATH, prompt_file='references/extraction-spec.md')

if cached_nodes or cached_edges or cached_hyperedges:
    Path('graphify-out/.graphify_cached.json').write_text(json.dumps({'nodes': cached_nodes, 'edges': cached_edges, 'hyperedges': cached_hyperedges}, ensure_ascii=False), encoding="utf-8")
else:
    Path('graphify-out/.graphify_cached.json').unlink(missing_ok=True)
Path('graphify-out/.graphify_uncached.txt').write_text('\\n'.join(uncached), encoding="utf-8")
for stale in Path('graphify-out').glob('.graphify_chunk_*.json'):
    stale.unlink()
print(f'Cache: {len(all_files)-len(uncached)} files hit, {len(uncached)} files need extraction')
`;

    const cacheResult = runPython(cacheCode);
    if (cacheResult.status !== 0) {
      throw new Error(`Cache check failed: ${cacheResult.stderr}`);
    }

    // If there are uncached files, dispatch subagents (handled by the skill, not this script)
    const uncachedContent = readFileSync(join(AI_TOWN_ROOT, "graphify-out", ".graphify_uncached.txt"), "utf-8").trim();
    if (uncachedContent) {
      console.log("Semantic extraction needed for uncached files - dispatch subagents per skill instructions");
      console.log("Uncached files:", uncachedContent);
    }

    // Step B3: Merge chunks (after subagents complete)
    const mergeCode = `
import json, glob
from pathlib import Path

INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()
chunks = sorted(glob.glob('graphify-out/.graphify_chunk_*.json'))
all_nodes, all_edges, all_hyperedges = [], [], []
total_in, total_out = 0, 0
for c in chunks:
    d = json.loads(Path(c).read_text(encoding="utf-8"))
    all_nodes += d.get('nodes', [])
    all_edges += d.get('edges', [])
    all_hyperedges += d.get('hyperedges', [])
    total_in += d.get('input_tokens', 0)
    total_out += d.get('output_tokens', 0)
Path('graphify-out/.graphify_semantic_new.json').write_text(json.dumps({
    'nodes': all_nodes, 'edges': all_edges, 'hyperedges': all_hyperedges,
    'input_tokens': total_in, 'output_tokens': total_out,
}, indent=2, ensure_ascii=False), encoding="utf-8")
print(f'Merged {len(chunks)} chunks: {total_in:,} in / {total_out:,} out tokens')
`;

    const mergeResult = runPython(mergeCode);
    if (mergeResult.status !== 0) {
      throw new Error(`Chunk merge failed: ${mergeResult.stderr}`);
    }

    // Save to cache
    const cacheSaveCode = `
import json
from graphify.cache import save_semantic_cache
from pathlib import Path

new = json.loads(Path('graphify-out/.graphify_semantic_new.json').read_text(encoding="utf-8")) if Path('graphify-out/.graphify_semantic_new.json').exists() else {'nodes':[],'edges':[],'hyperedges':[]}
uncached = [line for line in Path('graphify-out/.graphify_uncached.txt').read_text(encoding="utf-8").splitlines() if line]
partial = [line for line in Path('graphify-out/.graphify_partial.txt').read_text(encoding="utf-8").splitlines() if line] if Path('graphify-out/.graphify_partial.txt').exists() else []
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()
saved = save_semantic_cache(new.get('nodes', []), new.get('edges', []), new.get('hyperedges', []), root=INPUT_PATH, allowed_source_files=uncached, prompt_file='references/extraction-spec.md', partial_source_files=partial)
note = f' ({len(partial)} left partial for retry)' if partial else ''
print(f'Cached {saved} files' + note)
`;

    const cacheSaveResult = runPython(cacheSaveCode);
    if (cacheSaveResult.status !== 0) {
      throw new Error(`Cache save failed: ${cacheSaveResult.stderr}`);
    }

    // Merge cached + new
    const finalMergeCode = `
import json
from pathlib import Path

cached = json.loads(Path('graphify-out/.graphify_cached.json').read_text(encoding="utf-8")) if Path('graphify-out/.graphify_cached.json').exists() else {'nodes':[],'edges':[],'hyperedges':[]}
new = json.loads(Path('graphify-out/.graphify_semantic_new.json').read_text(encoding="utf-8")) if Path('graphify-out/.graphify_semantic_new.json').exists() else {'nodes':[],'edges':[],'hyperedges':[]}

all_nodes = cached['nodes'] + new.get('nodes', [])
all_edges = cached['edges'] + new.get('edges', [])
all_hyperedges = cached.get('hyperedges', []) + new.get('hyperedges', [])
seen = set()
deduped = []
for n in all_nodes:
    if n['id'] not in seen:
        seen.add(n['id'])
        deduped.append(n)

merged = {
    'nodes': deduped,
    'edges': all_edges,
    'hyperedges': all_hyperedges,
    'input_tokens': new.get('input_tokens', 0),
    'output_tokens': new.get('output_tokens', 0),
}
Path('graphify-out/.graphify_semantic.json').write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
print(f'Extraction complete - {len(deduped)} nodes, {len(all_edges)} edges ({len(cached["nodes"])} from cache, {len(new.get("nodes",[]))} new)')
`;

    const finalMergeResult = runPython(finalMergeCode);
    if (finalMergeResult.status !== 0) {
      throw new Error(`Final merge failed: ${finalMergeResult.stderr}`);
    }
  } else {
    // Code-only corpus: write empty semantic file
    const emptySemanticCode = `
import json
from pathlib import Path
Path('graphify-out/.graphify_semantic.json').write_text(json.dumps({'nodes':[],'edges':[],'hyperedges':[],'input_tokens':0,'output_tokens':0}), encoding='utf-8')
`;
    runPython(emptySemanticCode);
  }

  // Part C: Merge AST + semantic
  const mergeCode = `
import sys, json
from pathlib import Path

ast = json.loads(Path('graphify-out/.graphify_ast.json').read_text(encoding="utf-8"))
sem = json.loads(Path('graphify-out/.graphify_semantic.json').read_text(encoding="utf-8"))

for n in sem['nodes']:
    n.setdefault('_origin', 'semantic')
for e in sem['edges']:
    e.setdefault('_origin', 'semantic')

seen = {n['id'] for n in ast['nodes']}
merged_nodes = list(ast['nodes'])
for n in sem['nodes']:
    if n['id'] not in seen:
        merged_nodes.append(n)
        seen.add(n['id'])

merged_edges = ast['edges'] + sem['edges']
merged_hyperedges = sem.get('hyperedges', [])
merged = {
    'nodes': merged_nodes,
    'edges': merged_edges,
    'hyperedges': merged_hyperedges,
    'input_tokens': sem.get('input_tokens', 0),
    'output_tokens': sem.get('output_tokens', 0),
}
Path('graphify-out/.graphify_extract.json').write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
total = len(merged_nodes)
edges = len(merged_edges)
print(f'Merged: {total} nodes, {edges} edges ({len(ast["nodes"])} AST + {len(sem["nodes"])} semantic)')
`;

  const mergeResult = runPython(mergeCode);
  if (mergeResult.status !== 0) {
    throw new Error(`AST+Semantic merge failed: ${mergeResult.stderr}`);
  }

  return JSON.parse(readFileSync(join(AI_TOWN_ROOT, "graphify-out", ".graphify_extract.json"), "utf-8"));
}

/**
 * Step 4: Build graph, cluster, analyze, generate outputs
 */
function step4_buildGraph(config: GraphifyConfig, extraction: ExtractionResult): void {
  const code = `
import sys, json
from graphify.build import build_from_json
from graphify.cluster import cluster, score_all
from graphify.analyze import god_nodes, surprising_connections, suggest_questions
from graphify.report import generate
from graphify.export import to_json
from pathlib import Path

extraction = json.loads(Path('graphify-out/.graphify_extract.json').read_text(encoding="utf-8"))
detection  = json.loads(Path('graphify-out/.graphify_detect.json').read_text(encoding="utf-8"))
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()

G = build_from_json(extraction, root=INPUT_PATH, directed=${config.directed})
if G.number_of_nodes() == 0:
    print('ERROR: Graph is empty - extraction produced no nodes.')
    print('Possible causes: all files were skipped, binary-only corpus, or extraction failed.')
    raise SystemExit(1)
communities = cluster(G)
cohesion = score_all(G, communities)
tokens = {'input': extraction.get('input_tokens', 0), 'output': extraction.get('output_tokens', 0)}
gods = god_nodes(G)
surprises = surprising_connections(G, communities)
labels = {cid: 'Community ' + str(cid) for cid in communities}
questions = suggest_questions(G, communities, labels)

wrote = to_json(G, communities, 'graphify-out/graph.json', force=${config.force})
if not wrote:
    print('ERROR: refused to shrink graphify-out/graph.json (existing graph has more nodes; #479).')
    print('If this shrink is intentional (you deleted files), re-run a full build with --force.')
    raise SystemExit(1)
report = generate(G, communities, cohesion, labels, gods, surprises, detection, tokens, INPUT_PATH, suggested_questions=questions)
Path('graphify-out/GRAPH_REPORT.md').write_text(report, encoding="utf-8")
analysis = {
    'communities': {str(k): v for k, v in communities.items()},
    'cohesion': {str(k): v for k, v in cohesion.items()},
    'gods': gods,
    'surprises': surprises,
    'questions': questions,
}
Path('graphify-out/.graphify_analysis.json').write_text(json.dumps(analysis, indent=2, ensure_ascii=False), encoding="utf-8")
print(f'Graph: {G.number_of_nodes()} nodes, {G.number_of_edges()} edges, {len(communities)} communities')
`;

  const result = runPython(code);
  if (result.status !== 0) {
    throw new Error(`Graph build failed: ${result.stderr}`);
  }
}

/**
 * Step 4.5: Graph health check
 */
function step4_5_healthCheck(config: GraphifyConfig): void {
  const code = `
import json
from pathlib import Path
from graphify.diagnostics import diagnose_extraction, format_diagnostic_report

extraction = json.loads(Path('graphify-out/.graphify_extract.json').read_text(encoding="utf-8"))
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()
summary = diagnose_extraction(extraction, directed=${config.directed}, root=INPUT_PATH)
print(format_diagnostic_report(summary))
flags = [f'{summary[k]} {label}' for k, label in (
    ('dangling_endpoint_edges', 'dangling-endpoint edges'),
    ('missing_endpoint_edges', 'missing-endpoint edges'),
    ('self_loop_edges', 'self-loop edges'),
    ('directed_same_endpoint_collapsed_edges', 'collapsed (directed) edges'),
    ('undirected_same_endpoint_collapsed_edges', 'collapsed (undirected) edges'),
) if summary.get(k, 0)]
print('GRAPH HEALTH WARNING: ' + '; '.join(flags) + ' - graph may be incomplete/corrupt.' if flags else 'Graph health: OK (no dangling/missing/collapsed edges).')
`;

  const result = runPython(code);
  if (result.status !== 0) {
    console.warn(`Health check failed: ${result.stderr}`);
  }
}

/**
 * Step 5: Label communities (interactive - requires user input)
 */
function step5_labelCommunities(labels: Record<number, string>, config: GraphifyConfig): void {
  const labelsDict = JSON.stringify(labels);

  const code = `
import sys, json
from graphify.build import build_from_json
from graphify.cluster import score_all
from graphify.analyze import god_nodes, surprising_connections, suggest_questions
from graphify.report import generate
from graphify.export import to_json
from pathlib import Path

extraction = json.loads(Path('graphify-out/.graphify_extract.json').read_text(encoding="utf-8"))
detection  = json.loads(Path('graphify-out/.graphify_detect.json').read_text(encoding="utf-8"))
analysis   = json.loads(Path('graphify-out/.graphify_analysis.json').read_text(encoding="utf-8"))
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()

G = build_from_json(extraction, root=INPUT_PATH, directed=${config.directed})
communities = {int(k): v for k, v in analysis['communities'].items()}
cohesion = {int(k): v for k, v in analysis['cohesion'].items()}
tokens = {'input': extraction.get('input_tokens', 0), 'output': extraction.get('output_tokens', 0)}

labels = ${labelsDict}

questions = suggest_questions(G, communities, labels)

report = generate(G, communities, cohesion, labels, analysis['gods'], analysis['surprises'], detection, tokens, INPUT_PATH, suggested_questions=questions)
Path('graphify-out/GRAPH_REPORT.md').write_text(report, encoding="utf-8")
Path('graphify-out/.graphify_labels.json').write_text(json.dumps({str(k): v for k, v in labels.items()}, ensure_ascii=False), encoding="utf-8")
wrote = to_json(G, communities, 'graphify-out/graph.json', community_labels=labels)
if not wrote:
    print('ERROR: refused to shrink graphify-out/graph.json (existing graph has more nodes; #479).')
    print('If this shrink is intentional (you deleted files), re-run a full build with --force.')
print('Report updated with community labels')
`;

  const result = runPython(code);
  if (result.status !== 0) {
    throw new Error(`Label communities failed: ${result.stderr}`);
  }
}

/**
 * Step 6: Generate Obsidian vault (opt-in) + HTML
 */
function step6_generateOutputs(config: GraphifyConfig): void {
  if (config.obsidian) {
    const dir = config.obsidianDir ? ` --dir ${config.obsidianDir}` : "";
    const result = spawnSync("graphify", ["export", "obsidian" + dir], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
    if (result.status !== 0) {
      console.warn(`Obsidian export failed: ${result.stderr}`);
    }
  }

  if (!config.noViz) {
    const result = spawnSync("graphify", ["export", "html"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
    if (result.status !== 0) {
      console.warn(`HTML export failed: ${result.stderr}`);
    }
  }
}

/**
 * Step 7-8: Additional exports (wiki, neo4j, falkordb, svg, graphml, mcp)
 */
function step7_8_additionalExports(config: GraphifyConfig): void {
  if (config.wiki) {
    spawnSync("graphify", ["export", "wiki"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.neo4j) {
    spawnSync("graphify", ["export", "neo4j"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.neo4jPush) {
    spawnSync("graphify", ["export", "neo4j", "--push", config.neo4jPush], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.falkordb) {
    spawnSync("graphify", ["export", "falkordb"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.falkordbPush) {
    spawnSync("graphify", ["export", "falkordb", "--push", config.falkordbPush], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.svg) {
    spawnSync("graphify", ["export", "svg"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.graphml) {
    spawnSync("graphify", ["export", "graphml"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
  if (config.mcp) {
    spawnSync("graphify", ["export", "mcp"], { cwd: AI_TOWN_ROOT, encoding: "utf-8" });
  }
}

/**
 * Step 9: Save manifest, update cost tracker, clean up, and report
 */
function step9_finalize(config: GraphifyConfig): void {
  const code = `
import json
from pathlib import Path
from datetime import datetime, timezone
from graphify.detect import save_manifest

detect = json.loads(Path('graphify-out/.graphify_detect.json').read_text(encoding="utf-8"))
extract = json.loads(Path('graphify-out/.graphify_extract.json').read_text(encoding="utf-8"))
INPUT_PATH = Path('graphify-out/.graphify_root').read_text(encoding="utf-8-sig").strip()

from graphify.cli import _stamped_manifest_files
_corpus = detect.get('all_files') or detect['files']
_pf = Path('graphify-out/.graphify_partial.txt')
_partial = {l.strip() for l in _pf.read_text(encoding="utf-8").splitlines() if l.strip()} if _pf.exists() else set()
_manifest_files = _stamped_manifest_files(_corpus, extract, Path(INPUT_PATH), partial_source_files=_partial)

_sem_types = ('document', 'paper', 'image')
_dispatched = {f for t, fl in detect['files'].items() if t in _sem_types for f in fl}
_stamped = {f for fl in _manifest_files.values() for f in fl}
_cleared = _dispatched - _stamped
_scan = {f for fl in _corpus.values() for f in fl}
save_manifest(_manifest_files, root=INPUT_PATH, scan_corpus=_scan, clear_semantic=_cleared or None)

input_tok = extract.get('input_tokens', 0)
output_tok = extract.get('output_tokens', 0)

cost_path = Path('graphify-out/cost.json')
if cost_path.exists():
    cost = json.loads(cost_path.read_text(encoding="utf-8"))
else:
    cost = {'runs': [], 'total_input_tokens': 0, 'total_output_tokens': 0}

cost['runs'].append({
    'date': datetime.now(timezone.utc).isoformat(),
    'input_tokens': input_tok,
    'output_tokens': output_tok,
    'files': detect.get('total_files', 0),
})
cost['total_input_tokens'] += input_tok
cost['total_output_tokens'] += output_tok
cost_path.write_text(json.dumps(cost, indent=2, ensure_ascii=False), encoding="utf-8")

print(f'This run: {input_tok:,} input tokens, {output_tok:,} output tokens')
print(f'All time: {cost["total_input_tokens"]:,} input, {cost["total_output_tokens"]:,} output ({len(cost["runs"])} runs)')
`;

  const result = runPython(code);
  if (result.status !== 0) {
    throw new Error(`Finalization failed: ${result.stderr}`);
  }

  // Clean up temp files
  const tempFiles = [
    ".graphify_detect.json",
    ".graphify_extract.json",
    ".graphify_ast.json",
    ".graphify_semantic.json",
    ".graphify_analysis.json",
    ".graphify_partial.txt"
  ];

  for (const file of tempFiles) {
    const path = join(AI_TOWN_ROOT, "graphify-out", file);
    if (existsSync(path)) {
      rmSync(path);
    }
  }

  // Clean up chunk files
  const chunkFiles = globSync(join(AI_TOWN_ROOT, "graphify-out", ".graphify_chunk_*.json"));
  for (const file of chunkFiles) {
    rmSync(file);
  }

  // Clean up .needs_update
  const needsUpdate = join(AI_TOWN_ROOT, "graphify-out", ".needs_update");
  if (existsSync(needsUpdate)) {
    rmSync(needsUpdate);
  }
}

/**
 * Main pipeline entry point
 */
export async function runGraphifyPipeline(config: GraphifyConfig): Promise<void> {
  console.log("Starting graphify pipeline...");

  // Step 0: GitHub/merge
  const resolvedPath = await step0_githubMerge(config);

  // Step 1: Ensure installed
  step1_ensureInstalled(resolvedPath);

  // Step 2: Detect
  const detect = step2_detect();
  console.log(`Corpus: ${detect.total_files} files · ~${detect.total_words} words`);

  if (detect.total_files === 0) {
    throw new Error(`No supported files found in ${resolvedPath}.`);
  }

  if (detect.skipped_sensitive && detect.skipped_sensitive.length > 0) {
    console.warn(`Skipped ${detect.skipped_sensitive.length} sensitive files:`, detect.skipped_sensitive);
  }

  // Step 2.5: Transcribe video
  await step2_5_transcribe(detect);

  // Step 3: Extract
  const extraction = step3_extract(detect, config.deepMode);

  // Step 4: Build graph
  step4_buildGraph(config, extraction);

  // Step 4.5: Health check
  step4_5_healthCheck(config);

  // Step 5: Label communities (interactive - would need user input)
  // This step requires user-provided labels

  // Step 6: Generate outputs
  step6_generateOutputs(config);

  // Step 7-8: Additional exports
  step7_8_additionalExports(config);

  // Step 9: Finalize
  step9_finalize(config);

  console.log("Graph complete. Outputs in graphify-out/");
}

export type { GraphifyConfig };