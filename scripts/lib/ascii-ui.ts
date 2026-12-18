// Zero-dependency Bun terminal UI & pure-ASCII styling engine for ai-town.
// Framework-free, ANSI-safe, and testable.

export type ThemeName = 'cyber' | 'sunset' | 'matrix' | 'mono';
export type ColorMode = 'auto' | 'always' | 'never';
export type BorderStyle = 'rounded' | 'heavy' | 'double' | 'minimal';
export type Tone = 'ok' | 'warn' | 'err' | 'info';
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
  cyber: {
    gradient: [
      [0, 245, 212],   // #00F5D4 cyan
      [58, 134, 255],  // #3A86FF electric blue
      [155, 93, 229],  // #9B5DE5 violet
    ],
    border: [90, 110, 145],
    muted: [138, 152, 178],
    text: [236, 242, 252],
    accent: [0, 245, 212],
  },
  sunset: {
    gradient: [
      [255, 190, 11],  // #FFBE0B gold
      [251, 86, 7],    // #FB5607 coral
      [255, 0, 110],   // #FF006E magenta
    ],
    border: [130, 92, 110],
    muted: [186, 150, 165],
    text: [255, 244, 240],
    accent: [255, 190, 11],
  },
  matrix: {
    gradient: [
      [0, 255, 135],   // #00FF87 neon green
      [0, 210, 160],   // #00D2A0 mint
      [0, 180, 216],   // #00B4D8 teal
    ],
    border: [62, 118, 96],
    muted: [120, 175, 152],
    text: [224, 255, 238],
    accent: [0, 255, 135],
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

const TONE_RGB: Record<Tone, Rgb> = {
  ok: [0, 230, 138],
  warn: [255, 196, 0],
  err: [255, 77, 109],
  info: [76, 201, 240],
};

const TONE_ICON: Record<Tone, string> = {
  ok: '●',
  warn: '▲',
  err: '✖',
  info: '◆',
};

const BORDERS: Record<
  BorderStyle,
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
  const upper = text.trim().toUpperCase() || 'AI TOWN';

  if (opts.style === 'slim') {
    const title = gradient(`◆ ${upper}`, theme, { direction: 'h', color, bold: true });
    const ruleWidth = Math.min(opts.width ?? 80, Math.max(visibleWidth(title) + 4, (opts.subtitle?.length ?? 0) + 2));
    const rule = gradient('━'.repeat(ruleWidth), theme, { direction: 'h', color });
    const lines = [title, rule];
    if (opts.subtitle) lines.push(fg(palette.muted, opts.subtitle, enabled));
    return lines.join('\n');
  }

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
  const artWidth = Math.min(maxWidth, Math.max(...trimmedRows.map((r) => visibleWidth(r))));

  if (!opts.subtitle) return art;
  const divider = fg(palette.border, '─'.repeat(Math.max(12, artWidth)), enabled);
  const sub = fg(palette.muted, truncateLine(opts.subtitle, maxWidth), enabled);
  return `${art}\n${divider}\n${sub}`;
}

export function statusPill(label: string, tone: Tone, color: ColorMode = 'auto'): string {
  const enabled = shouldUseColor(color, DEFAULT_THEME);
  const icon = TONE_ICON[tone];
  const text = `${icon} ${label}`;
  return fg(TONE_RGB[tone], text, enabled, true);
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
  const box = BORDERS[opts.border ?? 'rounded'];

  const termCols = process.stdout?.columns && process.stdout.columns > 20 ? process.stdout.columns : 88;
  const requested = opts.width ?? 80;
  const totalWidth = Math.max(24, Math.min(requested, termCols));
  const innerWidth = totalWidth - 4; // "│ " + content + " │"

  const badgeStr = opts.badge ? statusPill(opts.badge.text, opts.badge.tone, color) : '';
  const badgeW = badgeStr ? visibleWidth(badgeStr) : 0;
  const maxTitleW = Math.max(4, innerWidth - (badgeW ? badgeW + 3 : 2));
  const cleanTitle = truncateLine(title.trim(), maxTitleW);
  const styledTitle = gradient(cleanTitle, theme, { direction: 'h', color, bold: true });
  const titleW = visibleWidth(styledTitle);

  const b = (s: string) => fg(palette.border, s, enabled);

  let topInner = '';
  if (badgeStr) {
    const fill = Math.max(1, totalWidth - 2 - (titleW + 3) - (badgeW + 3));
    topInner = `${b(box.h)} ${styledTitle} ${b(box.h.repeat(fill))} ${badgeStr} ${b(box.h)}`;
  } else {
    const fill = Math.max(1, totalWidth - 2 - (titleW + 3));
    topInner = `${b(box.h)} ${styledTitle} ${b(box.h.repeat(fill))}`;
  }
  const top = `${b(box.tl)}${topInner}${b(box.tr)}`;

  const wrapped: string[] = [];
  for (const raw of lines) {
    for (const seg of raw.split(/\r?\n/)) {
      wrapped.push(...wrapText(seg, innerWidth));
    }
  }
  if (wrapped.length === 0) wrapped.push('');

  const body = wrapped.map((line) => {
    const padded = padRight(truncateLine(line, innerWidth), innerWidth);
    return `${b(box.v)} ${padded} ${b(box.v)}`;
  });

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
  const box = BORDERS[opts.border ?? 'rounded'];
  const b = (s: string) => fg(palette.border, s, enabled);

  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const widths = new Array<number>(colCount).fill(1);

  for (let c = 0; c < colCount; c++) {
    widths[c] = Math.max(widths[c]!, visibleWidth(headers[c] ?? ''));
    for (const row of rows) {
      widths[c] = Math.max(widths[c]!, visibleWidth(row[c] ?? ''));
    }
  }

  const maxWidth = opts.maxWidth ?? 88;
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
      return isHeader ? gradient(padded, theme, { direction: 'h', color, bold: true }) : padded;
    });
    return `${b(box.v)} ${parts.join(` ${b(box.v)} `)} ${b(box.v)}`;
  };

  const out = [hLine(box.tl, box.t, box.tr), renderRow(headers, true), hLine(box.l, box.x, box.r)];
  for (const row of rows) out.push(renderRow(row, false));
  out.push(hLine(box.bl, box.b, box.br));
  return out.join('\n');
}

const PARTIAL_BLOCKS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉', '█'];

export function bar(
  value: number,
  max: number,
  opts: { label?: string | undefined; width?: number; theme?: ThemeName; color?: ColorMode } = {},
): string {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const palette = THEMES[theme];
  const barWidth = Math.max(4, opts.width ?? 24);
  const safeMax = max > 0 ? max : 1;
  const ratio = Math.max(0, Math.min(1, value / safeMax));
  const exact = ratio * barWidth;
  const full = Math.floor(exact);
  const frac = Math.round((exact - full) * 8);

  let filled = '█'.repeat(full);
  if (full < barWidth && frac > 0) filled += PARTIAL_BLOCKS[frac]!;
  const emptyCount = Math.max(0, barWidth - visibleWidth(filled));
  const track = fg(palette.border, '░'.repeat(emptyCount), enabled);
  const coloredFill = gradient(filled, theme, { direction: 'h', color });
  const pct = fg(palette.muted, `${Math.round(ratio * 100)}%`.padStart(4), enabled);
  const prefix = opts.label ? `${fg(palette.text, opts.label, enabled)} ` : '';

  return `${prefix}${coloredFill}${track} ${pct}`;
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

  return gradient(raw, theme, { direction: 'h', color });
}