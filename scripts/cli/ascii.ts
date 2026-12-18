#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePathForCompare } from '../lib/common.js';
import {
  banner,
  bar,
  card,
  dim,
  gradient,
  resolveTheme,
  sparkline,
  statusPill,
  table,
  type BorderStyle,
  type ColorMode,
  type GradientDirection,
  type ThemeName,
  type Tone,
} from '../lib/ascii-ui.js';

function readStdinSync(): string {
  if (process.stdin.isTTY) return '';
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function parseColorMode(argv: string[]): ColorMode {
  if (argv.includes('--plain') || argv.includes('--no-color')) return 'never';
  if (argv.includes('--color')) return 'always';
  return 'auto';
}

function getFlag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  if (idx === -1 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

function getAllFlags(argv: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name && i + 1 < argv.length) out.push(argv[++i]!);
  }
  return out;
}

function parseBorder(raw?: string): BorderStyle {
  if (
    raw === 'rail' ||
    raw === 'clean' ||
    raw === 'rounded' ||
    raw === 'heavy' ||
    raw === 'double' ||
    raw === 'minimal'
  ) {
    return raw;
  }
  return 'rail';
}

function parseTone(raw?: string): Tone {
  if (raw === 'ok' || raw === 'warn' || raw === 'err' || raw === 'info') return raw;
  return 'info';
}

function parseDirection(raw?: string): GradientDirection {
  if (raw === 'h' || raw === 'v' || raw === 'diag') return raw;
  return 'h';
}

function printUsage(): void {
  console.log(`Usage: bun scripts/cli/ascii.ts <command> [options]

Commands:
  banner <text>        Block header [--subtitle "..."] [--style block|slim]
  card                 Framed card --title "..." [--line "..."] [--badge "OK:ok"] [--border rail|clean|rounded|heavy|double|minimal]
  table                Aligned grid --json '{"headers":[...],"rows":[[...]]}' (or stdin JSON)
  bar                  Progress bar --value <n> --max <n> [--label "..."] [--width 24]
  spark <n1,n2,...>    Sparkline from comma-separated numbers
  colorize             Apply gradient to stdin ASCII art [--direction h|v|diag]
  demo                 Preview all primitives and themes

Global options:
  --theme cyber|sunset|matrix|mono   Color palette (default: sunset)
  --width <n>                        Max width in columns (default: 80/88)
  --color                            Force ANSI color even when piped
  --plain, --no-color                Monochrome Unicode (safe for Markdown/chat)`);
}

function runDemo(theme: ThemeName, color: ColorMode, width: number): string {
  const parts: string[] = [];
  const narrow = Math.min(width, 76);
  parts.push(
    banner('AI TOWN', {
      subtitle: 'Multi-Agent Orchestration Hub',
      theme,
      width,
      color,
      style: 'slim',
    }),
  );
  parts.push(dim(`herdr  ·  ${theme}  ·  ${width} cols  ·  wave 3`, theme, color));
  parts.push('');
  parts.push(
    card(
      'Town Pulse',
      [
        `Active panes  ${statusPill('3 LIVE', 'ok', color)}  ${statusPill('1 WARN', 'warn', color)}  ${statusPill('0 ERR', 'info', color)}`,
        `Throughput    ${sparkline([12, 18, 25, 22, 38, 44, 61, 58, 79, 92], { theme, color })}  last 10 waves`,
        `Tests         ${bar(84, 100, { label: '', width: 28, theme, color })}`,
        'Next          reconcile stale panes · verify wave 3',
      ],
      { border: 'rail', theme, width: narrow, color },
    ),
  );
  parts.push('');
  parts.push(
    table(
      ['Harness', 'Role', 'Tier', 'State'],
      [
        ['hermes', 'builder', 'medium', statusPill('READY', 'ok', color)],
        ['pi', 'scout', 'fast', statusPill('IDLE', 'info', color)],
        ['claude', 'master', 'high', statusPill('ACTIVE', 'ok', color)],
      ],
      { theme, border: 'clean', maxWidth: narrow, color },
    ),
  );
  parts.push('');
  parts.push(dim('bun run ascii demo  ·  --plain for Markdown', theme, color));
  return parts.join('\n');
}

export function runAsciiCli(argv: string[]): number {
  const cmd = argv[0];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    return 0;
  }

  const theme = resolveTheme(getFlag(argv, '--theme'));
  const color = parseColorMode(argv);
  const widthRaw = Number(getFlag(argv, '--width'));
  const width = Number.isFinite(widthRaw) && widthRaw > 0 ? widthRaw : 80;

  switch (cmd) {
    case 'banner': {
      const text = argv.slice(1).find((a) => !a.startsWith('--')) ?? 'AI TOWN';
      const subtitle = getFlag(argv, '--subtitle');
      const style = getFlag(argv, '--style') === 'slim' ? 'slim' : 'block';
      console.log(banner(text, { subtitle, theme, style, width, color }));
      return 0;
    }
    case 'card': {
      const title = getFlag(argv, '--title') ?? 'Info';
      const cliLines = getAllFlags(argv, '--line');
      const stdinLines = cliLines.length ? [] : readStdinSync().replace(/\r?\n$/, '').split(/\r?\n/).filter(Boolean);
      const badgeRaw = getFlag(argv, '--badge');
      let badge: { text: string; tone: Tone } | undefined;
      if (badgeRaw) {
        const [bText, bTone] = badgeRaw.split(':');
        badge = { text: bText || 'INFO', tone: parseTone(bTone) };
      }
      console.log(
        card(title, cliLines.length ? cliLines : stdinLines, {
          border: parseBorder(getFlag(argv, '--border')),
          theme,
          width,
          badge,
          color,
        }),
      );
      return 0;
    }
    case 'table': {
      const rawJson = getFlag(argv, '--json') ?? readStdinSync().trim();
      if (!rawJson) {
        console.error('Error: pass --json \'{"headers":[...],"rows":[[...]]}\' or pipe JSON to stdin.');
        return 1;
      }
      const parsed = JSON.parse(rawJson) as { headers?: string[]; rows?: string[][]; align?: Array<'left' | 'right'> };
      console.log(
        table(parsed.headers ?? [], parsed.rows ?? [], {
          theme,
          border: parseBorder(getFlag(argv, '--border')),
          maxWidth: Number.isFinite(widthRaw) && widthRaw > 0 ? widthRaw : 88,
          align: parsed.align,
          color,
        }),
      );
      return 0;
    }
    case 'bar': {
      const value = Number(getFlag(argv, '--value') ?? '0');
      const max = Number(getFlag(argv, '--max') ?? '100');
      const label = getFlag(argv, '--label');
      const barW = Number(getFlag(argv, '--width') ?? '24');
      console.log(bar(value, max, { label, width: Number.isFinite(barW) ? barW : 24, theme, color }));
      return 0;
    }
    case 'spark': {
      const raw = argv.slice(1).find((a) => !a.startsWith('--')) ?? readStdinSync().trim();
      const nums = raw.split(/[,\s]+/).filter(Boolean).map(Number);
      console.log(sparkline(nums, { theme, color }));
      return 0;
    }
    case 'colorize': {
      const input = readStdinSync();
      const direction = parseDirection(getFlag(argv, '--direction'));
      console.log(gradient(input, theme, { direction, color }));
      return 0;
    }
    case 'demo': {
      console.log(runDemo(theme, color, width));
      return 0;
    }
    default: {
      console.error(`Unknown command: ${cmd}`);
      printUsage();
      return 1;
    }
  }
}

const isCli =
  Boolean(process.argv[1]) &&
  normalizePathForCompare(path.resolve(process.argv[1]!)) ===
    normalizePathForCompare(path.resolve(fileURLToPath(import.meta.url)));

if (isCli) {
  process.exit(runAsciiCli(process.argv.slice(2)));
}