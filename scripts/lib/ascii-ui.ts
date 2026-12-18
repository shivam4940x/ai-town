// Zero-dependency Bun terminal UI & pure-ASCII styling engine for ai-town.
// Framework-free, ANSI-safe, and testable.

export type ThemeName = 'sunset' | 'cyber' | 'matrix' | 'mono';
export type ColorMode = 'auto' | 'always' | 'never';
export type BorderStyle = 'rail' | 'clean' | 'rounded' | 'heavy' | 'double' | 'minimal';
export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'muted';
export type GradientDirection = 'h' | 'v' | 'diag';

type Rgb = readonly [number, number, number];

export interface ThemePalette {
  gradient: readonly Rgb[];
  border: Rgb;
  muted: Rgb;
  text: Rgb;
  accent: Rgb;
}

export const THEMES: Record<ThemeName, ThemePalette> = {
  sunset: {
    gradient: [
      [245, 158, 11],  // warm amber
      [249, 115, 22],  // terracotta orange
      [225, 29, 72],   // muted rose
    ],
    border: [68, 71, 78],     // subtle charcoal hairline
    muted: [130, 136, 148],   // calm secondary slate
    text: [232, 234, 238],    // crisp off-white
    accent: [245, 158, 11],   // single warm amber accent
  },
  cyber: {
    gradient: [
      [56, 189, 248],
      [99, 102, 241],
      [168, 85, 247],
    ],
    border: [68, 74, 86],
    muted: [130, 140, 156],
    text: [232, 236, 244],
    accent: [56, 189, 248],
  },
  matrix: {
    gradient: [
      [52, 211, 153],
      [16, 185, 129],
      [20, 184, 166],
    ],
    border: [62, 78, 72],
    muted: [125, 148, 138],
    text: [228, 240, 234],
    accent: [52, 211, 153],
  },
  mono: {
    gradient: [[255, 255, 255]],
    border: [255, 255, 255],
    muted: [255, 255, 255],
    text: [255, 255, 255],
    accent: [255, 255, 255],
  },
};

export const DEFAULT_THEME: ThemeName = 'sunset';

// Restrained semantic colors: healthy states stay calm; warnings/errors pop.
const TONE_RGB: Record<Tone, Rgb> = {
  ok: [110, 185, 142],    // muted sage (recedes)
  warn: [245, 176, 65],   // warm amber (draws eye)
  err: [240, 96, 108],    // crisp coral red (draws eye)
  info: [130, 136, 148],  // quiet slate
  muted: [96, 102, 112],  // dim charcoal-gray
};

const TONE_ICON: Record<Tone, string> = {
  ok: '✓',
  warn: '▲',
  err: '✕',
  info: '·',
  muted: '·',
};

const BOX_BORDERS: Record<
  'rounded' | 'heavy' | 'double' | 'minimal',
  { tl: string; tr: string; bl: string; br: string; h: string; v: string; l: string; r: string; t: string; b: string; x: string }
> = {
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', l: '├', r: '┤', t: '┬', b: '┴', x: '┼' },
  heavy: { tl: '┏', tr: '┓', bl: '┗', br: '┛', h: '━', v: '┃', l: '┣', r: '┫', t: '┳', b: '┻', x: '╋' },
  double: { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║', l: '╠', r: '╣', t: '╦', b: '╩', x: '╬' },
  minimal: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│', l: '├', r: '┤', t: '┬', b: '┴', x: '┼' },
};

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';

const bunStringWidth = (
  globalThis as { Bun?: { stringWidth?: (s: string) => number } }
).Bun?.stringWidth;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function visibleWidth(text: string): number {
  const clean = stripAnsi(text);
  if (typeof bunStringWidth === 'function') return bunStringWidth(clean);
  return Array.from(clean).length;
}

export function shouldUseColor(mode: ColorMode = 'auto', theme: ThemeName = DEFAULT_THEME): boolean {
  if (theme === 'mono' || mode === 'never') return false;
  if (mode === 'always') return true;
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout?.isTTY);
}

function fg(rgb: Rgb, text: string, enabled: boolean, bold = false): string {
  if (!enabled) return text;
  const prefix = `${bold ? BOLD : ''}\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
  return `${prefix}${text}${RESET}`;
}

export function dim(text: string, theme: ThemeName = DEFAULT_THEME, color: ColorMode = 'auto'): string {
  return fg(THEMES[theme].muted, text, shouldUseColor(color, theme));
}

export function emphasis(text: string, theme: ThemeName = DEFAULT_THEME, color: ColorMode = 'auto'): string {
  return fg(THEMES[theme].text, text, shouldUseColor(color, theme), true);
}

export function accent(text: string, theme: ThemeName = DEFAULT_THEME, color: ColorMode = 'auto'): string {
  return fg(THEMES[theme].accent, text, shouldUseColor(color, theme), true);
}

export function rule(width = 64, theme: ThemeName = DEFAULT_THEME, color: ColorMode = 'auto'): string {
  return fg(THEMES[theme].border, '─'.repeat(Math.max(4, width)), shouldUseColor(color, theme));
}

function interpolateStops(stops: readonly Rgb[], t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  if (stops.length <= 1) return stops[0] ?? [255, 255, 255];
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const localT = scaled - idx;
  const a = stops[idx]!;
  const b = stops[idx + 1]!;
  return [
    Math.round(a[0] + (b[0] - a[0]) * localT),
    Math.round(a[1] + (b[1] - a[1]) * localT),
    Math.round(a[2] + (b[2] - a[2]) * localT),
  ];
}

export function resolveTheme(name?: string): ThemeName {
  if (name === 'cyber' || name === 'sunset' || name === 'matrix' || name === 'mono') return name;
  return DEFAULT_THEME;
}

export function gradient(
  text: string,
  theme: ThemeName = DEFAULT_THEME,
  opts: { direction?: GradientDirection; color?: ColorMode; bold?: boolean } = {},
): string {
  const enabled = shouldUseColor(opts.color ?? 'auto', theme);
  const clean = stripAnsi(text);
  if (!enabled) return clean;

  const stops = THEMES[theme].gradient;
  const dir = opts.direction ?? 'h';
  const lines = clean.split(/\r?\n/);
  const maxCols = Math.max(1, ...lines.map((l) => Array.from(l).length));
  const maxRows = Math.max(1, lines.length);

  return lines
    .map((line, r) => {
      const chars = Array.from(line);
      return chars
        .map((ch, c) => {
          if (ch === ' ' || ch === '\t') return ch;
          const tx = maxCols > 1 ? c / (maxCols - 1) : 0;
          const ty = maxRows > 1 ? r / (maxRows - 1) : 0;
          const t = dir === 'v' ? ty : dir === 'diag' ? (tx * 0.7 + ty * 0.3) : tx;
          return fg(interpolateStops(stops, t), ch, true, Boolean(opts.bold));
        })
        .join('');
    })
    .join('\n');
}

function truncateLine(line: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (visibleWidth(line) <= maxWidth) return line;
  const clean = stripAnsi(line);
  const chars = Array.from(clean);
  let out = '';
  for (const ch of chars) {
    if (visibleWidth(out + ch) >= maxWidth) break;
    out += ch;
  }
  return maxWidth === 1 ? '…' : `${out}…`;
}

function padRight(text: string, targetWidth: number): string {
  const w = visibleWidth(text);
  return w >= targetWidth ? text : text + ' '.repeat(targetWidth - w);
}

function padLeft(text: string, targetWidth: number): string {
  const w = visibleWidth(text);
  return w >= targetWidth ? text : ' '.repeat(targetWidth - w) + text;
}

function wrapText(line: string, maxWidth: number): string[] {
  if (maxWidth <= 1) return [truncateLine(line, Math.max(1, maxWidth))];
  if (visibleWidth(line) <= maxWidth) return [line];
  // If line contains ANSI styling, truncate safely instead of splitting mid-escape.
  if (ANSI_RE.test(line)) return [truncateLine(line, maxWidth)];

  const words = line.split(/(\s+)/);
  const out: string[] = [];
  let current = '';
  for (const token of words) {
    if (!token) continue;
    if (visibleWidth(current + token) <= maxWidth) {
      current += token;
    } else {
      if (current.trimEnd()) out.push(current.trimEnd());
      if (visibleWidth(token.trimStart()) > maxWidth) {
        out.push(truncateLine(token.trimStart(), maxWidth));
        current = '';
      } else {
        current = token.trimStart();
      }
    }
  }
  if (current.trimEnd() || out.length === 0) out.push(current.trimEnd());
  return out;
}

// Crisp 5-row uppercase block font for banners.
const FONT_5: Record<string, readonly [string, string, string, string, string]> = {
  A: [' ███ ', '█   █', '█████', '█   █', '█   █'],
  B: ['████ ', '█   █', '████ ', '█   █', '████ '],
  C: [' ████', '█    ', '█    ', '█    ', ' ████'],
  D: ['████ ', '█   █', '█   █', '█   █', '████ '],
  E: ['█████', '█    ', '████ ', '█    ', '█████'],
  F: ['█████', '█    ', '████ ', '█    ', '█    '],
  G: [' ████', '█    ', '█  ██', '█   █', ' ████'],
  H: ['█   █', '█   █', '█████', '█   █', '█   █'],
  I: ['███', ' █ ', ' █ ', ' █ ', '███'],
  J: ['  ███', '   █ ', '   █ ', '█  █ ', ' ██  '],
  K: ['█   █', '█  █ ', '███  ', '█  █ ', '█   █'],
  L: ['█    ', '█    ', '█    ', '█    ', '█████'],
  M: ['█   █', '██ ██', '█ █ █', '█   █', '█   █'],
  N: ['█   █', '██  █', '█ █ █', '█  ██', '█   █'],
  O: [' ███ ', '█   █', '█   █', '█   █', ' ███ '],
  P: ['████ ', '█   █', '████ ', '█    ', '█    '],
  Q: [' ███ ', '█   █', '█   █', '█  ██', ' ████'],
  R: ['████ ', '█   █', '████ ', '█  █ ', '█   █'],
  S: [' ████', '█    ', ' ███ ', '    █', '████ '],
  T: ['█████', '  █  ', '  █  ', '  █  ', '  █  '],
  U: ['█   █', '█   █', '█   █', '█   █', ' ███ '],
  V: ['█   █', '█   █', '█   █', ' █ █ ', '  █  '],
  W: ['█   █', '█   █', '█ █ █', '██ ██', '█   █'],
  X: ['█   █', ' █ █ ', '  █  ', ' █ █ ', '█   █'],
  Y: ['█   █', ' █ █ ', '  █  ', '  █  ', '  █  '],
  Z: ['█████', '   █ ', '  █  ', ' █   ', '█████'],
  '0': [' ███ ', '█  ██', '█ █ █', '██  █', ' ███ '],
  '1': [' ██ ', '  █ ', '  █ ', '  █ ', ' ███'],
  '2': ['████ ', '    █', ' ███ ', '█    ', '█████'],
  '3': ['████ ', '    █', ' ███ ', '    █', '████ '],
  '4': ['█   █', '█   █', '█████', '    █', '    █'],
  '5': ['█████', '█    ', '████ ', '    █', '████ '],
  '6': [' ████', '█    ', '████ ', '█   █', ' ███ '],
  '7': ['█████', '   █ ', '  █  ', ' █   ', ' █   '],
  '8': [' ███ ', '█   █', ' ███ ', '█   █', ' ███ '],
  '9': [' ███ ', '█   █', ' ████', '    █', '████ '],
  '-': ['     ', '     ', '█████', '     ', '     '],
  '_': ['     ', '     ', '     ', '     ', '█████'],
  '.': ['  ', '  ', '  ', '  ', '██'],
  ':': ['  ', '██', '  ', '██', '  '],
  '/': ['    █', '   █ ', '  █  ', ' █   ', '█    '],
  '!': ['█', '█', '█', ' ', '█'],
  ' ': ['   ', '   ', '   ', '   ', '   '],
};

export function banner(
  text: string,
  opts: {
    subtitle?: string | undefined;
    theme?: ThemeName;
    style?: 'block' | 'slim';
    width?: number;
    color?: ColorMode;
  } = {},
): string {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const palette = THEMES[theme];
  const rawTitle = text.trim() || 'AI Town';

  // Slim header: editorial title + muted subtitle + crisp single hairline (no gradient noise)
  if (opts.style === 'slim') {
    const title = fg(palette.text, rawTitle, enabled, true);
    const sub = opts.subtitle ? `  ${fg(palette.muted, opts.subtitle, enabled)}` : '';
    const lineWidth = Math.min(opts.width ?? 84, Math.max(visibleWidth(title + sub), 36));
    return `${title}${sub}\n${fg(palette.border, '─'.repeat(lineWidth), enabled)}`;
  }

  // Block hero banner: reserved for launch/demo headers (uses theme gradient)
  const upper = rawTitle.toUpperCase();
  const rows = ['', '', '', '', ''];
  for (const ch of Array.from(upper)) {
    const glyph = FONT_5[ch] ?? FONT_5[' ']!;
    for (let r = 0; r < 5; r++) {
      rows[r] += (rows[r] ? ' ' : '') + glyph[r]!;
    }
  }

  const maxWidth = opts.width ?? 88;
  const trimmedRows = rows.map((r) => truncateLine(r, maxWidth));
  const art = gradient(trimmedRows.join('\n'), theme, { direction: 'diag', color, bold: true });
  if (!opts.subtitle) return art;
  const sub = fg(palette.muted, truncateLine(opts.subtitle, maxWidth), enabled);
  return `${art}\n\n${sub}`;
}

export function statusPill(label: string, tone: Tone, color: ColorMode = 'auto'): string {
  const enabled = shouldUseColor(color, DEFAULT_THEME);
  const icon = TONE_ICON[tone];
  const bold = tone === 'warn' || tone === 'err';
  if (tone === 'ok') {
    // Calm icon + quiet text so passing rows don't shout
    return `${fg(TONE_RGB.ok, icon, enabled)} ${fg(THEMES[DEFAULT_THEME].muted, label.toLowerCase(), enabled)}`;
  }
  return fg(TONE_RGB[tone], `${icon} ${label}`, enabled, bold);
}

export function card(
  title: string,
  lines: string[],
  opts: {
    border?: BorderStyle;
    theme?: ThemeName;
    width?: number;
    badge?: { text: string; tone: Tone } | undefined;
    color?: ColorMode;
  } = {},
): string {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const palette = THEMES[theme];
  const style = opts.border ?? 'rail';

  const termCols = process.stdout?.columns && process.stdout.columns > 20 ? process.stdout.columns : 92;
  const requested = opts.width ?? 84;
  const totalWidth = Math.max(24, Math.min(requested, termCols));

  // Default editorial rail: left accent bar only, zero claustrophobic cage
  if (style === 'rail' || style === 'clean') {
    const innerWidth = totalWidth - 3; // "│ " + content
    const railColor = opts.badge?.tone === 'warn'
      ? TONE_RGB.warn
      : opts.badge?.tone === 'err'
        ? TONE_RGB.err
        : palette.border;
    const rail = style === 'rail' ? `${fg(railColor, '│', enabled)} ` : '';
    const titleText = fg(palette.text, title.trim(), enabled, true);
    const badgeStr = opts.badge ? statusPill(opts.badge.text, opts.badge.tone, color) : '';
    const gap = badgeStr ? Math.max(2, innerWidth - visibleWidth(titleText) - visibleWidth(badgeStr)) : 0;
    const header = badgeStr ? `${titleText}${' '.repeat(gap)}${badgeStr}` : titleText;

    const wrapped: string[] = [];
    for (const raw of lines) {
      for (const seg of raw.split(/\r?\n/)) {
        wrapped.push(...wrapText(seg, innerWidth));
      }
    }
    if (wrapped.length === 0) wrapped.push('');

    const out = [
      `${rail}${header}`,
      ...wrapped.map((line) => `${rail}${truncateLine(line, innerWidth)}`),
    ];
    return out.join('\n');
  }

  // Explicit framed box mode ('rounded' | 'heavy' | 'double' | 'minimal')
  const box = BOX_BORDERS[style];
  const innerWidth = totalWidth - 4;
  const badgeStr = opts.badge ? statusPill(opts.badge.text, opts.badge.tone, color) : '';
  const badgeW = badgeStr ? visibleWidth(badgeStr) : 0;
  const maxTitleW = Math.max(4, innerWidth - (badgeW ? badgeW + 3 : 2));
  const styledTitle = fg(palette.text, truncateLine(title.trim(), maxTitleW), enabled, true);
  const titleW = visibleWidth(styledTitle);
  const b = (s: string) => fg(palette.border, s, enabled);

  let topInner = '';
  if (badgeStr) {
    const fill = Math.max(1, totalWidth - 6 - titleW - badgeW);
    topInner = `${b(box.h)}${styledTitle} ${b(box.h.repeat(fill))}${badgeStr} ${b(box.h)}`;
  } else {
    const fill = Math.max(1, totalWidth - 4 - titleW);
    topInner = `${b(box.h)} ${styledTitle}${b(box.h.repeat(fill))}`;
  }
  const top = `${b(box.tl)}${topInner}${b(box.tr)}`;

  const wrapped: string[] = [];
  for (const raw of lines) {
    for (const seg of raw.split(/\r?\n/)) {
      wrapped.push(...wrapText(seg, innerWidth));
    }
  }
  if (wrapped.length === 0) wrapped.push('');

  const body = wrapped.map((line) => `${b(box.v)} ${padRight(truncateLine(line, innerWidth), innerWidth)} ${b(box.v)}`);
  const bottom = `${b(box.bl)}${b(box.h.repeat(totalWidth - 2))}${b(box.br)}`;
  return [top, ...body, bottom].join('\n');
}

export function table(
  headers: string[],
  rows: string[][],
  opts: {
    theme?: ThemeName;
    border?: BorderStyle;
    maxWidth?: number;
    align?: Array<'left' | 'right'> | undefined;
    color?: ColorMode;
  } = {},
): string {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const palette = THEMES[theme];
  const style = opts.border ?? 'clean';

  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const widths = new Array<number>(colCount).fill(1);

  for (let c = 0; c < colCount; c++) {
    widths[c] = Math.max(widths[c]!, visibleWidth(headers[c] ?? ''));
    for (const row of rows) {
      widths[c] = Math.max(widths[c]!, visibleWidth(row[c] ?? ''));
    }
  }

  const termCols = process.stdout?.columns && process.stdout.columns > 40 ? process.stdout.columns : 100;
  const maxWidth = Math.min(opts.maxWidth ?? 96, termCols);

  if (style === 'clean' || style === 'rail') {
    const gap = 2;
    const overhead = Math.max(0, colCount - 1) * gap;
    let contentSum = widths.reduce((a, n) => a + n, 0);
    while (contentSum + overhead > maxWidth && contentSum > colCount * 4) {
      let widestIdx = colCount - 1;
      for (let c = 0; c < colCount; c++) {
        if (widths[c]! > widths[widestIdx]!) widestIdx = c;
      }
      if (widths[widestIdx]! <= 4) break;
      widths[widestIdx]! -= 1;
      contentSum -= 1;
    }

    const headerCells = widths.map((w, c) => {
      const raw = truncateLine((headers[c] ?? '').toUpperCase(), w);
      const align = opts.align?.[c] ?? 'left';
      const padded = align === 'right' ? padLeft(raw, w) : padRight(raw, w);
      return fg(palette.muted, padded, enabled);
    });
    const sepWidth = widths.reduce((a, n) => a + n, 0) + overhead;
    const sep = fg(palette.border, '─'.repeat(sepWidth), enabled);
    const bodyRows = rows.map((row) =>
      widths
        .map((w, c) => {
          const raw = truncateLine(row[c] ?? '', w);
          const align = opts.align?.[c] ?? 'left';
          return align === 'right' ? padLeft(raw, w) : padRight(raw, w);
        })
        .join('  '),
    );

    return [headerCells.join('  '), sep, ...bodyRows].join('\n');
  }

  // Explicit framed grid mode ('rounded' | 'heavy' | 'double' | 'minimal')
  const box = BOX_BORDERS[style];
  const b = (s: string) => fg(palette.border, s, enabled);
  const overhead = colCount * 3 + 1;
  let contentSum = widths.reduce((a, n) => a + n, 0);
  while (contentSum + overhead > maxWidth && contentSum > colCount * 3) {
    let widestIdx = 0;
    for (let c = 1; c < colCount; c++) {
      if (widths[c]! > widths[widestIdx]!) widestIdx = c;
    }
    if (widths[widestIdx]! <= 3) break;
    widths[widestIdx]! -= 1;
    contentSum -= 1;
  }

  const hLine = (left: string, mid: string, right: string) =>
    b(`${left}${widths.map((w) => box.h.repeat(w + 2)).join(mid)}${right}`);

  const renderRow = (cells: string[], isHeader: boolean) => {
    const parts = widths.map((w, c) => {
      const raw = truncateLine(cells[c] ?? '', w);
      const align = opts.align?.[c] ?? 'left';
      const padded = align === 'right' ? padLeft(raw, w) : padRight(raw, w);
      const cell = isHeader ? fg(palette.muted, padded, enabled, true) : padded;
      return ` ${cell} `;
    });
    return `${b(box.v)}${parts.join(b(box.v))}${b(box.v)}`;
  };

  const out = [hLine(box.tl, box.t, box.tr), renderRow(headers, true), hLine(box.l, box.x, box.r)];
  for (const row of rows) out.push(renderRow(row, false));
  out.push(hLine(box.bl, box.b, box.br));
  return out.join('\n');
}

export function bar(
  value: number,
  max: number,
  opts: { label?: string | undefined; width?: number; theme?: ThemeName; color?: ColorMode } = {},
): string {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const palette = THEMES[theme];
  const barWidth = Math.max(4, opts.width ?? 22);
  const safeMax = max > 0 ? max : 1;
  const ratio = Math.max(0, Math.min(1, value / safeMax));
  const filledCount = Math.round(ratio * barWidth);
  const emptyCount = Math.max(0, barWidth - filledCount);

  const fill = fg(palette.accent, '━'.repeat(filledCount), enabled);
  const track = fg(palette.border, '─'.repeat(emptyCount), enabled);
  const pct = fg(palette.text, `${Math.round(ratio * 100)}%`.padStart(4), enabled);
  const prefix = opts.label ? `${fg(palette.muted, opts.label, enabled)} ` : '';

  return `${prefix}${fill}${track} ${pct}`;
}

const SPARK_CHARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

export function sparkline(
  values: number[],
  opts: { theme?: ThemeName; color?: ColorMode } = {},
): string {
  if (values.length === 0) return '';
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const finite = values.map((v) => (Number.isFinite(v) ? v : 0));
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const span = max - min;

  const raw = finite
    .map((v) => {
      const idx = span === 0 ? 3 : Math.round(((v - min) / span) * (SPARK_CHARS.length - 1));
      return SPARK_CHARS[Math.max(0, Math.min(SPARK_CHARS.length - 1, idx))]!;
    })
    .join('');

  return fg(THEMES[theme].accent, raw, shouldUseColor(color, theme));
}