# LifeOS Merge & Bun Migration Plan (Windows-First)

> **Status:** Approved Direction — **M4 In Progress** (Keep `scripts/*.mjs` on `bun`; trimmed 10-skill core roster for M6)  
> **Target Boundary:** `ai-town` becomes **100% self-contained** inside this repo. Only user personal preferences and machine-local config (`IDENTITY.md`, `TELOS.md`, `PROJECTS.md`, `OPERATIONAL_PREFERENCES.md`, `AI_WRITING_PATTERNS.md`, `local.config.json`, private project notes) live outside the repo at `%USERPROFILE%\.ai-town\` (`AI_TOWN_USER_DIR`).  
> **Platform Scope:** Windows-first (`win32`, NTFS junctions, PowerShell, `hc.exe`, `bun.exe`). macOS/Linux-only components are explicitly excluded.
> **Historical record:** This plan documents the earlier `.mjs` design. First-party sources have since migrated to TypeScript (`.ts`); see `tsconfig.json` and `README.md` for current commands.

---

## 1. Full LifeOS Inventory (Keep / Adapt / Exclude)

### 1.1 Source Directories Inspected (Read-Only)
- **`C:\Users\shivam\VsCode\LifeOS\`:** `CLAUDE.md`, `settings.json`, `package.json`, `bun.lock`, `agents/` (13), `commands/` (34), `workflows/` (5), `hooks/` (`lib/`), `skills/` (**97** skills), `LIFEOS/` (31 subdirectories + `LIFEOS_SYSTEM_PROMPT.md`, `CORTEX_INDEX_POLICY.json`, `LIFEOS_StatusLine.sh`, `VERSION`).
- **`C:\Users\shivam\VsCode\LifeOS-data\USER\`** *(directory tree only; zero private file contents read or included)*: `BUSINESS`, `CONDUIT`, `CONFIG/{CREDENTIALS,TERMINAL,workflow-app-icons}`, `CUSTOMIZATIONS/{ARBOL,DICTATION,SKILLS,TALK,WORKFLOWS}`, `Daemon`, `DATA`, `DIGITAL_ASSISTANT/{REFERENCE,_example}`, `FINANCES`, `GAUNTLET`, `HEALTH`, `INBOX`, `INTEGRATIONS`, `LIFEOS_WORKERS`, `LOCATION`, `MEDIA`, `MEMORY/{KNOWLEDGE,LEARNING,OBSERVABILITY,SKILLS,STATE,WORK}`, `MUSIC`, `PRINCIPAL/VOICE`, `PULSE/Bunker`, `RELAY/state`, `SECURITY/{ACHILLES,THREATMODEL}`, `SOCRATES/questions`, `STATE`, `STATVS`, `TELOS/{CURRENT_STATE,IDEAL_STATE}`, `VERA`, `VIGIL`, `WORK/{MY_ORG,SAMPLE_CONSULTING,SAMPLE_CUSTOMER,YOUR_COMPANIES}`, `WORKFLOWS`.

### 1.2 Absorb into `ai-town/` (Self-Contained)

| LifeOS Source | Target in `ai-town/` | How It Works with OpenCode / `agy` / `hc` |
| :--- | :--- | :--- |
| Selected pure-Markdown skills (`skills/<Name>/`) | `skills/<Name>/` (or `skills/lifeos/` tracked/curated) | Linked via `.agents/skills` NTFS junction; loaded natively by OpenCode (`opencode.json` `skills`) and `agy`. |
| `LIFEOS/USER/MEMORY/{KNOWLEDGE,LEARNING,WORK,STATE}` taxonomy | `memory/` + `memory/projects/_example/` + `memory/README.md` | Pure Markdown conventions + `updated:` freshness frontmatter + `FailureCapture`/`Errata` friction notes. No new DB. |
| `hooks/lib/label-redact.ts`, `LIFEOS/TOOLS/lib/Boundary.ts` ideas | `plugins/ai-town-guardrails.js` + `scripts/common.mjs` | Reimplemented cleanly in zero-dep JS: secret redaction, `realpath` confinement, single-writer worktree guard. |
| `LIFEOS/TOOLS/Doctor.ts` (`decline <name>`) | `scripts/doctor.mjs` + `local.config.json` (`doctor.declined[]`) | Permanently opt out of unused harnesses/tools (`claude`, `kilo`, `pi`, `hermes`) so `doctor` reports clean status. |
| `workflows/CriticPanel.js`, `workflows/ResearchFanout.js`, `agents/*.md` patterns | `skills/town-dispatch/` brief templates / role presets | Translated into multi-harness `RuntimeAdapter` (`hc` / shell) dispatch briefs for `opencode` + `agy`. |
| `LIFEOS/TOOLS/HerdrDisplayAgent.ts` label compaction ideas | `scripts/adapters/runtime-adapter.mjs` | Clean worker pane labels/names when spawning via `hc run --name ... --label ...`. |
| `skills/LifeOS/INSTALL.md` backup-before-write pattern | `scripts/sync-configs.mjs` | Already partially implemented in M2 (`.ai-town.bak`); keep idempotent non-destructive sync. |

### 1.3 Migrate to `%USERPROFILE%\.ai-town\` (User-Owned Outside Repo)

| LifeOS-data Source | Target in `%USERPROFILE%\.ai-town\` | Notes |
| :--- | :--- | :--- |
| `USER/TELOS/*` (`PRINCIPAL_TELOS.md`, `TELOS.md`, `CURRENT_STATE`, `IDEAL_STATE`) | `%USERPROFILE%\.ai-town\preferences\TELOS.md` | Projected read-only into `temp/context/personal-context.md` by `ContextProvider`. |
| `USER/PRINCIPAL/PRINCIPAL_IDENTITY.md` | `%USERPROFILE%\.ai-town\preferences\IDENTITY.md` | Personal role, voice, working style. |
| `USER/CONFIG/OPERATIONAL_PREFERENCES.md` | `%USERPROFILE%\.ai-town\preferences\OPERATIONAL_PREFERENCES.md` | Global work preferences & conventions. |
| `USER/AI_WRITING_PATTERNS.md` | `%USERPROFILE%\.ai-town\preferences\AI_WRITING_PATTERNS.md` | Output style & anti-slop rules. |
| `USER/PROJECTS.md` | `%USERPROFILE%\.ai-town\preferences\PROJECTS.md` | Personal active project list. |
| `ai-town/local.config.json` (optional move) | `%USERPROFILE%\.ai-town\local.config.json` | Already supported in M2 (`loadLocalConfig()` prefers `USER_PREFS_DIR/local.config.json`). |
| `USER/MEMORY/{KNOWLEDGE,LEARNING,WORK}` (personal notes) | `%USERPROFILE%\.ai-town\memory\` (optional) or `ai-town/memory/projects/<name>/` | Repo-specific notes stay in `ai-town/memory/projects/<name>/` (gitignored); personal cross-project notes stay in `%USERPROFILE%\.ai-town\`. |

### 1.4 Exclude (macOS / Linux / Out of Scope)

| LifeOS Component | Reason for Exclusion |
| :--- | :--- |
| `LIFEOS/PULSE/` (`MenuBar/PulseMenuBar.swift`, `*.plist`, `*.service`, `:31337` web server) | macOS Swift menu-bar + `launchd`/`systemd` dashboard; out of scope for lightweight CLI control plane. |
| `LIFEOS/RELAY/` (`RelayHost.swift`), `LIFEOS/PEOPLE/` (`ContactsCli.swift`), `LIFEOS/DICTATION/`, `LIFEOS/LOCATION/` | macOS-only iMessage/Contacts/Dictation/CoreLocation Swift integrations. |
| `LIFEOS/TOOLS/FaceBox.swift` | macOS Swift vision helper. |
| `LIFEOS/STATUSLINE/`, `LIFEOS_StatusLine.sh`, `commands/statusline.md` | Claude-Code Unix shell statusline + `launchd` refresher. |
| `LIFEOS/CODEX/`, `LIFEOS/MAESTRO/`, `LIFEOS/HERMES/` (sidecar daemon), `hooks/` (`.hook.ts`) | Harness-specific Claude/Codex/iMessage wrappers; replaced by `ai-town`'s `sync-configs.mjs` + `plugins/ai-town-guardrails.js`. |
| `LIFEOS/CONDUIT`, `LIFEOS/VIGIL`, `LIFEOS/STATVS`, `LIFEOS/CENSVS`, `LIFEOS/VERA`, `LIFEOS/SOCRATES`, `LIFEOS/ATLAS`, `LIFEOS/BUNKER`, `LIFEOS/WORKFLOWS`, `LIFEOS/WORK`, `LIFEOS/RINGS`, `LIFEOS/ROUTER`, `LIFEOS/AS3`, `LIFEOS/IDEALSTATE`, `LIFEOS/EVIDENCE`, `LIFEOS/REVIEW`, `LIFEOS/ERRATA`, `LIFEOS/ASSAY`, `LIFEOS/ALGORITHM` | Heavy LifeOS-specific daemon/ledger/Cloudflare/GitHub-Issue subsystems; only cherry-pick lightweight patterns (Section 3), never the runtime trees. |
| `commands/` (34 slash-command `.md`), `agents/` (13 Claude subagent `.md`), `CLAUDE.md`, `settings.json` | Claude-Code-specific; `ai-town` uses `AGENTS.md`, `local.config.json` roles, and OpenCode/Antigravity configs. |
| `node_modules/` & `bun.lock` inside `LifeOS/` | Never vendor third-party `node_modules/` or lockfiles from LifeOS. |

### 1.5 License & Binary Hygiene
- **Attribution:** `danielmiessler/LifeOS` is **MIT-licensed** (`ai-town` is also **MIT**). Add a root `THIRD_PARTY_NOTICES.md` attributing `danielmiessler/LifeOS` (MIT License) for every adapted skill, pattern, or template derived from LifeOS, and retain per-skill attribution headers where applicable.
- **Binaries & Swift files:** Scan of `C:\Users\shivam\VsCode\LifeOS` (excluding `node_modules/`) found **0** `.exe`/`.dll`/`.so`/`.dylib` binaries and **4** macOS `.swift` files (`ContactsCli.swift`, `PulseMenuBar.swift`, `RelayHost.swift`, `FaceBox.swift` — all excluded).
- **Heavy deps avoided:** Skills with `package.json` / `node_modules` (`Assay`, `Broadcast`, `Art`, `StoryFilm`, `VideoEssay`) are either skipped or stripped to pure-Markdown patterns so `ai-town` stays **zero-npm-dependency**.

---

## 2. Complete LifeOS Skills Catalog (All 97 Skills)

> **Existing `ai-town` skills (`skills/`):** `town-dispatch` (tracked), plus gitignored local skills `ask-matt`, `backend-patterns`, `code-review`, `impeccable`, `ponytail`.  
> **Summary Counts:** **16 `BRING`** · **16 `ADAPT`** · **65 `SKIP`** = **97 total**.

### 2.1 `BRING` (16 Pure-Markdown, High-Signal, Zero-Dependency Skills)

| Skill | Category | 1-Line Purpose | Windows + OpenCode Compatible? | Extra Deps / Scripts | Verdict | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ApertureOscillation` | Thinking | 3-pass tactical, strategic, and synthesis scope-framing method | Yes (pure Markdown) | None (`Intents/` only) | **BRING** | Zero deps; great for architecture scoping. |
| `BeCreative` | Thinking | Single-pass divergent ideation via Verbalized Sampling | Yes (Markdown core) | Optional `Tools/` (skip) | **BRING** | Bring `SKILL.md` + `Intents/` + `ResearchFoundation.md`. |
| `BiasCheck` | Analysis | 3-layer audit of sources, conflicts, and framing bias | Yes (pure Markdown) | None (`Intents/` + `BiasTaxonomy.md`) | **BRING** | Useful for doc/tech evaluation. |
| `BitterLessonEngineering` | Meta / Prompts | Audits AI rules (`AGENTS.md`) for over-prompting vs model capability | Yes (pure Markdown) | None (`Intents/` only) | **BRING** | Pairs directly with `ponytail` to keep `ai-town` lean. |
| `Council` | Multi-Agent | Multi-perspective collaborative debate across distinct roles | Yes (pure Markdown) | None | **BRING** | Maps cleanly onto `opencode` + `agy` + `hc` workers. |
| `ExtractWisdom` | Knowledge | Multi-depth insight and highest-alpha extraction from docs/transcripts | Yes (pure Markdown) | None (`Intents/` + `References/`) | **BRING** | Great for distilling docs into `memory/projects/`. |
| `FirstPrinciples` | Thinking | Deconstructs problems to hard constraints vs assumptions and rebuilds | Yes (pure Markdown) | None (`Intents/` only) | **BRING** | Complements `ask-matt` / architecture reviews. |
| `IterativeDepth` | Analysis | 2–8 sequential multi-lens passes to uncover hidden edge cases | Yes (pure Markdown) | None (`Intents/` + `TheLenses.md`) | **BRING** | Good pre-implementation spec check. |
| `Prompting` | Engineering | Meta-prompting standards & templates for agent instructions | Yes (Markdown core) | Optional `Tools/` (skip) | **BRING** | Bring `Standards.md` + `References/` + `Templates/`. |
| `RedTeam` | Adversarial | Stress-tests plans/architectures via claim attack + steelmanning | Yes (Markdown core) | Optional `Tools/` (skip) | **BRING** | Bring core `Intents/`; skip 11-world-model CLI. |
| `RootCauseAnalysis` | Debugging | Five Whys, Fishbone, Fault Tree, FMEA, blameless postmortem | Yes (pure Markdown) | None | **BRING** | Strong structured debugging complement. |
| `Science` | Debugging | Falsifiable hypotheses + cheapest distinguishing evidence loop | Yes (pure Markdown) | None | **BRING** | High-value for hard bug triage. |
| `Superior` | Architecture | Reframing a system from first-principles ceiling without habit limits | Yes (Markdown core) | Optional `Tools/` (skip) | **BRING** | Bring Markdown intents; skip LifeOS `Tools/`. |
| `SystemsThinking` | Architecture | Iceberg model, causal feedback loops, Meadows leverage points | Yes (pure Markdown) | None | **BRING** | Ideal for multi-agent/control-plane dynamics. |
| `ThreatModel` | Security | Defensive threat model: sensitive-data map, trust boundaries, risks | Yes (Markdown core) | Optional `Tools/` (skip) | **BRING** | Bring Markdown methodology for repo audits. |
| `Unify` | Coherence | Cross-system harmony audit checking rules/docs for contradictions | Yes (Markdown core) | Optional `Tools/` (skip) | **BRING** | Great for keeping `AGENTS.md` + `configs/` consistent. |

### 2.2 `ADAPT` (16 Skills — Strip LifeOS Coupling or Fold into `ai-town`)

| Skill | Category | 1-Line Purpose | Windows + OpenCode Compatible? | Extra Deps / Scripts | Verdict | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `Assay` | Eval / QA | Assertion-first evals, deterministic checks before LLM judges | Partial (`node_modules`!) | `package.json` + `bun.lock` + `Tools/` | **ADAPT** | Extract assertion-first rubric **Markdown patterns only**; never copy `node_modules/`. |
| `Cortex` | Memory | Memory capture, prior-session recall, and knowledge distillation | Partial (LifeOS paths) | `Tools/` (LifeOS Cortex CLI) | **ADAPT** | Adapt taxonomy & recall rules onto `ai-town/memory/` + `agent-memory-mcp`. |
| `CreateSkill` | Meta | Skill scaffolding, frontmatter, and validation guidelines | Partial (LifeOS paths) | `Tools/` | **ADAPT** | Keep a tiny `ai-town` `SKILL.md` checklist; drop LifeOS-only validation scripts. |
| `Development` | Engineering | Spec-first build, test, and verification loop | Partial (ISA-coupled) | `Tools/` | **ADAPT** | Overlaps `ask-matt` + `code-review`; keep only verification-loop checklist if wanted. |
| `Errata` | Feedback | Verbatim friction/bug ledger fed back into system fixes | Partial (Pulse-coupled) | `Tools/` | **ADAPT** | Adapt into a simple `memory/errata.md` or `temp/reports/` friction section. |
| `Hardening` | Testing | Property-based testing with `fast-check` | Yes (needs `fast-check` per project) | Project `fast-check` | **ADAPT** | Pure Markdown guidance; invoke `fast-check` only in repos that already use it. |
| `Harvest` | Knowledge | Mines external content into structured system/knowledge notes | Partial (Cortex paths) | `Tools/` | **ADAPT** | Point output at `memory/projects/<name>/notes.md` (`master`/`ops` write-gate). |
| `Herdr` | Runtime | `hc --skill`/`schema` source-of-truth & pane hygiene rules | Partial (`herdr` vs `hc` CLI) | `Tools/` (`Freshness.ts`) | **ADAPT** | **Overlap:** merge useful source-of-truth rules into `skills/town-dispatch/SKILL.md`. |
| `Hermes` | Harness | Hermes sidecar health, logs, and guard diagnostics | Partial (macOS/Pulse refs) | None (`Intents/`) | **ADAPT** | Fold Windows-safe Hermes checks into `doctor.mjs` / M6 when `hermes` is enabled. |
| `HillClimb` | Optimization | Experiment-driven iterative metric/prompt improvement | Partial (`Errata`/`Assay` refs) | `Tools/` | **ADAPT** | Keep pure experiment-loop workflow; drop LifeOS `Errata`/`ISA` CLI hooks. |
| `Interview` | Context | Refreshes `TELOS` and current-state claims against evidence | Partial (Oura/Conduit refs) | `Tools/` | **ADAPT** | Adapt to review `%USERPROFILE%\.ai-town\preferences\TELOS.md` + `PROJECTS.md`. |
| `Profile` | Identity | Views/edits persistent principal identity file | Partial (`LIFEOS/USER` path) | None (`Intents/`) | **ADAPT** | Re-target to `%USERPROFILE%\.ai-town\preferences\IDENTITY.md`. |
| `Research` | Research | Multi-agent web research with URL verification & confidence tags | Partial (`Tools/` scripts) | `Tools/` | **ADAPT** | Adapt multi-agent protocol for `agy`/`opencode` subagents; drop LifeOS CLI scripts. |
| `Simplify` | Refactoring | Dependency-mapped dead-code & over-abstraction cutting | Yes (pure Markdown) | None | **ADAPT** | **Overlap:** `ponytail` already covers minimalism; adopt its caller-check rule if desired. |
| `Telos` | Goals | Reads/updates goals, narratives, and risk registers | Partial (HTML dashboard) | `Tools/` + templates | **ADAPT** | Re-target to `%USERPROFILE%\.ai-town\preferences\TELOS.md`; skip HTML templates. |
| `Trim` | Context | Shrinks always-on context files without dropping directives | Partial (LifeOS file names) | `Tools/` | **ADAPT** | Adapt for periodic cleanup of `AGENTS.md` and `personal-context.md`. |

### 2.3 `SKIP` (65 Skills — macOS-Only, Claude-Hook-Only, Overkill, or Personal/Domain-Specific)

| Skill | Category | 1-Line Purpose | Windows + OpenCode Compatible? | Extra Deps / Scripts | Verdict | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `AnnualReports` | Intel | Cybersecurity vendor annual report aggregator | Partial | `Data/`, `Tools/` | **SKIP** | Domain-specific report corpus. |
| `Aphorisms` | Personal | Quote bank CRUD with thinker research | Partial | `Database/`, `Tools/` | **SKIP** | Personal writing/newsletter utility. |
| `Art` | Media | Diagrams/illustrations via Nano Banana Pro / Flux | Partial | `Tools/package.json` | **SKIP** | `agy` already includes `image-generator` subagent. |
| `ArtDirection` | Media | Multi-vendor vision critique council for Art/Video | Partial | `Tools/` | **SKIP** | Coupled to `Art` / `HyperFrames` / `StoryFilm`. |
| `ArXiv` | Research | arXiv ML paper search + AlphaXiv overviews | Yes (Markdown) | None | **SKIP** | Niche; `Research` covers general lookups. |
| `AudioEditor` | Media | Spoken audio cleanup via Whisper + ffmpeg | No (ffmpeg/Claude) | `Tools/`, `whisper`, `ffmpeg` | **SKIP** | Media pipeline outside control-plane scope. |
| `Brand` | Personal | Sweeps GitHub/blog/social bios against USER config | Partial | `Tools/` | **SKIP** | Personal branding automation. |
| `BrightData` | Scraping | 4-tier scraping escalating to Bright Data API | No (Interceptor) | Paid API + `Tools/` | **SKIP** | External paid SaaS + macOS Chrome dep. |
| `Broadcast` | Social | Cross-posts to X/LinkedIn/Bluesky/Instagram | Partial | `node_modules/`, `bun.lock` | **SKIP** | Heavy social CLI + personal API keys. |
| `Calibrate` | Eval UI | Local web page to score outputs against taste | Partial (Assay/Pulse) | `Tools/` | **SKIP** | Tied to `Assay` + Pulse UI. |
| `CardBenefits` | Personal | Credit card perks, points, and miles tracker | Yes (Markdown) | None | **SKIP** | Personal finance tracking; out of scope. |
| `Cloudflare` | Infra | Workers/Pages/KV/R2/D1 deploys via `cf` CLI | Partial | `cf` CLI | **SKIP** | Project-specific infra; add only if needed. |
| `Coffee` | Personal | Personal coffee taste & gear corpus | Yes (Markdown) | None | **SKIP** | Personal lifestyle skill. |
| `ComputerUse` | GUI Auto | Drives macOS GUI via Codex/Interceptor | **No (macOS-only)** | `Tools/`, Codex, Chrome | **SKIP** | Explicitly macOS-only. |
| `CreateCLI` | Scaffolding | 3-tier TypeScript CLI generator (Commander/oclif) | Partial | `Tools/` | **SKIP** | Heavy boilerplate vs `ponytail` scripts. |
| `CrimeStats` | Data | US city FBI/police crime statistics lookup | Yes (Markdown) | None | **SKIP** | Niche public-data lookup. |
| `DataRefresh` | Site Ops | Refreshes data-backed public sites & datasets | Partial | `Tools/` | **SKIP** | Tied to LifeOS data sites. |
| `DetectAI` | Writing | Statistical + Pangram + watermark AI-text detection | Partial | External Pangram API | **SKIP** | Out of scope for coding control plane. |
| `Dotfiles` | System | Syncs `~/.zshrc` & `~/.config` to private dotfiles | **No (Unix/zsh)** | `Tools/` | **SKIP** | `ai-town/scripts/sync-configs.mjs` already owns Windows config sync. |
| `Excalidraw` | Diagrams | Live whiteboard via `mcp-excalidraw-server` | Partial | External MCP server | **SKIP** | Optional external MCP, not core. |
| `Explain` | Learning | Spoken lessons & quizzes on projects | Partial | Voice/session state | **SKIP** | Out of scope. |
| `Fabric` | Prompts | Ideal-state ports of Fabric security/reading patterns | Partial | `Tools/` + `Patterns/` | **SKIP** | Large pattern tree; cherry-pick individually if ever needed. |
| `Gifts` | Personal | Gift registry & trend lookup for recipients | Partial | `Tools/` | **SKIP** | Personal lifestyle skill. |
| `Headshot` | Media | Generates AI headshots via Nano Banana Pro | Partial | `Tools/`, paid API | **SKIP** | Personal media generation. |
| `HTML` | Rendering | Deterministic JSON-to-HTML artifact renderer | Partial | `Tools/` | **SKIP** | Extra rendering pipeline. |
| `HyperFrames` | Video | HTML + GSAP animated MP4 video renderer | Partial | `Tools/`, Chromium/ffmpeg | **SKIP** | Heavy video pipeline. |
| `Interceptor` | Browser | Real Chrome + macOS Computer Use verification | **No (macOS/ext)** | External extension + daemon | **SKIP** | Heavy external browser daemon; use `agy` `/browser` when needed. |
| `ISA` | Spec | Ideal State Artifact schema, rating, HTML renderer | Partial | `Context.json` + LifeOS tools | **SKIP** | Heavy LifeOS ceremony; overlaps `ask-matt` planning. |
| `LifeOS` | Meta | LifeOS installer, updater, uninstaller, Doctor | No (LifeOS root) | `Tools/` + `install/` | **SKIP** | Retired once merge into `ai-town` is complete. |
| `LifeOSHooks` | Hooks | Claude Code function-hooks plugin | **No (Claude-only)** | Claude plugin API | **SKIP** | Replaced by `plugins/ai-town-guardrails.js`. |
| `Migrate` | Import | Bulk intake from Apple Notes/Obsidian/Notion | Partial | LifeOS taxonomy | **SKIP** | Manual one-time move to `~/.ai-town/preferences/` is simpler. |
| `Music` | Personal | Personal music taste & playlist builder | Yes (Markdown) | None | **SKIP** | Personal lifestyle skill. |
| `Novelty` | Ideation | Evolutionary causal-theory discovery engine | Yes (Markdown) | None | **SKIP** | Niche philosophical exploration. |
| `OpenSourceManagement` | GitHub | Triage personal GitHub issues/PRs + Ollama model diff | Partial | `gh` CLI + `Tools/` | **SKIP** | Personal repo/Ollama maintenance. |
| `Order` | Commerce | DoorDash / Amazon ordering with spend caps | No (`dd-cli`) | `dd-cli`, `Tools/` | **SKIP** | Personal commerce automation. |
| `Pareto` | Intel | Sweeps YouTube/GitHub/web for topic zeitgeist | Partial | `Tools/` | **SKIP** | Heavy external research workflow. |
| `Presentation` | Slides | Keynote / HTML cue-card decks & sales pitches | **No (Keynote)** | `Tools/`, macOS Keynote | **SKIP** | macOS Keynote & sales decks out of scope. |
| `Prioritize` | Planning | Ranks Pulse priorities via OpenAI job over TELOS | No (Pulse/OpenAI) | `Tools/`, Pulse | **SKIP** | Tied to Pulse & Synapse. |
| `ReadIt` | Voice | Reads text aloud via Fish Audio TTS | No (Fish Audio) | `FISH_API_KEY`, `Tools/` | **SKIP** | Voice/macOS audio out of scope. |
| `Restaurants` | Personal | Household food & restaurant recommendations | Yes (Markdown) | None | **SKIP** | Personal lifestyle skill. |
| `RichFormat` | UI Mod | Claude function-hook ANSI terminal chart/diff drawer | **No (Claude-only)** | Claude hooks | **SKIP** | Claude-Code-only rendering hook. |
| `SecurityMarketData` | Intel | Cybersecurity M&A / funding / market maps | Partial | `Tools/` | **SKIP** | Domain-specific market intel. |
| `SecurityUpdates` | Intel | Ranked digest of security blogs/news (`sources.json`) | Partial | `Tools/` | **SKIP** | News aggregator; out of scope. |
| `Shortcuts` | macOS | Bridges macOS `Shortcuts.app` (HomeKit, etc.) | **No (macOS-only)** | `Tools/`, `Shortcuts.app` | **SKIP** | Explicitly macOS-only. |
| `Speaking` | Career | Scrapes conference CFPs & drafts talk proposals | Partial | `Tools/` | **SKIP** | Personal career workflow. |
| `Spotify` | Personal | Controls Spotify playback & playlists via CLI | Partial | `Tools/`, Spotify API | **SKIP** | Personal media control. |
| `StateLog` | Personal | Mood/energy/workout shorthand journaling (`M4`, `CF5`) | Yes (Markdown) | None | **SKIP** | Personal journaling. |
| `Statvs` | Telemetry | LifeOS append-only status event ledger + replay | No (LifeOS runtime) | `LIFEOS/STATVS/` | **SKIP** | Overkill event-sourcing layer for `ai-town`. |
| `StoryExplanation` | Writing | Narrative/CSE first-person story summaries | Partial | `Tools/` | **SKIP** | Personal content-creation style. |
| `StoryFilm` | Video | Narrated animated story films (Fish Audio + HyperFrames) | No | `package.json`, Fish Audio | **SKIP** | Heavy media generation. |
| `Stripe` | Billing | Stripe SDK billing, MRR, refunds, invoices | Partial | Stripe SDK/keys | **SKIP** | App-specific billing integration. |
| `StudioLights` | Hardware | Aputure/amaran studio lights WebSocket API | No (local hardware) | `Tools/`, amaran app | **SKIP** | Creator studio hardware control. |
| `SuggestSkills` | Meta | Proposes new LifeOS skills from work frustration logs | No (LifeOS logs) | `Tools/` | **SKIP** | Unnecessary once `ai-town` skill catalog is curated. |
| `Upgrade` | Meta | Tracks Anthropic/LifeOS upstream releases & AI news | No (LifeOS/Anthropic) | `Tools/` | **SKIP** | Tied to maintaining LifeOS itself. |
| `USStats` | Data | 90+ US economic/almanac series + FRED/EIA/Treasury | Partial | `Tools/`, API keys | **SKIP** | Domain dataset; out of scope. |
| `VideoEssay` | Video | Narrated video essays via HyperFrames + voice clone | No | `package.json`, audio/video | **SKIP** | Heavy video pipeline. |
| `Vigil` | Monitoring | Always-on 5-min monitoring tick + iMessage routing | **No (daemon/Mac)** | `LIFEOS/VIGIL/` | **SKIP** | Background daemon + iMessage. |
| `Visualize` | Rendering | HTML architecture map generator (`visualize X`) | Partial | `Tools/` | **SKIP** | Extra HTML generator outside core CLI. |
| `Vitals` | macOS | macOS CPU/GPU/swap/thermal diagnostics CLI | **No (macOS-only)** | `Tools/` | **SKIP** | Explicitly macOS-only. |
| `WastewaterCA` | Data | California CDC/CDPH wastewater pathogen surveillance | Partial | `Tools/` | **SKIP** | Region/domain-specific data tool. |
| `Webdesign` | Frontend | UI/UX design & artboard workflows | Partial | `References/`, `Tools/` | **SKIP** | **Overlap:** `ai-town` already has `impeccable`. |
| `Workflows` | Orchestration | LifeOS Workflows v2 YAML/Cloudflare job scheduler | No (LifeOS runtime) | `LIFEOS/WORKFLOWS/` | **SKIP** | Replaced by `town-dispatch` + `RuntimeAdapter`. |
| `WriteStory` | Fiction | 7-layer novel/fiction story-bible scaffolding | Yes (Markdown) | None | **SKIP** | Creative writing; out of scope. |
| `Writing` | Prose | Dictation cleanup & Pangram voice audits | Partial | Pangram/LifeOS tools | **SKIP** | `AI_WRITING_PATTERNS.md` captures the useful prose rules cleanly. |
| `X` | Social | X/Twitter API v2 posting, search, bookmark sweeps | Partial | `xurl`, X API keys | **SKIP** | Social media CLI; out of scope. |

---

## 3. Non-Skill Capabilities to Merge

1. **Multi-Agent Workflow & Agent Patterns (`workflows/` + `agents/`):**
   - Borrow the dispatch patterns from `workflows/CriticPanel.js` (parallel multi-angle review) and `workflows/ResearchFanout.js` (parallel recon fanout) as concise recipes in `skills/town-dispatch/SKILL.md` using `RuntimeAdapter` (`hc` / manual shell) + `opencode` / `agy`.
   - Do **not** import LifeOS's 13 Claude-specific `agents/*.md` or 34 `commands/*.md` files.

2. **4-Tier Markdown Memory Patterns (`USER/MEMORY/` -> `ai-town/memory/` + `%USERPROFILE%\.ai-town\`):**
   - Adopt LifeOS's clean Markdown taxonomy without adding any database (`agent-memory-mcp` + Markdown remains sufficient):
     - **Freshness Frontmatter:** Add optional `updated: YYYY-MM-DD` to `memory/projects/<name>/notes.md` (and `templates/user/preferences/*.md`) so agents flag stale project context before acting.
     - **Learning & Friction Loop (`FailureCapture` / `Errata`):** Add a lightweight `memory/projects/<name>/learnings.md` (or `## Learnings & Gotchas` section in `notes.md`) where `master`/`ops` distills verified fixes and recurring friction from `temp/reports/`.
     - **Personal Cross-Project Preferences:** Stored strictly in `%USERPROFILE%\.ai-town\preferences\` and projected read-only into `temp/context/personal-context.md`.

3. **Selective Tooling Patterns (`LIFEOS/TOOLS/`):**
   - **Doctor Opt-Out (`Doctor.ts decline <name>`):** Support `doctor.declined` in `local.config.json` (e.g. `node scripts/doctor.mjs --decline claude,kilo,pi,hermes`) so intentionally unused harnesses/tools report `[DECLINED]` instead of `[MISSING]`.
   - **Boundary & Redaction (`Boundary.ts` + `hooks/lib/label-redact.ts`):** Already started in `plugins/ai-town-guardrails.js`. Add:
     - `fs.realpathSync` prefix confinement check on existing parent paths so NTFS junctions/symlinks inside allowed paths cannot escape to `.ssh`/`.env`/read-only `preferences/`.
     - Single-writer / worktree reminder or check in `tool.execute.before` when `AI_TOWN_WORKTREE_REQUIRED=1` or multiple writers are active.
     - Destructive shell command guard (`rm -rf` on `$HOME`/`AI_TOWN_ROOT`, `git reset --hard`, `git push --force`) matching `rules-and-guidelines.md` §6.4.

---

## 4. Node → Bun Migration Plan

### 4.1 Verified Local Bun Environment
- **`bun.exe`:** Installed at `C:\Users\shivam\.bun\bin\bun.exe`, version **`1.4.5`** (`[VERIFIED]`).
- **`bunx.exe`:** Installed at `C:\Users\shivam\.bun\bin\bunx.exe`, version **`1.4.5`** (`[VERIFIED]`).
- **Windows Junction Support:** Tested `bun -e` with `fs.symlinkSync(target, link, 'junction')` on Windows: **`junction-ok: true true`** (`[VERIFIED]`).
- **Existing Test Suite Under Bun:** Ran `bun test` (unsandboxed) against all 4 existing test files (`node:test`): **`23 pass, 0 fail across 4 files in 663ms`** (`[VERIFIED]`). *(Note: running `bun test` inside the Windows sandbox hit `Failed to scan non-existent root directory`; running outside sandbox or targeting `bun test tests` should be checked during M4.)*

### 4.2 Decision: Keep `.mjs` on `bun` vs. Convert to `.ts`
- **Recommendation (`ponytail`):** **Keep `scripts/*.mjs` (ESM) running on `bun`** for M4 rather than renaming to `.ts`:
  - Zero file-rename churn across `AGENTS.md`, `README.md`, `rules-and-guidelines.md`, and usermuscle-memory (`bun scripts/sync-configs.mjs`, `bun scripts/doctor.mjs`, `bun scripts/bootstrap.mjs`).
  - Zero build/transpile step, and every script stays runnable on Node as a fallback if ever needed.
  - Only change shebangs (`#!/usr/bin/env bun`), `process.execPath` invocations (which already resolve dynamically to `bun.exe` when started with `bun`!), and add a minimal `package.json` (`{ "name": "ai-town", "private": true, "type": "module", "scripts": { "test": "bun test", "sync": "bun scripts/sync-configs.mjs", "check": "bun scripts/sync-configs.mjs --check", "doctor": "bun scripts/doctor.mjs", "bootstrap": "bun scripts/bootstrap.mjs" } }`).

### 4.3 File-by-File Migration Audit

| File(s) | Current (Node) | Bun Migration Change | Windows Notes |
| :--- | :--- | :--- | :--- |
| `scripts/common.mjs` | `node:fs`, `node:os`, `node:path`, `node:child_process`, `node:url` | 100% compatible with Bun `1.4.5` as-is (`[VERIFIED]`). | `where.exe` lookup works identically. |
| `scripts/bootstrap.mjs` | `#!/usr/bin/env node`, `node:readline`, `fs.symlinkSync(..., 'junction')`, `execFileSync(process.execPath, ...)` | Update shebang to `#!/usr/bin/env bun`; `process.execPath` becomes `bun.exe`; junction creation verified in Bun `1.4.5`. | Test interactive `readline` prompter under Bun on Windows TTY & piped stdin. |
| `scripts/sync-configs.mjs` | `#!/usr/bin/env node`, `node:fs`, `node:path`, `fileURLToPath` | Update shebang to `#!/usr/bin/env bun`; works identically. | Keeps `.ai-town.bak` and marker-bounded `CLAUDE.md`. |
| `scripts/doctor.mjs` | `CORE_CLIS = ['node', 'git', 'npx', 'hc']`, `spawnSync(process.execPath, ...)` | Require `['bun', 'git']`; move `hc` to Recommended/Optional (`READY`/`MISSING`/`DEGRADED`/`DISABLED` via `RuntimeAdapter.probe()`); keep `node`/`npx` as **Optional / Harness-Dependent** (since `opencode` CLI currently runs under Node at `C:\Program Files\nodejs\opencode`). | Add Windows `sh` (Git for Windows) check when `hc` is `READY`. |
| `scripts/adapters/*.mjs` | `node:fs`, `node:path`, `node:child_process` | Compatible as-is; optionally use `Bun.spawnSync` or keep `node:child_process` for identical `runner` signature. | Keeping `node:child_process` avoids rewriting `tests/runtime-adapter.test.mjs` mocks. |
| `plugins/ai-town-guardrails.js` | Pure ESM `.js` (`node:os`, `node:path`) | **Keep `.js`** (OpenCode requires `.js` or `.ts` directly inside `~/.config/opencode/plugins/`). Loaded by OpenCode's own plugin runtime and directly by `bun test`. | Windows `escapeJsonValue()` rendering stays unchanged. |
| `tests/*.test.mjs` (23 tests) | `import { after, describe, it } from 'node:test'` + `node:assert/strict` | Migrate imports to `import { afterAll, describe, it } from 'bun:test'` (keeping `node:assert/strict` or migrating assertions cleanly to `expect`) and run via `bun test`. | Verify `bun test` outside sandbox and check if `bun test tests/` works inside sandbox. |
| `mcp/mcp.json` | Direct binaries (`agent-memory-mcp`, `caveman-mcp{{EXE_EXT}}`) + remote URL (`context7`) | **No `npx` references exist** in `mcp/mcp.json` currently. Document `bunx` as preferred runner for any future npm-based MCPs while keeping `agent-memory-mcp` direct command intact. | `{{EXE_EXT}}` resolves to `.exe` under both Node and Bun on Windows. |

---

## 5. Phased Execution Roadmap (Replacing Remaining M4–M6)

| Milestone | Scope | Key Files Touched | Verification Gate |
| :--- | :--- | :--- | :--- |
| **M4: Node → Bun Migration & License Attribution** | Add minimal root `package.json` (`scripts` + `"type": "module"`), update script shebangs/docs to `bun`, migrate `tests/*.test.mjs` from `node:test` -> `bun:test`, update `THIRD_PARTY_NOTICES.md` (LifeOS MIT attribution). | `package.json`, `THIRD_PARTY_NOTICES.md`, `scripts/*.mjs` (shebangs), `tests/*.test.mjs`, `README.md`, `AGENTS.md`, `rules-and-guidelines.md` | `bun test` (`23/23` pass), `bun scripts/sync-configs.mjs --check`, `bun scripts/doctor.mjs`. |
| **M5: Core LifeOS Patterns (Guardrails, 4-Tier Memory, `doctor --decline`)** | Enhance `plugins/ai-town-guardrails.js` (`realpath` confinement + destructive shell command guard + single-writer reminder); add freshness/learnings conventions to `memory/projects/_example/notes.md` & `memory/README.md`; add `--decline` support in `doctor.mjs` + `RuntimeAdapter.probe()` status (`READY`/`MISSING`/`DEGRADED`/`DISABLED`) + `hc` optionality. | `plugins/ai-town-guardrails.js`, `memory/README.md`, `memory/projects/_example/notes.md`, `scripts/doctor.mjs`, `scripts/common.mjs`, `tests/guardrails.test.mjs`, `tests/doctor.test.mjs` | `bun test`, `bun scripts/sync-configs.mjs`, `bun scripts/sync-configs.mjs --check`, `bun scripts/doctor.mjs` (verify `DEGRADED`/`DECLINED` states). |
| **M6: Trimmed 10-Skill Core Import + Unified Harness Sync & Bootstrap** | Import the finalized **trimmed 10-skill core roster** (from the approved `BRING`/`ADAPT` candidates, finalized before M6 starts) into `ai-town/skills/` (with attribution); verify `herdr-app` real Windows config path on this machine before adjusting `sync-configs.mjs`; wire `USER_PREFS_DIR` scaffolding (`templates/user/preferences/` -> `%USERPROFILE%\.ai-town\preferences\`) non-destructively into `bootstrap.mjs` (`--init-prefs`); add cross-harness capability table in `common.mjs` / `sync-configs.mjs`. | `skills/*`, `scripts/common.mjs`, `scripts/bootstrap.mjs`, `scripts/sync-configs.mjs`, `tests/*` | `bun test tests`, `bun scripts/bootstrap.mjs --yes` (temp-dir + dry checks), `bun scripts/sync-configs.mjs --check`, `bun scripts/doctor.mjs`. |
| **M7: User Data Migration & Cleanup of Sibling `LifeOS` Folders** | Migrate Shivam's personal markdown files (`TELOS`, `IDENTITY`, `OPERATIONAL_PREFERENCES`, `AI_WRITING_PATTERNS`, `PROJECTS`) into `%USERPROFILE%\.ai-town\preferences\`, verify `temp/context/personal-context.md` + OpenCode + `agy` end-to-end, then retire/remove `C:\Users\shivam\VsCode\LifeOS` and `LifeOS-data`. | `%USERPROFILE%\.ai-town\preferences\*` (outside repo), `bun scripts/sync-configs.mjs` | `bun scripts/sync-configs.mjs --check`, `bun scripts/doctor.mjs`, verify `personal-context.md` renders cleanly with zero external LifeOS dependencies. |
