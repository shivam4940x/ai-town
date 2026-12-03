# Graph Report - ai-town  (2026-12-03)

## Corpus Check
- 168 files · ~245,485 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 18 file(s) not represented in the graph (top: (none) 11, .woff2 2, .example 1)

## Summary
- 1957 nodes · 3548 edges · 120 communities (115 shown, 5 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 41 edges (avg confidence: 0.82)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `2c7c6157`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- common.ts
- doctor.ts
- lib/project-context.ts
- guardrails.test.ts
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
- pytest
- memory-graph.ts
- deploy
- pr_triage_post.cjs
- test_pr_triage_review.py
- guardrails-core.ts
- harness-probes.yml
- test_packaging.py
- bootstrap.ts
- test_claude.py
- shutil
- test_harnesses.py
- test_opencode_adapter.py
- sync-configs.ts
- re
- test_claude_traces.py
- analysis
- town-loop.ts
- pathlib
- scope-advisory
- unsigned-cla-report.yml
- town-tools.test.ts
- getRootDir
- test_cursor_child_reads.py
- yaml
- test_copilot_adapter.py
- guard.ts
- updates
- manifest.ts
- review_pr.py
- Base.astro
- check_claude_bundle_parity
- [...slug].md.ts
- scenarios
- scenarios
- Any
- env
- scenarios
- scenarios
- scenarios
- scenarios
- scenarios
- scenarios
- with
- site/package.json
- check-docs.mjs
- SkillIcon.astro
- code_review
- build_review_payload
- dependencies
- Symbol.astro
- pr-triage-review.yml
- force_manual
- tests.yml
- capture.mjs
- Home.astro
- call_gemini_with_fallback
- review
- with
- tag
- with
- plugin.json
- test_frontmatter.py
- scripts/learning.ts
- @astrojs/starlight
- post
- scripts
- plan_pr_review
- steps
- env
- site-validation
- ThemeSelect.astro
- Nav.astro
- harness-hooks.ts
- steps
- release.yml
- unit
- interface
- interface
- interface
- interface
- interface
- interface
- interface
- interface
- MockProvider
- contact_links
- build_diff_context
- build_pass1_prompt
- _urlopen_json_with_retry
- load_repo_config
- build
- permissions
- ci
- test_style_and_boundaries.py
- draft
- env
- on
- site/tsconfig.json
- test_markdown_tables.py
- opencode-ci/package.json
- applyLearningProposal
- ai-town-kilo-guardrails.ts
- extractToolPaths
- resolveCommand

## God Nodes (most connected - your core abstractions)
1. `getRootDir()` - 32 edges
2. `syncConfigs()` - 26 edges
3. `plan_pr_review()` - 24 edges
4. `normalizePathForCompare()` - 22 edges
5. `applyLearningProposal()` - 21 edges
6. `loadLocalConfig()` - 20 edges
7. `run()` - 18 edges
8. `frontmatter()` - 18 edges
9. `compilerOptions` - 18 edges
10. `verify()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `checkRolesConfig()` --calls--> `findMasterAgent()`  [EXTRACTED]
  scripts/doctor.ts → scripts/common.ts
- `checkEventLogHealth()` --calls--> `checkEventLog()`  [EXTRACTED]
  scripts/doctor.ts → scripts/event-log.ts
- `checkTownLoopState()` --calls--> `summarizeState()`  [EXTRACTED]
  scripts/doctor.ts → scripts/town-loop.ts
- `test_accepts_correlated_nonempty_read_results()` --calls--> `verify()`  [INFERRED]
  plugins/egm/tests/unit/test_opencode_trace_verifier.py → plugins/egm/tests/integration/opencode_trace_verifier.py
- `test_accepts_last_text_part_from_multi_part_final_message()` --calls--> `verify()`  [INFERRED]
  plugins/egm/tests/unit/test_opencode_trace_verifier.py → plugins/egm/tests/integration/opencode_trace_verifier.py

## Import Cycles
- None detected.

## Communities (120 total, 5 thin omitted)

### Community 0 - "common.ts"
Cohesion: 0.16
Nodes (6): DEFAULT_INTEGRATIONS, REPO_ROOT, tempDirs, tempDirs, tempDirs, REPO_ROOT

### Community 1 - "doctor.ts"
Cohesion: 0.05
Nodes (36): args, availableAgents, Check, checkEventLogHealth(), checkRolesConfig(), checks, CheckState, checkTownLoopState() (+28 more)

### Community 2 - "lib/project-context.ts"
Cohesion: 0.12
Nodes (24): parseScope(), validateLearningProposal(), FreshnessResult, assertContained(), computeSha256(), DEFAULT_PROJECT_CONTEXT_MAX_CHARS, DEFAULT_PROJECT_STALE_AFTER_DAYS, finalizeBounded() (+16 more)

### Community 3 - "guardrails.test.ts"
Cohesion: 0.12
Nodes (19): applyCompactionContext, applyToolExecuteAfter, checkToolExecuteBefore, containsSecrets, core, CORE_RELATIVE, detectGitCheckoutKind, extractToolPaths (+11 more)

### Community 4 - "scan-conflicts.ts"
Cohesion: 0.12
Nodes (26): ensureSkillsJunction(), getHomeDir(), normalizePathForCompare(), readJsonSafe(), checkDotEnv(), checkMemoryDb(), checkMemoryFreshness(), checkSkillsJunction() (+18 more)

### Community 5 - "createRuntimeAdapter"
Cohesion: 0.28
Nodes (9): createRuntimeAdapter(), probe(), requireSession(), resolveActiveRuntime(), spawnShell(), extractPipeErrorMessage(), formatManualCommand(), parseJsonSafe() (+1 more)

### Community 6 - "report.ts"
Cohesion: 0.16
Nodes (18): redact(), DEFAULT_SECRET_PATTERNS, escapeRe(), normalizePath(), patchLeaks(), RedactContext, redactObject(), walk() (+10 more)

### Community 7 - "compilerOptions"
Cohesion: 0.10
Nodes (20): compilerOptions, esModuleInterop, exactOptionalPropertyTypes, forceConsistentCasingInFileNames, isolatedModules, lib, module, moduleResolution (+12 more)

### Community 8 - "opencode.json"
Cohesion: 0.08
Nodes (23): command, environment, type, command, type, compaction, auto, prune (+15 more)

### Community 9 - "scripts"
Cohesion: 0.09
Nodes (23): devDependencies, @types/bun@^1.4.5, @types/node@^26.6.11, typescript@^7.0.2, typescript, name, private, scripts (+15 more)

### Community 10 - "lib/learning.ts"
Cohesion: 0.08
Nodes (31): AgentMemoryStoreRequest, addTownLearningBullet(), APPLIED_DIR, AppliedLearning, ApplyLearningOptions, ApplyLearningResult, BACKUP_DIR, collapse() (+23 more)

### Community 11 - "event-log.ts"
Cohesion: 0.20
Nodes (10): checkEventLog(), EventLogCheck, getEventLogPath(), readEvents(), TownEvent, BriefLintResult, lintBriefContent(), lintBriefFile() (+2 more)

### Community 12 - "mcp.json"
Cohesion: 0.29
Nodes (6): MEMORY_DB_PATH, agent-memory-mcp, {{HOME}}/.caveman/bin/caveman-mcp{{EXE_EXT}}, agent-memory, caveman, context7

### Community 15 - "pytest"
Cohesion: 0.05
Nodes (27): discovered_skills(), repo_root(), EvidenceError, _identifier(), _interval(), _nonempty_file_output(), _object(), _path() (+19 more)

### Community 16 - "memory-graph.ts"
Cohesion: 0.06
Nodes (64): AgentMemoryClient, AgentMemoryClientOptions, asRecord(), JsonRpcResponse, normalizeEntry(), normalizeTags(), parseToolPayload(), addEdge() (+56 more)

### Community 17 - "deploy"
Cohesion: 0.05
Nodes (44): runs-on, steps, timeout-minutes, concurrency, cancel-in-progress, group, defaults, run (+36 more)

### Community 18 - "pr_triage_post.cjs"
Cohesion: 0.05
Nodes (26): classify(), report(), analytics, page(), script, source, script, source (+18 more)

### Community 19 - "test_pr_triage_review.py"
Cohesion: 0.05
Nodes (7): test_call_gemini_json_filters_thought_parts_and_retries_429(), test_call_gemini_with_fallback_handles_pool_errors_timeouts_and_auth_fast_fail(), test_deterministic_claude_bundle_parity_catches_drift_and_ignores_design_docs(), test_plan_pr_review_guards_missing_key_stale_sha_and_two_pass_flow(), test_plan_pr_review_promotes_working_fallback_model_for_pass_2(), test_pr_template_verification(), test_repo_inventory_and_false_positive_filter_prevent_pr_410_regressions()

### Community 20 - "guardrails-core.ts"
Cohesion: 0.14
Nodes (22): ALLOWED_ENV_EXAMPLES, ALLOWED_MEMORY_ROLES, applyCompactionContext(), checkShellCommand(), checkToolExecuteBefore(), detectGitCheckoutKind(), FILE_READ_TOOLS, FILE_WRITE_TOOLS (+14 more)

### Community 21 - "harness-probes.yml"
Cohesion: 0.06
Nodes (41): concurrency, cancel-in-progress, group, name, runs-on, steps, timeout-minutes, name (+33 more)

### Community 22 - "test_packaging.py"
Cohesion: 0.14
Nodes (24): source(), test_archive_claimed_after_preflight_is_not_overwritten(), test_bundles_readme_images(), test_claude_agent_reference_forms(), test_failed_build_removes_only_its_output(), test_failure_after_linking_removes_new_archive(), test_incomplete_source_fails_before_output(), test_reads_manifests_as_utf8() (+16 more)

### Community 23 - "bootstrap.ts"
Cohesion: 0.09
Nodes (40): createContextProvider(), readPreferenceDocs(), formatPersonalContextMarkdown(), readOptionalText(), resolvePrefsRoot(), stripTemplateComments(), truncateBounded(), applyCliOverrides() (+32 more)

### Community 24 - "test_claude.py"
Cohesion: 0.33
Nodes (3): assert_child_probe(), test_native_reviewer_isolation(), trace_directory()

### Community 25 - "shutil"
Cohesion: 0.10
Nodes (12): install(), name(), _populate(), build(), prepare(), version_for_tag(), main(), do_POST() (+4 more)

### Community 26 - "test_harnesses.py"
Cohesion: 0.12
Nodes (13): frontmatter(), read_json(), test_claude_bootstrap_adapter_routes_to_skill(), test_claude_manifest_agents_and_shared_personas_resolve(), test_claude_permissions_remain_under_user_control(), test_claude_reviewers_are_read_only_with_fresh_context(), test_claude_synthesizer_adapter_is_tool_restricted(), test_compatibility_metadata_matches_root() (+5 more)

### Community 27 - "test_opencode_adapter.py"
Cohesion: 0.13
Nodes (14): test_command_interpolation_paths_are_rejected(), test_dangling_destination_is_untouched(), test_env_matching_destination_is_rejected(), test_existing_destination_is_untouched(), test_failed_cleanup_reports_leftover_destination(), test_failed_copy_removes_only_new_destination(), test_failed_skill_link_removes_destination(), test_install_preserves_resources_and_native_contract() (+6 more)

### Community 28 - "sync-configs.ts"
Cohesion: 0.14
Nodes (27): stripJsonComments(), buildClaudeHooks(), addKiloExtraPaths(), addOpenCodeExtraPaths(), applyKiloRole(), applyOpenCodeRole(), buildHerdrTemplateTargets(), buildMarkerBlock() (+19 more)

### Community 29 - "re"
Cohesion: 0.12
Nodes (10): installed(), test_host_rule_and_guide_keep_failure_and_artifact_contracts(), test_installed_cursor_native_loader(), test_manifest_selects_native_adapters(), test_relocated_package_keeps_all_canonical_resources(), test_reviewers_use_canonical_personas(), test_bundled_prompt_dependencies_and_harness_guides(), extract_headers() (+2 more)

### Community 30 - "test_claude_traces.py"
Cohesion: 0.20
Nodes (16): assistant(), check_child(), handback(), read(), read_events(), sentinels(), test_child_probe_accepts_handback_and_legacy_text(), test_child_probe_handback_keeps_read_and_tool_restrictions() (+8 more)

### Community 31 - "analysis"
Cohesion: 0.08
Nodes (23): name, permissions, runs-on, steps, timeout-minutes, jobs, analysis, name (+15 more)

### Community 32 - "town-loop.ts"
Cohesion: 0.13
Nodes (32): appendEvent(), LOCK_WAIT_BUF, LockOptions, readJsonQuarantine(), sanitizeLockKey(), sleepSync(), withLock(), allocateNextTaskId() (+24 more)

### Community 33 - "pathlib"
Cohesion: 0.15
Nodes (9): assert_isolated_spawns(), child_traces(), cli(), installed_plugin(), read_trace(), run_codex(), successful_reads(), test_brainstorm_draft_review() (+1 more)

### Community 34 - "scope-advisory"
Cohesion: 0.09
Nodes (22): concurrency, cancel-in-progress, group, jobs, scope-advisory, name, on, pull_request_target (+14 more)

### Community 35 - "unsigned-cla-report.yml"
Cohesion: 0.09
Nodes (22): concurrency, cancel-in-progress, group, jobs, report, name, on, schedule (+14 more)

### Community 36 - "town-tools.test.ts"
Cohesion: 0.18
Nodes (17): CheckpointEntry, getCheckpointLedgerPath(), listCheckpoints(), restoreCheckpoint(), runGit(), snapshotCheckpoint(), checkWorktreeMerge(), createWorktree() (+9 more)

### Community 37 - "getRootDir"
Cohesion: 0.21
Nodes (10): getRootDir(), formatProjectContextMarkdown(), writeJson(), main(), readOption(), readPositiveIntOption(), freshFrontmatter(), REPO_ROOT (+2 more)

### Community 38 - "test_cursor_child_reads.py"
Cohesion: 0.33
Nodes (13): call(), probe(), result(), test_conflicting_error_after_success_fails(), test_correlated_success_is_required(), test_empty_success_cannot_satisfy_request(), test_error_or_wrong_path_cannot_satisfy_request(), test_live_wal_is_rejected() (+5 more)

### Community 39 - "yaml"
Cohesion: 0.21
Nodes (9): test_ci_requires_successful_results(), test_ci_waits_for_all_validation_jobs(), test_every_workflow_job_has_timeout(), test_release_drafts_only_when_a_tag_is_selected(), test_release_installs_shared_test_group_before_tag_checkout(), test_release_publishes_provenance_bundle(), workflow(), test_scope_advisory() (+1 more)

### Community 40 - "test_copilot_adapter.py"
Cohesion: 0.13
Nodes (6): copilot_package(), test_copilot_native_offline_discovery(), test_copilot_prior_reports_require_explicit_stage_input(), test_copilot_profiles_use_canonical_read_only_reviewers(), test_copilot_relocated_resources(), test_vscode_copilot_workspace_settings()

### Community 41 - "guard.ts"
Cohesion: 0.18
Nodes (16): evaluatePostToolHook(), evaluatePreToolHook(), evaluateStopHook(), HOOK_TOOL_NAMES, HookDecision, mapHookToolName(), PostToolDecision, readHookInput() (+8 more)

### Community 42 - "updates"
Cohesion: 0.11
Nodes (17): patterns, default-days, actions, site, dependency-name, versions, interval, patterns (+9 more)

### Community 43 - "manifest.ts"
Cohesion: 0.14
Nodes (17): atomicWriteJson(), checkManagedManifest(), runDeclineCommand(), buildManifest(), checkManifest(), getManagedFiles(), hashFile(), loadManifest() (+9 more)

### Community 44 - "review_pr.py"
Cohesion: 0.15
Nodes (6): format_inline_comment_body(), main(), _neutralize_bare_mentions(), parse_fallback_models(), sanitize_comment_body(), _write_github_output()

### Community 45 - "Base.astro"
Cohesion: 0.14
Nodes (5): Props, path, canonical, ogImage, Props

### Community 46 - "check_claude_bundle_parity"
Cohesion: 0.13
Nodes (8): check_claude_bundle_parity(), effective_blob_sha(), collect_repo_inventory(), _git_blob_sha(), is_claude_bundled_source_path(), load_claude_bundle_globs(), _matches_bundle_glob(), parse_valid_right_lines()

### Community 47 - "[...slug].md.ts"
Cohesion: 0.18
Nodes (9): astro@^7.4.13, collections, remarkRepositoryLinks(), repositoryLink(), root, transformRepositoryMarkdown(), visit(), GET() (+1 more)

### Community 48 - "scenarios"
Cohesion: 0.12
Nodes (15): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+7 more)

### Community 49 - "scenarios"
Cohesion: 0.12
Nodes (15): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+7 more)

### Community 50 - "Any"
Cohesion: 0.20
Nodes (8): build_clean_handoff_plan(), classify_review_depth(), evaluate_sweep_gate(), GateDecision, _is_bot_actor(), _is_trusted_human_reviewer(), needs_maintainer_assignment(), validate_pr_template()

### Community 51 - "env"
Cohesion: 0.13
Nodes (15): ALLOWED_TEAM, DEFAULT_BRANCH, FALLBACK_MODELS, FALLBACK_TOKEN, FORCE_MANUAL, GEMINI_API_KEY, GH_TOKEN, HEAD_SHA (+7 more)

### Community 52 - "scenarios"
Cohesion: 0.13
Nodes (14): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+6 more)

### Community 53 - "scenarios"
Cohesion: 0.13
Nodes (14): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+6 more)

### Community 54 - "scenarios"
Cohesion: 0.13
Nodes (14): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+6 more)

### Community 55 - "scenarios"
Cohesion: 0.13
Nodes (14): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+6 more)

### Community 56 - "scenarios"
Cohesion: 0.13
Nodes (14): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+6 more)

### Community 57 - "scenarios"
Cohesion: 0.13
Nodes (14): message, pattern, type, description, scenarios, description, eval_type, scenario_id (+6 more)

### Community 58 - "with"
Cohesion: 0.21
Nodes (14): steps, steps, steps, name, run, shell, uses, with (+6 more)

### Community 59 - "site/package.json"
Cohesion: 0.16
Nodes (13): description, devDependencies, @astrojs/check@^0.9.12, puppeteer-core@25.18.1, typescript@^6.0.3, engines, node, typescript (+5 more)

### Community 60 - "check-docs.mjs"
Cohesion: 0.15
Nodes (12): @astrojs/markdown-remark@^7.3.10, remark-gfm@^4.0.1, exported, fixtureTree, imageTree, markdownProcessor, pages, redirects (+4 more)

### Community 61 - "SkillIcon.astro"
Cohesion: 0.15
Nodes (11): skill, icons, Props, ../../../skills/egm-bootstrap/assets/icon.svg?url, ../../../skills/egm-brainstorm/assets/icon.svg?url, ../../../skills/egm-draft/assets/icon.svg?url, ../../../skills/egm-drift-report/assets/icon.svg?url, ../../../skills/egm-lite/assets/icon.svg?url (+3 more)

### Community 62 - "code_review"
Cohesion: 0.17
Nodes (11): code_review, comment_severity_threshold, disable, max_review_comments, pull_request_opened, have_fun, ignore_patterns, code_review (+3 more)

### Community 63 - "build_review_payload"
Cohesion: 0.18
Nodes (6): build_review_payload(), _coerce_positive_line(), _extract_concrete_repo_paths(), filter_false_positive_findings(), _format_fallback_bullet(), normalize_findings()

### Community 64 - "dependencies"
Cohesion: 0.17
Nodes (12): dependencies, @astrojs/starlight@^0.43.1, @material/web@2.5.0, remark-parse@^11.0.0, remark-stringify@^11.0.0, starlight-llms-txt@^0.12.0, unified@^11.0.5, @material/web (+4 more)

### Community 65 - "Symbol.astro"
Cohesion: 0.18
Nodes (7): native, trigger, classes, Props, paths, Props, symbols

### Community 66 - "pr-triage-review.yml"
Cohesion: 0.18
Nodes (10): concurrency, cancel-in-progress, group, jobs, name, on, pull_request_target, permissions (+2 more)

### Community 67 - "force_manual"
Cohesion: 0.18
Nodes (11): default, description, required, type, force_manual, pr_number, workflow_dispatch, description (+3 more)

### Community 68 - "tests.yml"
Cohesion: 0.18
Nodes (10): concurrency, cancel-in-progress, group, jobs, lint, runs-on, timeout-minutes, name (+2 more)

### Community 69 - "capture.mjs"
Cohesion: 0.18
Nodes (6): dist, server, site, types, results, puppeteer-core

### Community 70 - "Home.astro"
Cohesion: 0.18
Nodes (7): classes, Props, applications, findings, startingPoints, timers, Props

### Community 71 - "call_gemini_with_fallback"
Cohesion: 0.20
Nodes (5): build_model_chain(), call_gemini_with_fallback(), _is_fallback_eligible_gemini_error(), _model_timeout_seconds(), invoke_model()

### Community 72 - "review"
Cohesion: 0.20
Nodes (10): review, action, has_action, contents, if, name, outputs, permissions (+2 more)

### Community 73 - "with"
Cohesion: 0.20
Nodes (10): with, github-token, if-no-files-found, name, path, persist-credentials, python-version, ref (+2 more)

### Community 74 - "tag"
Cohesion: 0.20
Nodes (10): tag, on, push, workflow_dispatch, branches, paths, description, required (+2 more)

### Community 75 - "with"
Cohesion: 0.20
Nodes (10): with, create-storage-record, fetch-depth, if-no-files-found, name, path, persist-credentials, python-version (+2 more)

### Community 76 - "plugin.json"
Cohesion: 0.20
Nodes (9): author, name, description, homepage, license, name, repository, $schema (+1 more)

### Community 77 - "test_frontmatter.py"
Cohesion: 0.16
Nodes (4): extract_frontmatter(), test_all_agents_have_valid_frontmatter(), test_all_skills_have_valid_frontmatter(), test_all_skills_have_co_located_test_scenarios()

### Community 78 - "scripts/learning.ts"
Cohesion: 0.21
Nodes (19): main(), parseSince(), printProposal(), readOption(), readPositiveIntOption(), resolveRole(), resolveRoot(), run() (+11 more)

### Community 79 - "@astrojs/starlight"
Cohesion: 0.28
Nodes (4): Props, footer, sidebar, @astrojs/starlight

### Community 80 - "post"
Cohesion: 0.22
Nodes (9): post, issues, pull-requests, if, name, needs, permissions, runs-on (+1 more)

### Community 81 - "scripts"
Cohesion: 0.22
Nodes (9): scripts, build, capture, check, check:docs, dev, preview, test (+1 more)

### Community 82 - "plan_pr_review"
Cohesion: 0.32
Nodes (5): _github_paginate(), _github_request_json(), plan_pr_review(), resolve_pr_number(), should_post_findings()

### Community 83 - "steps"
Cohesion: 0.32
Nodes (8): steps, steps, id, if, name, run, shell, uses

### Community 84 - "env"
Cohesion: 0.25
Nodes (8): BUNDLE_PATH, GH_REPO, GH_TOKEN, PREVIOUS_COMMIT, RELEASE_TAG, SOURCE_COMMIT, WORKFLOW_REF, env

### Community 85 - "site-validation"
Cohesion: 0.25
Nodes (8): run, ASTRO_TELEMETRY_DISABLED, site-validation, working-directory, defaults, env, runs-on, timeout-minutes

### Community 86 - "ThemeSelect.astro"
Cohesion: 0.32
Nodes (6): applyTheme(), media, options, parse(), Theme, ThemePicker

### Community 87 - "Nav.astro"
Cohesion: 0.29
Nodes (4): links, guideActive, Props, githubStars

### Community 88 - "harness-hooks.ts"
Cohesion: 0.32
Nodes (7): ClaudeHookCommand, ClaudeHookMatcher, ClaudeHooksPayload, ClaudeSettings, clone(), isAiTownGuardHook(), mergeClaudeSettings()

### Community 89 - "steps"
Cohesion: 0.33
Nodes (7): steps, steps, id, if, name, run, uses

### Community 90 - "release.yml"
Cohesion: 0.29
Nodes (6): concurrency, cancel-in-progress, group, jobs, name, permissions

### Community 91 - "unit"
Cohesion: 0.29
Nodes (7): unit, os, fail-fast, matrix, runs-on, strategy, timeout-minutes

### Community 92 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 93 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 94 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 95 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 96 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 97 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 98 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 99 - "interface"
Cohesion: 0.29
Nodes (6): interface, brand_color, display_name, icon_large, icon_small, short_description

### Community 101 - "contact_links"
Cohesion: 0.33
Nodes (5): blank_issues_enabled, contact_links, about, name, url

### Community 102 - "build_diff_context"
Cohesion: 0.33
Nodes (3): build_diff_context(), _diff_sort_key(), is_ignored_path()

### Community 103 - "build_pass1_prompt"
Cohesion: 0.33
Nodes (3): build_pass1_prompt(), build_pass2_disproof_prompt(), _wrap_untrusted_block()

### Community 104 - "_urlopen_json_with_retry"
Cohesion: 0.33
Nodes (3): call_gemini_json(), _retry_delay_seconds(), _urlopen_json_with_retry()

### Community 105 - "load_repo_config"
Cohesion: 0.40
Nodes (3): load_repo_config(), _parse_config_stdlib(), RepoReviewConfig

### Community 106 - "build"
Cohesion: 0.33
Nodes (6): outputs, runs-on, timeout-minutes, build, commit, tag

### Community 107 - "permissions"
Cohesion: 0.33
Nodes (6): permissions, permissions, actions, attestations, contents, id-token

### Community 108 - "ci"
Cohesion: 0.33
Nodes (6): if, name, needs, runs-on, timeout-minutes, ci

### Community 110 - "draft"
Cohesion: 0.40
Nodes (5): if, needs, runs-on, timeout-minutes, draft

### Community 111 - "env"
Cohesion: 0.40
Nodes (5): ACTIONLINT_SHA256, ACTIONLINT_VERSION, NEEDS_JSON, PUBLIC_GA_MEASUREMENT_ID, env

### Community 112 - "on"
Cohesion: 0.40
Nodes (5): on, pull_request, push, types, branches

### Community 113 - "site/tsconfig.json"
Cohesion: 0.40
Nodes (4): exclude, extends, include, astro/tsconfigs/strict

### Community 115 - "opencode-ci/package.json"
Cohesion: 0.67
Nodes (3): dependencies, opencode-linux-x64@1.18.29, opencode-linux-x64

### Community 116 - "applyLearningProposal"
Cohesion: 0.18
Nodes (13): appendLedger(), applyLearningProposal(), assertLearningRole(), backupFile(), bumpUpdated(), learningBullet(), LearningError, ledgerPath() (+5 more)

### Community 117 - "ai-town-kilo-guardrails.ts"
Cohesion: 0.23
Nodes (11): AiTownGuardrailsPlugin(), applyToolExecuteAfter, checkToolExecuteBefore, core, CORE_RELATIVE, detectGitCheckoutKind, isSecretTargetPath, redactSecrets (+3 more)

### Community 118 - "extractToolPaths"
Cohesion: 0.40
Nodes (6): applyToolExecuteAfter(), extractPatchPaths(), extractToolPaths(), looksLikePath(), walk(), recordTaskBriefsFromText()

### Community 119 - "resolveCommand"
Cohesion: 0.40
Nodes (5): resolveCommand(), checkCoreClis(), checkHarnesses(), checkOptionalClis(), checkRtkIntegration()

## Knowledge Gaps
- **12 isolated node(s):** `astro/tsconfigs/strict`, `MEMORY_DB_PATH`, `agent-memory-mcp`, `{{HOME}}/.caveman/bin/caveman-mcp{{EXE_EXT}}`, `../../../skills/egm-bootstrap/assets/icon.svg?url` (+7 more)
  These have ≤1 connection - possible missing edges. (Counts symbols only; 923 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `jobs` connect `release.yml` to `build`, `draft`?**
  _High betweenness centrality (0.026) - this node is a cross-community bridge._
- **What connects `astro/tsconfigs/strict`, `MEMORY_DB_PATH`, `agent-memory-mcp` to the rest of the system?**
  _12 weakly-connected nodes found - possible missing edges._
- **Should `doctor.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.054878048780487805 - nodes in this community are weakly interconnected._
- **Why does `jobs` connect `pr-triage-review.yml` to `post`, `review`?**
  _High betweenness centrality (0.021) - this node is a cross-community bridge._
- **Should `lib/project-context.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11692307692307692 - nodes in this community are weakly interconnected._
- **Why does `@astrojs/starlight` connect `@astrojs/starlight` to `dependencies`, `Symbol.astro`, `Base.astro`, `[...slug].md.ts`, `site/package.json`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `guardrails.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.12333333333333334 - nodes in this community are weakly interconnected._