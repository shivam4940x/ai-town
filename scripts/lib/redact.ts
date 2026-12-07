/**
 * Deterministic redaction for ai-town diagnostics, reports, and patches.
 * Pattern-based only - never model-based. Inspired by LifeOS Tools/Redact.ts,
 * adapted to ai-town scope (no identity config dependency required).
 */

export interface RedactContext {
  root?: string;
  home?: string;
  extraNames?: string[];
  extraPatterns?: Array<[string, RegExp, string]>;
}

export interface RedactResult {
  text: string;
  counts: Record<string, number>;
}

const DEFAULT_SECRET_PATTERNS: Array<[string, RegExp, string]> = [
  ['token', /\b(?:sk|rk|pk)-(?:ant-|live-|test-|proj-)?[A-Za-z0-9_-]{16,}\b/g, '<token>'],
  ['token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '<token>'],
  ['token', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '<token>'],
  ['token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, '<token>'],
  ['token', /\bAKIA[0-9A-Z]{16}\b/g, '<token>'],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '<jwt>'],
  ['bearer', /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/g, 'Bearer <redacted>'],
  ['secret-assignment', /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PAT|CREDENTIALS?|DATABASE_URL|CONNECTION_STRING|DSN|WEBHOOK|COOKIE|SESSION|PRIVATE|AUTH)[A-Za-z0-9_]*)(\s*[=:]\s*)(["'])([^"'\r\n]*?)\3/gi, '$1$2<redacted>'],
  ['secret-assignment', /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PAT|CREDENTIALS?|DATABASE_URL|CONNECTION_STRING|DSN|WEBHOOK|COOKIE|SESSION|PRIVATE|AUTH)[A-Za-z0-9_]*)(\s*[=:]\s*)([^\s"',}\r\n]+)/gi, '$1$2<redacted>'],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<private-key>'],
  ['email', /\b[A-Za-z0-9._%+-]+@(?!(?:[A-Za-z0-9.-]+\.)?(?:example\.(?:com|org|net)|users\.noreply\.github\.com|localhost|invalid|test)\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>'],
  ['lan-ip', /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g, '<lan-ip>'],
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function redactText(input: string, ctx: RedactContext = {}): RedactResult {
  const counts: Record<string, number> = {};
  let text = input;
  const bump = (kind: string, n: number) => { if (n) counts[kind] = (counts[kind] ?? 0) + n; };
  const swap = (kind: string, re: RegExp, to: string) => {
    const matches = text.match(re);
    const n = matches ? matches.length : 0;
    if (n) text = text.replace(re, to);
    bump(kind, n);
  };

  const home = (ctx.home || process.env.HOME || process.env.USERPROFILE || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const root = (ctx.root || '').replace(/\\/g, '/').replace(/\/+$/, '');

  // Redact configured roots first (both slash styles).
  for (const [kind, raw, label] of [['home', home, '<HOME>'], ['root', root, '<AI_TOWN_ROOT>']] as const) {
    if (!raw || raw.length < 2) continue;
    for (const candidate of [raw, raw.replace(/\//g, '\\')]) {
      swap(kind, new RegExp(escapeRe(candidate), 'g'), label);
    }
  }

  // Generic home path shapes after specific home.
  swap('home', /\/Users\/[^/\s"'`]+/g, '<HOME>');
  swap('home', /\/home\/[^/\s"'`]+/g, '<HOME>');
  swap('home', /C:\\Users\\[^\\\s"'`]+/g, '<HOME>');

  for (const [kind, re, to] of DEFAULT_SECRET_PATTERNS) swap(kind, re, to);
  for (const [kind, re, to] of ctx.extraPatterns || []) swap(kind, re, to);

  for (const name of [...new Set(ctx.extraNames || [])].filter((n) => n && n.length >= 3).sort((a, b) => b.length - a.length)) {
    swap('name', new RegExp(`(?<![A-Za-z0-9])${escapeRe(name)}(?![A-Za-z0-9])`, 'gi'), '<name>');
  }

  return { text, counts };
}

export function redactObject<T>(value: T, ctx: RedactContext = {}): T {
  const seen = new WeakSet<object>();
  const walk = (v: any): any => {
    if (typeof v === 'string') return redactText(v, ctx).text;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[Circular]';
      seen.add(v);
      const out: any = Array.isArray(v) ? [] : {};
      for (const [k, val] of Object.entries(v)) out[k] = walk(val);
      return out;
    }
    return v;
  };
  return walk(value);
}

const SECRET_ASSIGN_LINE = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PAT|CREDENTIALS?|DATABASE_URL|CONNECTION_STRING|DSN|WEBHOOK|COOKIE|SESSION|PRIVATE|AUTH)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)([^\s"'`]+(?: [^\s"'`]+)*)\3/;
const PLACEHOLDER_VALUE = /^(?:<.*>|\$\{?.+\}?|%.*%|\.\.\.|x{3,}|\*+|changeme|your[-_ ].*|example.*|placeholder.*|process\.env\..+|env\..+|null|undefined|true|false)$/i;
const EMAIL_ANY = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/;
const NON_PERSONAL_EMAIL_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net)|users\.noreply\.github\.com|localhost|invalid|test)$/i;

export function patchLeaks(patch: string, ctx: RedactContext = {}): string[] {
  const out: string[] = [];
  const { text } = redactText(patch, ctx);
  // If redaction changed anything token/secret shaped, flag as generic leak indicators by re-scanning original.
  for (const [kind, re] of DEFAULT_SECRET_PATTERNS) {
    if (kind === 'email' || kind === 'lan-ip') continue;
    const probe = new RegExp(re.source, re.flags);
    if (probe.test(patch)) out.push(`${kind} pattern`);
  }
  const normalizedPatch = patch.replace(/\\/g, '/');
  const patchCmp = process.platform === 'win32' ? normalizedPatch.toLowerCase() : normalizedPatch;
  const home = normalizePath(ctx.home || process.env.HOME || process.env.USERPROFILE || '');
  const homeCmp = process.platform === 'win32' ? home.toLowerCase() : home;
  if (homeCmp && patchCmp.includes(homeCmp)) out.push('home path');
  const root = normalizePath(ctx.root || '');
  const rootCmp = process.platform === 'win32' ? root.toLowerCase() : root;
  if (rootCmp && patchCmp.includes(rootCmp)) out.push('repo root path');

  const added = patch.split(/\r?\n/).filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  for (const line of added) {
    const m = line.match(SECRET_ASSIGN_LINE);
    if (m) {
      const value = m[4] || '';
      if (!PLACEHOLDER_VALUE.test(value) && value.length >= 4) { out.push(`secret assigned to ${m[1]}`); break; }
    }
    const em = line.match(EMAIL_ANY);
    if (em && !NON_PERSONAL_EMAIL_DOMAIN.test(em[1] || '')) { out.push('email address'); break; }
  }
  return [...new Set(out)];
}
