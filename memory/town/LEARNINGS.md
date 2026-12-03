---
updated: 2026-12-03
stale_after_days: 30
---

# Town Memory - Learnings

> Durable lessons and improvements shared across all agents. Project memory holds project facts only.

## project:gm

- **2026-12-02 - `@/*` alias points to the repo root** Root cause: `tsconfig.json` maps `@/*` to the repository root, not `src/`. Prevention: import `src/` code as `@/src/...`. _(source: project memory migration, confidence: high)_
- **2026-12-02 - lint is pre-existing broken** Root cause: `eslint-plugin-react@7.37.5` is incompatible with `eslint@10.9.1` while linting `eslint.config.mjs`. Prevention: rely on `pnpm exec tsc --noEmit` and `pnpm build` until the plugin/toolchain is fixed; do not "fix" unrelated config blindly. _(source: project memory migration, confidence: high)_
- **2026-12-02 - Tailwind v4 native utilities** Root cause: v3 habits lead to arbitrary-value classes where a native scale exists. Prevention: follow Tailwind v4 conventions (`w-25` over `w-[100px]`, `rounded-full`, `bg-black/6`, etc.); use arbitrary values only when no native equivalent exists. _(source: project memory migration, confidence: high)_
- **2026-12-02 - Next.js 16 breaking changes** Root cause: Next.js 16.3.4 has breaking changes relative to older training data; `src/app/layout.tsx` uses ambient `LayoutProps<"/">`. Prevention: verify against `node_modules/next/dist/docs/` before using a Next.js API; do not assume older-version behavior. _(source: project memory migration, confidence: high)_

## project:soul

- **2026-12-02 - build order matters** Root cause: shared packages (config, database, utils, email) must be built before apps. Prevention: always run `pnpm bootstrap` first; never skip straight to `pnpm dev`. _(source: project memory migration, confidence: high)_
- **2026-12-02 - money is stored in paise** Root cause: all prices are integer minor units, so raw multiplication or division produces x100 display bugs. Prevention: use `@soul/utils` money helpers; never divide or multiply raw DB values in components. _(source: project memory migration, confidence: high)_

## project:ai-town

- **2026-12-02 - borrow patterns, not products** Root cause: adopting another system's runtime, hooks, or daemon payloads adds maintenance and weakens harness neutrality. Prevention: adapt patterns only; keep ai-town harness-neutral and Windows-first. _(source: project memory migration, confidence: high)_
- **2026-12-02 - redact before sharing diagnostics** Root cause: reports and logs can leak tokens, emails, or local paths. Prevention: run deterministic pattern-based redaction before sharing; review the result. _(source: project memory migration, confidence: high)_
- **2026-12-02 - managed manifest scope matters** Root cause: adding a managed directory or file without updating manifest scope leaves drift checks blind. Prevention: update `MANAGED_DIRS` and refresh the manifest after adding managed files. _(source: project memory migration, confidence: high)_
- **2026-12-02 - guardrail shell-string false positives** Root cause: the guardrail blocks shell strings containing sensitive path names such as `.ssh`. Prevention: use the file write tool or avoid literal sensitive strings in commands. _(source: project memory migration, confidence: high)_
- **2026-12-02 - RTK and git command rewriting** Root cause: RTK can rewrite `git diff` to `caveman shrink` and trigger a PowerShell parser error. Prevention: use `rtk bypass git ...` when raw git output is required. _(source: project memory migration, confidence: high)_
- **2026-12-03 - Token economy & gated multi-agent fanout** Root cause: spawning multiple primary-model `invoke_subagent` calls unprompted multiplies token spend when deterministic CLIs or lighter external `hc` harnesses suffice. Prevention: default to `skills/token-economy/SKILL.md` (deterministic tools, `graphify`, `rtk`, `caveman`, external `hc` harnesses like `pi`/`kilo`/`opencode`); only run `skills/multi-agent-fanout/SKILL.md` (>=2 parallel agents) when explicitly requested or user-approved. _(source: user correction, confidence: high)_
- **2026-12-03 - Windows Herdr (`hc`) templates fail without `sh` on PATH** Root cause: `hc.exe` invokes `sh` internally for every template `command:` line (even `.cmd` paths), failing with `cannot start "sh"` on Windows when `sh` is not on PATH, whereas direct `hc run --bg ... <bin> <args...>` spawns natively without `sh`. Prevention: dispatch workers with direct argv (`hc run --bg --name <n> --cwd <dir> pi --tools ...` / `opencode --auto` / `kilo --auto`) or `bun scripts/dispatch.ts`, then `hc wait` + `hc send` the template instructions + brief. _(source: live hc smoke tests, confidence: high)_
- **2026-12-03 - Kilo permission object evaluates `"*"` first-match** Root cause: putting `"*": "deny"` as the first key in `configs/kilo/kilo.jsonc` `permission.edit`/`external_directory`/`bash` blocks all subsequent `allow` entries (`temp/reports/**`, `hc send *`). Prevention: keep specific `allow` patterns before `"*": "deny"` in both `kilo.jsonc` and `sync-configs.ts` (`applyKiloRole`/`addKiloExtraPaths`). _(source: live kilo worker report, confidence: high)_
- **2026-12-03 - Keep all ephemeral plans inside `temp/plans/`** Root cause: agents created a top-level `plans/` folder at repo root instead of putting plans inside gitignored `temp/`. Prevention: store all plans in `temp/plans/`, briefs in `temp/tasks/`, reports in `temp/reports/`, and responses in `temp/responses/` (`AGENTS.md` Guardrail #4, `REQUIRED_DIRS` includes `temp/plans`). _(source: user correction, confidence: high)_
