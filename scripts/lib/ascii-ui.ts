// Zero-dependency Bun terminal UI & pure-ASCII styling engine for ai-town.
// Framework-free, ANSI-safe, and testable.

export type ThemeName = 'sunset' | 'cyber' | 'matrix' | 'mono';
export type ColorMode = 'auto' | 'always' | 'never';
export type BorderStyle = 'rail' | 'clean' | 'rounded' | 'heavy' | 'double' | 'minimal' | 'ascii';
export type DiagramBorder = 'ascii' | 'minimal' | 'rounded' | 'heavy' | 'double';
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
  DiagramBorder,
  { tl: string; tr: string; bl: string; br: string; h: string; v: string; l: string; r: string; t: string; b: string; x: string }
> = {
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', l: '├', r: '┤', t: '┬', b: '┴', x: '┼' },
  heavy: { tl: '┏', tr: '┓', bl: '┗', br: '┛', h: '━', v: '┃', l: '┣', r: '┫', t: '┳', b: '┻', x: '╋' },
  double: { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║', l: '╠', r: '╣', t: '╦', b: '╩', x: '╬' },
  minimal: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│', l: '├', r: '┤', t: '┬', b: '┴', x: '┼' },
  ascii: { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', l: '+', r: '+', t: '+', b: '+', x: '+' },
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

function paintFgBg(
  fgRgb: Rgb,
  bgRgb: Rgb,
  text: string,
  enabled: boolean,
  bold = false,
): string {
  if (!enabled) return text;
  const boldCode = bold ? '\x1b[1m' : '';
  return `${boldCode}\x1b[38;2;${fgRgb[0]};${fgRgb[1]};${fgRgb[2]}m\x1b[48;2;${bgRgb[0]};${bgRgb[1]};${bgRgb[2]}m${text}\x1b[0m`;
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

function wrapText(line: string, maxWidth: number, indent = 0): string[] {
  if (maxWidth <= 1) return [truncateLine(line, Math.max(1, maxWidth))];
  if (visibleWidth(line) <= maxWidth) return [line];
  // If line contains ANSI styling, truncate safely instead of splitting mid-escape.
  if (ANSI_RE.test(line)) return [truncateLine(line, maxWidth)];

  const contIndent = indent > 0 && indent < maxWidth - 4 ? ' '.repeat(indent) : '';
  const words = line.split(/(\s+)/);
  const out: string[] = [];
  let current = '';
  for (const token of words) {
    if (!token) continue;
    const limit = out.length === 0 ? maxWidth : maxWidth;
    if (visibleWidth(current + token) <= limit) {
      current += token;
    } else {
      if (current.trimEnd()) out.push(current.trimEnd());
      const trimmed = token.trimStart();
      if (visibleWidth(contIndent + trimmed) > maxWidth) {
        out.push(truncateLine(contIndent + trimmed, maxWidth));
        current = '';
      } else {
        current = contIndent + trimmed;
      }
    }
  }
  if (current.trimEnd() || out.length === 0) out.push(current.trimEnd());
  return out;
}

function centerText(text: string, width: number): string {
  const clean = truncateLine(text, width);
  const w = visibleWidth(clean);
  if (w >= width) return clean;
  const left = Math.floor((width - w) / 2);
  const right = width - w - left;
  return `${' '.repeat(left)}${clean}${' '.repeat(right)}`;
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
    railTone?: Tone;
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
    const badgeTone = opts.badge?.tone;
    const railTone = opts.railTone ?? (badgeTone === 'warn' || badgeTone === 'err' ? badgeTone : undefined);
    const railColor = railTone ? TONE_RGB[railTone] : palette.border;
    const rail = style === 'rail' ? `${fg(railColor, '│', enabled)} ` : '';
    const titleText = fg(palette.text, title.trim(), enabled, true);
    const badgeStr = opts.badge ? statusPill(opts.badge.text, opts.badge.tone, color) : '';
    let header: string;
    if (badgeStr) {
      const badgeW = visibleWidth(badgeStr);
      if (badgeW >= innerWidth) {
        header = truncateLine(badgeStr, innerWidth);
      } else {
        const safeTitle = truncateLine(titleText, innerWidth - badgeW - 2);
        const gap = Math.max(1, innerWidth - visibleWidth(safeTitle) - badgeW);
        header = `${safeTitle}${' '.repeat(gap)}${badgeStr}`;
      }
    } else {
      header = truncateLine(titleText, innerWidth);
    }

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

export function boxedTable(
  title: string,
  headers: string[],
  rows: string[][],
  opts: {
    theme?: ThemeName;
    color?: ColorMode;
    width?: number;
    border?: DiagramBorder;
    subtitle?: string | undefined;
    align?: Array<'left' | 'right'> | undefined;
  } = {},
): string {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const palette = THEMES[theme];
  const box = BOX_BORDERS[opts.border ?? 'ascii'];
  const b = (s: string) => fg(palette.border, s, enabled);
  const width = Math.max(40, Math.min(opts.width ?? 101, 120));
  const inner = width - 4;
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const widths = new Array<number>(colCount).fill(1);

  for (let c = 0; c < colCount; c++) {
    widths[c] = Math.max(widths[c]!, visibleWidth(headers[c] ?? ''));
    for (const row of rows) widths[c] = Math.max(widths[c]!, visibleWidth(row[c] ?? ''));
  }

  const gap = 2;
  const overhead = (colCount - 1) * gap;
  let contentSum = widths.reduce((a, n) => a + n, 0);
  while (contentSum + overhead > inner && contentSum > colCount * 3) {
    let widest = 0;
    for (let c = 1; c < colCount; c++) {
      if (widths[c]! > widths[widest]!) widest = c;
    }
    if (widths[widest]! <= 3) break;
    widths[widest]! -= 1;
    contentSum -= 1;
  }

  const renderContent = (cells: string[]) => {
    const parts = widths.map((w, c) => {
      const raw = truncateLine(cells[c] ?? '', w);
      return opts.align?.[c] === 'right' ? padLeft(raw, w) : padRight(raw, w);
    });
    return parts.join('  ');
  };

  const rule = `${b(box.v)} ${b(box.h.repeat(inner))} ${b(box.v)}`;
  const accentRule = `${b(box.v)} ${fg(palette.accent, box.h.repeat(inner), enabled)} ${b(box.v)}`;
  const titleText = title.trim() + (opts.subtitle ? `  ${opts.subtitle}` : '');
  const titleLine = `${b(box.v)} ${paintFgBg([0, 0, 0], palette.accent, padRight(truncateLine(titleText, inner), inner), enabled, true)} ${b(box.v)}`;
  const headerLine = `${b(box.v)} ${paintFgBg(palette.text, palette.border, padRight(renderContent(headers), inner), enabled, true)} ${b(box.v)}`;
  const bodyLine = (cells: string[]) => `${b(box.v)} ${padRight(renderContent(cells), inner)} ${b(box.v)}`;

  return [
    `${b(box.tl)}${b(box.h.repeat(width - 2))}${b(box.tr)}`,
    titleLine,
    accentRule,
    headerLine,
    rule,
    ...rows.map((row) => bodyLine(row)),
    `${b(box.bl)}${b(box.h.repeat(width - 2))}${b(box.br)}`,
  ].join('\n');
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

// ---------------------------------------------------------------------------
// Diagram Mode (layered architecture, ER/schema, and flow visuals)
// ---------------------------------------------------------------------------

export interface DiagramOpts {
  width?: number;         // exact OUTER width incl. borders (default 101)
  border?: DiagramBorder; // default 'ascii'
  theme?: ThemeName;
  color?: ColorMode;
  pad?: number;           // inner left/right pad (default 1)
}

export interface TreeItem {
  glyph?: '├' | '└' | '│' | '▼';
  text: string;
  depth?: number;
  cardinality?: string;   // e.g. '1:N' | 'M:N' | '1:1'
}

const DIAGRAM_WIDTH = 101;

function resolveDiagramOpts(opts: DiagramOpts = {}) {
  const theme = opts.theme ?? DEFAULT_THEME;
  const color = opts.color ?? 'auto';
  const enabled = shouldUseColor(color, theme);
  const border = opts.border ?? 'ascii';
  const pad = Math.max(0, opts.pad ?? 1);
  const width = Math.max(24, opts.width ?? DIAGRAM_WIDTH);
  const box = BOX_BORDERS[border];
  const b = (s: string) => fg(THEMES[theme].border, s, enabled);
  return { theme, color, enabled, border, pad, width, box, b };
}

function wrapLinesWithIndent(lines: string[], innerWidth: number): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    for (const seg of raw.split(/\r?\n/)) {
      if (!seg) {
        out.push('');
        continue;
      }
      const leading = seg.match(/^(\s*(?:•\s*|[├└│]\s*(?:──\s*)?)?)/)?.[1]?.length ?? 0;
      const indent = leading > 0 && leading < innerWidth - 8 ? leading : 0;
      out.push(...wrapText(seg, innerWidth, indent));
    }
  }
  return out.length > 0 ? out : [''];
}

/** Render a full-width diagram layer with a centered title band and padded body. */
export function layerBox(
  title: string,
  body: string[],
  opts: DiagramOpts & { subtitle?: string | undefined; centerTitle?: boolean | undefined } = {},
): string {
  const { theme, enabled, pad, width, box, b } = resolveDiagramOpts(opts);
  const innerWidth = Math.max(4, width - 2 - pad * 2);
  const hRule = `${b(box.tl)}${b(box.h.repeat(width - 2))}${b(box.tr)}`;
  const sepRule = `${b(box.l)}${b(box.h.repeat(width - 2))}${b(box.r)}`;
  const bRule = `${b(box.bl)}${b(box.h.repeat(width - 2))}${b(box.br)}`;
  const padStr = ' '.repeat(pad);

  const rawHeader = opts.subtitle ? `${title.trim()}  (${opts.subtitle.trim()})` : title.trim();
  const headerText = (opts.centerTitle ?? true)
    ? centerText(rawHeader, innerWidth)
    : padRight(truncateLine(rawHeader, innerWidth), innerWidth);
  const styledHeader = fg(THEMES[theme].text, headerText, enabled, true);
  const headerRow = `${b(box.v)}${padStr}${styledHeader}${padStr}${b(box.v)}`;

  const wrapped = wrapLinesWithIndent(body, innerWidth);
  const bodyRows = wrapped.map(
    (line) => `${b(box.v)}${padStr}${padRight(truncateLine(line, innerWidth), innerWidth)}${padStr}${b(box.v)}`,
  );

  return [hRule, headerRow, sepRule, ...bodyRows, bRule].join('\n');
}

/** Render 2+ boxes side-by-side, top-aligned with independent heights and a fixed gutter. */
export function splitBoxes(
  columns: Array<{ title?: string; subtitle?: string; body: string[]; width?: number; footer?: string[] }>,
  opts: DiagramOpts & { gap?: number | undefined } = {},
): string {
  if (columns.length === 0) return '';
  const totalWidth = Math.max(24, opts.width ?? DIAGRAM_WIDTH);
  const gap = Math.max(1, opts.gap ?? 3);
  const gapsTotal = (columns.length - 1) * gap;
  const avail = Math.max(columns.length * 16, totalWidth - gapsTotal);

  const explicitSum = columns.reduce((acc, c) => acc + (c.width ?? 0), 0);
  const unspecCount = columns.filter((c) => !c.width).length;
  const defaultColW = unspecCount > 0 ? Math.floor(Math.max(16, avail - explicitSum) / unspecCount) : 0;

  const colWidths = columns.map((c, idx) => {
    if (c.width) return c.width;
    if (idx === columns.length - 1 && explicitSum === 0) {
      return avail - defaultColW * (columns.length - 1);
    }
    return defaultColW;
  });

  const renderedCols = columns.map((col, idx) => {
    const w = colWidths[idx]!;
    const boxLines = col.title
      ? layerBox(col.title, col.body, { ...opts, width: w, subtitle: col.subtitle, centerTitle: false }).split('\n')
      : (() => {
          const { pad, box, b } = resolveDiagramOpts({ ...opts, width: w });
          const innerW = Math.max(4, w - 2 - pad * 2);
          const padStr = ' '.repeat(pad);
          const top = `${b(box.tl)}${b(box.h.repeat(w - 2))}${b(box.tr)}`;
          const bot = `${b(box.bl)}${b(box.h.repeat(w - 2))}${b(box.br)}`;
          const rows = wrapLinesWithIndent(col.body, innerW).map(
            (l) => `${b(box.v)}${padStr}${padRight(truncateLine(l, innerW), innerW)}${padStr}${b(box.v)}`,
          );
          return [top, ...rows, bot];
        })();

    const footerLines = (col.footer ?? []).flatMap((f) => wrapText(f, w));
    return { lines: [...boxLines, ...footerLines], width: w };
  });

  const maxH = Math.max(...renderedCols.map((c) => c.lines.length));
  const gutter = ' '.repeat(gap);
  const out: string[] = [];
  for (let r = 0; r < maxH; r++) {
    const row = renderedCols.map((c) => padRight(c.lines[r] ?? '', c.width)).join(gutter);
    out.push(truncateLine(padRight(row, totalWidth), totalWidth));
  }
  return out.join('\n');
}

/** Render labeled vertical flow connectors between layers (down lane left, up lane right). */
export function flowConnector(
  lanes: Array<{ down?: string[]; up?: string[] }>,
  opts: DiagramOpts & { downCol?: number | undefined; upCol?: number | undefined } = {},
): string {
  const { width } = resolveDiagramOpts(opts);
  const downCol = Math.max(2, opts.downCol ?? 17);
  const upCol = Math.max(downCol + 12, opts.upCol ?? Math.floor(width * 0.72));
  const out: string[] = [];

  for (const lane of lanes) {
    const downs = lane.down ?? [];
    const ups = lane.up ?? [];
    const hasDown = downs.length > 0;
    const hasUp = ups.length > 0;
    const rows = Math.max(downs.length, ups.length, 1);

    // Top arrow row for upward lane, stem for downward lane
    const topDown = hasDown ? '│' : ' ';
    const topUp = hasUp ? '▲' : ' ';
    out.push(
      truncateLine(
        `${' '.repeat(downCol)}${topDown}${' '.repeat(Math.max(1, upCol - downCol - 1))}${topUp}`,
        width,
      ),
    );

    for (let r = 0; r < rows; r++) {
      const dLabel = downs[r] ? ` ${downs[r]}` : '';
      const uLabel = ups[r] ? ` ${ups[r]}` : '';
      const left = `${' '.repeat(downCol)}${hasDown ? '│' : ' '}${dLabel}`;
      const paddedLeft = padRight(truncateLine(left, upCol), upCol);
      const line = `${paddedLeft}${hasUp ? '│' : ' '}${uLabel}`;
      out.push(truncateLine(line, width));
    }

    const botDown = hasDown ? '▼' : ' ';
    const botUp = hasUp ? '│' : ' ';
    out.push(
      truncateLine(
        `${' '.repeat(downCol)}${botDown}${' '.repeat(Math.max(1, upCol - downCol - 1))}${botUp}`,
        width,
      ),
    );
  }
  return out.join('\n');
}

/** Render tree or cardinality fan-out branches (e.g. '├── 1:N ──> target'). */
export function treeBranch(items: TreeItem[], opts: DiagramOpts = {}): string {
  const { width } = resolveDiagramOpts(opts);
  return items
    .map((item) => {
      const indent = ' '.repeat(Math.max(0, item.depth ?? 0) * 3);
      const glyph = item.glyph ?? '├';
      const prefix = glyph === '│' || glyph === '▼' ? `${glyph} ` : `${glyph}── `;
      const cardTag = item.cardinality ? `${item.cardinality} ──> ` : '';
      return truncateLine(`${indent}${prefix}${cardTag}${item.text}`, width);
    })
    .join('\n');
}

/** Render a compact pipe table for embedding inside a layerBox or splitBoxes body. */
export function inlineTable(
  headers: string[],
  rows: string[][],
  opts: { border?: DiagramBorder } = {},
): string {
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const widths = new Array<number>(colCount).fill(1);
  for (let c = 0; c < colCount; c++) {
    widths[c] = Math.max(widths[c]!, visibleWidth(headers[c] ?? ''));
    for (const row of rows) {
      widths[c] = Math.max(widths[c]!, visibleWidth(row[c] ?? ''));
    }
  }
  const pipe = opts.border === 'ascii' || !opts.border ? '|' : BOX_BORDERS[opts.border].v;
  const hChar = opts.border === 'ascii' || !opts.border ? '-' : BOX_BORDERS[opts.border].h;
  const formatRow = (cells: string[]) =>
    widths.map((w, c) => padRight(cells[c] ?? '', w)).join(` ${pipe} `);
  const sep = widths.map((w) => hChar.repeat(w)).join(`${hChar}${pipe}${hChar}`);
  return [formatRow(headers), sep, ...rows.map(formatRow)].join('\n');
}

/** Render an ER/table field-list box with header metadata, field bullets, and optional fan-out. */
export function erTableBox(
  header: string[],
  fields: Array<{ name: string; type?: string; note?: string; fk?: boolean }>,
  branches: TreeItem[] = [],
  opts: DiagramOpts = {},
): string {
  const { width, pad, box, b } = resolveDiagramOpts(opts);
  const innerW = Math.max(4, width - 2 - pad * 2);
  const padStr = ' '.repeat(pad);
  const top = `${b(box.tl)}${b(box.h.repeat(width - 2))}${b(box.tr)}`;
  const sep = `${b(box.l)}${b(box.h.repeat(width - 2))}${b(box.r)}`;
  const bot = `${b(box.bl)}${b(box.h.repeat(width - 2))}${b(box.br)}`;

  const headerRows = wrapLinesWithIndent(header, innerW).map(
    (l) => `${b(box.v)}${padStr}${padRight(truncateLine(l, innerW), innerW)}${padStr}${b(box.v)}`,
  );
  const fieldLines = fields.map((f) => {
    const typePart = f.type ? ` (${f.type})` : '';
    const notePart = f.note ? ` ${f.fk ? '->' : '─'} ${f.note}` : '';
    return `• ${f.name}${typePart}${notePart}`;
  });
  const bodyRows = wrapLinesWithIndent(fieldLines, innerW).map(
    (l) => `${b(box.v)}${padStr}${padRight(truncateLine(l, innerW), innerW)}${padStr}${b(box.v)}`,
  );

  const out = [top, ...headerRows, sep, ...bodyRows, bot];
  if (branches.length > 0) {
    out.push(...treeBranch(branches, { ...opts, width }).split('\n'));
  }
  return out.join('\n');
}

/** Render a cross-box FK elbow connector from left column to right target column. */
export function fkJoin(
  fromCol: number,
  toCol: number,
  opts: DiagramOpts & { label?: string | undefined; corner?: '┘' | '└' | undefined; marker?: '▲' | '▼' | undefined } = {},
): string {
  const { width } = resolveDiagramOpts(opts);
  const start = Math.max(0, Math.min(fromCol, toCol));
  const end = Math.min(width - 1, Math.max(fromCol, toCol));
  const corner = opts.corner ?? '┘';
  const marker = opts.marker ?? '▲';
  const span = Math.max(1, end - start);
  const horiz = `${' '.repeat(start)}${'─'.repeat(span)}${corner}`;
  const stem = `${' '.repeat(end)}│${opts.label ? ` ${opts.label}` : ''}`;
  const tip = `${' '.repeat(end)}${marker}`;
  return [tip, stem, horiz].map((l) => truncateLine(l, width)).join('\n');
}

/** Stack diagram sections while enforcing an exact outer width on every line. */
export function diagramCanvas(
  sections: Array<{ kind: 'box' | 'connector' | 'raw'; content: string }>,
  opts: DiagramOpts = {},
): string {
  const width = Math.max(24, opts.width ?? DIAGRAM_WIDTH);
  const out: string[] = [];
  for (const section of sections) {
    for (const line of section.content.split(/\r?\n/)) {
      out.push(truncateLine(line, width));
    }
  }
  return out.join('\n');
}