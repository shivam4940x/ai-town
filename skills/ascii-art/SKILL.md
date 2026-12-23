---
name: ascii-art
description: Render terminal UI, CLI banners, status cards, hairline tables, bars, and sparklines via bun run ascii or scripts/lib/ascii-ui.ts. Use for pure-ASCII visuals without Mermaid.
related_skills: token-economy
---

# Pure-ASCII Visuals (`ascii-art`)

Render aligned, stylish terminal and Unicode visuals with `scripts/cli/ascii.ts` instead of hand-drawing boxes.

## Rules

1. Run `bun scripts/cli/ascii.ts` for all multi-line banners, cards, tables, and charts. Do not hand-draw box borders.
2. Match output mode to destination:
   - Live terminal stdout: use `--theme sunset` by default (`--theme sunset|cyber|matrix|mono`) for 24-bit ANSI gradients.
   - Markdown files (`README.md`, `temp/plans/`, `temp/reports/`) and chat replies: pass `--plain` or `--theme mono` so ANSI codes never leak.
   Chat still gets structure — block letters, rails, sparklines, bars — just no color.
3. Keep max width at `80-88` columns for live terminal panes; Markdown architecture diagrams may opt into `--width 101`.
4. Avoid font-ligature glyphs because Herdr disables ligatures.
5. Follow the visual ladder:
   - Short answer or handoff: caveman ultra text.
   - Terminal dashboard, banner, status card, or mini-chart: `ascii-art`.
   - Interactive HTML review or large code diff: outside this skill; use a dedicated artifact tool if available.

6. When writing or updating an ai-town CLI script, import primitives from scripts/lib/ascii-ui.ts instead of formatting ANSI or boxes manually.

## Anti-slop defaults

- Tables: `clean` hairline style (dim headers, one `─` rule, no vertical pipes, no outer box). Cards: `rail` left accent rail.
- Never wrap every section in a 4-sided cage; use `rounded|heavy|double|minimal` only when explicitly requested.
- Reserve `gradient()` for `banner` and `colorize`; never apply it to headers, section titles, or progress bars.
- Healthy states are quiet: `✓ ok` in muted sage, zero counts dim; only `▲ warn` and `✕ err` pop.
- Bars use `━` fill over `─` track in one accent color; no thick `███` blocks.
- No decorative `◆` on headings.

## Agy-inspired look (pretty mode)

Agy's ascii flow (the optional NousResearch ascii-art skill: pyfiglet,
toilet/boxes, image-to-ascii) leans on big block banners, rainbow gradients,
framed panels, and loud status pills. Mirror that in a terminal, not in chat:

- Hero moments: `banner --style block` (gradient block letters) + subtitle.
- Panels: `card` with `rail` border and a tinted rail (`railTone`); keep one
  card per view, use a boxed table for data.
- Data: `boxedTable`/`boxed` for a title-band diagram table (clean, no internal
  pipes); clean hairline `table` for compact dashboards. Use `rounded`/`heavy`
  only when the user asks for a fully framed grid. Colored status pills,
  sparkline, and bar.
- Sections: one blank line between blocks; one dim rule, not stacked rules.
- Themes: `sunset` (warm), `cyber` (cool), `matrix` (mint), `mono` (plain).

`bun run ascii showcase` is the reference composition; add `--plain` for
Markdown/chat so ANSI never leaks.

## Robustness

- Color is automatic on TTY; `--plain`/`--no-color`/`NO_COLOR` force off,
  `--color`/`FORCE_COLOR` force on. Never hardcode ANSI in chat replies.
- Width: cards/tables cap at the terminal or `--width`; long cells wrap or
  truncate with `…`; diagrams stay at exactly 101 cols.
- Empty inputs: `sparkline([])` is `''`, `bar` clamps 0-100%, banner pads
  unknown glyphs to spaces.
- Borders/rails share one visible width; tests assert per-line `visibleWidth`
  equality for colored and plain output.

## Composition

- One primary card plus one data table; lead with the boxed user table when
  the user asked for a table, and use a slim banner for compact dashboards.
  Use `showcase` (block hero) when the user asks for a pretty/hero view.
- Group label/value/status tightly; separate sections with one blank line, not extra rules.

## Diagram mode (architecture / schema visuals)

Use for layered architecture, ER/schema, and request-flow diagrams in Markdown. Opt in only; default visuals stay `rail`/`clean`.

- Draw all boxes with `ascii` border (`+---+`, `|`, `-`). Use Unicode only for connectors: `│ ▼ ▲ ├ └ ─ ┼ ┘ •`.
- Build one layer with `layerBox` (centered title band + padded body). Stack layers with `diagramCanvas`; join layers with `flowConnector` (`│`+`▼` down, `│`+`▲` up).
- Compose side-by-side tables with `splitBoxes` (gutter `3`, top aligned, independent heights). Use `erTableBox` for field lists and `inlineTable` for pipe tables inside a box body.
- Use `treeBranch` for `├── 1:N ──>` fan-out and `fkJoin` for `───┼───┘` cross-box FKs.
- Set exact outer width with `--width 101` for Markdown. Keep `80-88` for live terminal panes. Never let a line exceed the width.
- Always pass `--plain` for Markdown/chat. Do not hand-draw borders.

## Commands

```bash
bun run ascii demo
bun run ascii showcase
bun run ascii showcase --plain
bun run ascii demo diagram --plain
bun run ascii banner "AI TOWN" --subtitle "Status" --theme cyber
bun run ascii card --title "Wave 1" --line "Tests: 100%" --badge "OK:ok" --theme sunset
bun run ascii table --json '{"headers":["Pane","Role"],"rows":[["p1","scout"]]}' --plain
bun run ascii boxed --title "USERS" --json '{"headers":["Name","Status"],"rows":[["Ava","✓ active"]]}' --plain
bun run ascii diagram layer --title "BACKEND" --subtitle "ALL/backend" --line "..." --width 101 --plain
bun run ascii diagram split --json '{"columns":[{"body":["..."]},{"body":["..."]}]}' --plain
bun run ascii diagram flow --json '{"lanes":[{"down":["PUT /steps/2"]},{"up":["GET /steps"]}]}' --plain
bun run ascii diagram er --json '{"header":["TABLE: clients"],"fields":[{"name":"client_id","type":"UUID PK"}]}' --plain
bun run ascii bar --value 75 --max 100 --label "Build"
bun run ascii spark 10,24,38,32,65,90 --theme matrix
cat art.txt | bun run ascii colorize --theme cyber --direction diag
```