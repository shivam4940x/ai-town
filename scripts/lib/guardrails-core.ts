import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { globToRegex, normalizeRepoPath, readMarkdownDoc } from './task-model.js';

/**
 * Harness-agnostic guardrail logic shared by the OpenCode plugin, the Kilo
 * plugin, and the `scripts/cli/guard.ts` CLI (Claude Code / generic hooks).
 *
 * This module must stay free of harness-specific imports so every runtime can
 * consume it without pulling OpenCode internals.
 */

export const FILE_READ_TOOLS = new Set(['read', 'view', 'grep', 'glob']);
export const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multiedit', 'patch']);
export const SHELL_TOOLS = new Set(['bash', 'shell', 'run_command', 'terminal']);
export const ALLOWED_MEMORY_ROLES = new Set(['master', 'coordinator', 'lead', 'ops']);
export const WORKTREE_REQUIRED_ROLES = new Set(['builder', 'co-lead']);
export const TOWN_ROLES = ['master', 'builder', 'scout', 'reviewer', 'ops', 'co-lead'] as const;
const SESSION_ROLES_REL = ['temp', 'guard', 'session-roles.json'];

function parseRoleList(role: unknown): string[] {
  const raw = Array.isArray(role) ? role : typeof role === 'string' ? [role] : [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    for (const part of item.split(',')) {
      const normalized = part.trim().toLowerCase();
      if (normalized && !out.includes(normalized)) out.push(normalized);
    }
  }
  return out;
}

function hasMemoryWriteRole(role: unknown): boolean {
  return parseRoleList(role).some((r) => ALLOWED_MEMORY_ROLES.has(r));
}

export function normalizeTownRole(value: unknown): string {
  const raw = String(value ?? '').trim().toLowerCase();
  return (TOWN_ROLES as readonly string[]).includes(raw) ? raw : '';
}

/** Resolve the session key used to scope runtime role state. */
export function resolveSessionId(env: NodeJS.ProcessEnv = process.env, explicit = ''): string {
  return String(explicit ?? '').trim() || String(env.OPENCODE_SESSION_ID ?? '').trim() || String(env.HC_TERMINAL_ID ?? '').trim() || String(env.AI_TOWN_SESSION_ID ?? '').trim();
}

function sessionRolesPath(rootDir: string): string {
  return path.join(rootDir, ...SESSION_ROLES_REL);
}

/** Read the runtime role assigned to this session; empty means roleless unbound. */
export function readSessionRole(rootDir: string, sessionId: string): string {
  if (!rootDir || !sessionId) return '';
  try {
    const parsed = JSON.parse(fs.readFileSync(sessionRolesPath(rootDir), 'utf8'));
    return normalizeTownRole(parsed?.sessions?.[sessionId]?.role);
  } catch {
    return '';
  }
}

/** Persist a role (or '' to clear) for this session only. */
export function writeSessionRole(rootDir: string, sessionId: string, role: string, grantedBy = 'cli'): string {
  if (!rootDir || !sessionId) throw new Error('Session role state requires a root directory and session ID.');
  const normalized = role === '' ? '' : normalizeTownRole(role);
  if (role !== '' && !normalized) {
    throw new Error(`Invalid role "${role}". Valid roles: ${TOWN_ROLES.join(', ')}`);
  }
  const filePath = sessionRolesPath(rootDir);
  let parsed: any = { version: 1, sessions: {} };
  try {
    const disk = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (disk && typeof disk === 'object' && disk.sessions && typeof disk.sessions === 'object') parsed = disk;
  } catch {
    // Start fresh state.
  }
  if (normalized) {
    parsed.sessions[sessionId] = { role: normalized, grantedBy, updatedAt: new Date().toISOString() };
  } else {
    delete parsed.sessions[sessionId];
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
  return normalized;
}

export function clearSessionRole(rootDir: string, sessionId: string): void {
  writeSessionRole(rootDir, sessionId, '');
}

/**
 * Resolve the effective role on every call: explicit override > session role state >
 * explicit spawn-time env > roleless (''). Never derives a role from local config.
 */
export function resolveSessionRole({
  rootDir = '',
  env = process.env,
  sessionId = '',
  explicitRole = '',
}: {
  rootDir?: string;
  env?: NodeJS.ProcessEnv;
  sessionId?: string;
  explicitRole?: string;
} = {}): string {
  const explicit = normalizeTownRole(explicitRole);
  if (explicit) return explicit;
  const stateRole = readSessionRole(rootDir, resolveSessionId(env, sessionId));
  if (stateRole) return stateRole;
  return normalizeTownRole(env.AI_TOWN_ROLE);
}

const ROLE_DIRECTIVES: Array<{ re: RegExp; clear?: boolean }> = [
  { re: /(?:^|\s)\/role\s+(clear|unbound|none|roleless)\b/gi, clear: true },
  { re: /\b(?:clear|remove|unassign|drop)\s+(?:my\s+)?(?:ai[- ]town\s+)?role\b/gi, clear: true },
  { re: /\b(?:work|run|stay)\s+(?:unbound|roleless|without\s+(?:a\s+)?role)\b/gi, clear: true },
  { re: /(?:^|\s)\/role\s+(master|builder|scout|reviewer|ops|co-lead)\b/gi },
  { re: /\byou\s+are\s+(?:the\s+)?(master|builder|scout|reviewer|ops|co-lead)\b/gi },
  { re: /\bact\s+as\s+(?:the\s+)?(master|builder|scout|reviewer|ops|co-lead)\b/gi },
  { re: /\b(?:switch|change|assign|set)\s+(?:my\s+)?(?:role\s+)?to\s+(?:the\s+)?(master|builder|scout|reviewer|ops|co-lead)\b/gi },
  { re: /\bgive\s+(?:you|yourself)\s+(?:the\s+)?(master|builder|scout|reviewer|ops|co-lead)\s+role\b/gi },
];

/** Extract the last role grant (normalized) or clear ('') directive in user text. */
export function parseRoleDirective(text: string): { role: string } | null {
  const found: Array<{ index: number; role: string }> = [];
  for (const { re, clear } of ROLE_DIRECTIVES) {
    for (const match of String(text ?? '').matchAll(re)) {
      found.push({ index: match.index ?? 0, role: clear ? '' : normalizeTownRole(match[1]) });
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => a.index - b.index);
  return { role: found[found.length - 1]!.role };
}
export const ALLOWED_ENV_EXAMPLES = new Set(['.env.example', '.env.sample', '.env.template']);
export const PRIVATE_KEY_NAMES = new Set(['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa']);

const TASK_BRIEF_RE = /(?:^|[\s"'`])([^\s"'`]*temp[\\/]tasks[\\/][^\s"'`]+\.md)/gi;

export function untemplated(val: any) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || (trimmed.startsWith('{{') && trimmed.endsWith('}}'))) return '';
  return trimmed;
}

function normalizeForCompare(targetPath: any) {
  const raw = String(targetPath).replace(/^(?:\\\\\?\\|\/\/\?\/)/, '');
  const resolved = path.resolve(raw);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Resolve targetPath through symlinks/junctions via its nearest existing ancestor. */
export function resolveRealPath(targetPath: any) {
  const resolved = path.resolve(targetPath);
  const tail: string[] = [];
  let cursor = resolved;

  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return resolved;
    }
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }

  try {
    const realBase = fs.realpathSync(cursor);
    return tail.length ? path.join(realBase, ...tail) : realBase;
  } catch {
    return resolved;
  }
}

function isInsideDir(targetPath: any, baseDir: any) {
  if (!baseDir) return false;
  const targetNorm = normalizeForCompare(resolveRealPath(targetPath));
  const baseNorm = normalizeForCompare(resolveRealPath(baseDir));
  return targetNorm === baseNorm || targetNorm.startsWith(`${baseNorm}${path.sep}`);
}

export function resolveCandidatePath(rawPath: any, rootDir: any, homeDir: any) {
  const trimmed = String(rawPath || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!trimmed) return '';
  if (trimmed === '~') return homeDir;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.resolve(homeDir, trimmed.slice(2));
  }
  const expanded = trimmed
    .replace(/^\$HOME(?=[\\/]|$)/i, homeDir)
    .replace(/^%USERPROFILE%(?=[\\/]|$)/i, homeDir);
  if (path.isAbsolute(expanded)) return path.resolve(expanded);
  return rootDir ? path.resolve(rootDir, expanded) : path.resolve(expanded);
}

function extractPatchPaths(patchText: any) {
  const paths: string[] = [];
  if (typeof patchText !== 'string') return paths;
  for (const match of patchText.matchAll(/^\*\*\*\s+(?:(?:Update|Add|Delete)\s+File|Move\s+to):\s+(.+)$/gm)) {
    const rawPath = match[1];
    if (rawPath) paths.push(rawPath.trim());
  }
  return paths;
}

/** Collect every plausible file path from tool arguments (camelCase and snake_case). */
export function extractToolPaths(args: any) {
  if (!args || typeof args !== 'object') return [] as string[];
  const candidates: any[] = [
    args.filePath,
    args.file_path,
    args.path,
    args.file,
    args.target,
    args.target_file,
    args.filename,
    args.notebook_path,
    ...extractPatchPaths(args.patchText ?? args.patch_text),
  ];
  // Bounded fallback: scan other string args for path-like values (skip shell command args).
  const pathArgKeys = new Set([
    'filePath',
    'file_path',
    'path',
    'file',
    'target',
    'target_file',
    'filename',
    'notebook_path',
  ]);
  const known = new Set([
    ...pathArgKeys,
    'patchText',
    'patch_text',
    'command',
    'cmd',
  ]);
  const looksLikePath = (v: string) => {
    if (v.length > 2048) return false;
    if (/^[a-zA-Z]:[\\/]/.test(v)) return true;
    if (v.startsWith('~') || /^\$(?:HOME|AI_TOWN_ROOT)|^%USERPROFILE%/i.test(v)) return true;
    if ((v.includes('/') || v.includes('\\')) && !/\s{2,}/.test(v)) return true;
    return false;
  };
  const walk = (obj: any, depth: number) => {
    if (depth > 2 || !obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (depth === 0 && known.has(k)) continue;
      if (typeof v === 'string' && (pathArgKeys.has(k) || looksLikePath(v))) candidates.push(v);
      else if (v && typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(args, 0);
  return [...new Set(candidates.filter((p: any) => typeof p === 'string' && p.trim().length > 0))] as string[];
}

/** Detect whether targetPath (lexically or after realpath/junction resolution) targets a secret. */
export function isSecretTargetPath(
  rawPath: any,
  { homeDir = os.homedir(), rootDir = '' }: { homeDir?: string; rootDir?: string } = {},
) {
  const cleaned = String(rawPath || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!cleaned) return false;

  const lexicalResolved = resolveCandidatePath(cleaned, rootDir, homeDir);
  const realResolved = lexicalResolved ? resolveRealPath(lexicalResolved) : '';

  for (const candidate of [cleaned, realResolved].filter(Boolean)) {
    const normalizedSlashes = candidate.replace(/\\/g, '/');
    const base = path.posix.basename(normalizedSlashes).toLowerCase();

    if (base === '.env' || (base.startsWith('.env.') && !ALLOWED_ENV_EXAMPLES.has(base))) {
      return '.env secret file';
    }
    if (base.endsWith('.pem') || base.endsWith('.key') || PRIVATE_KEY_NAMES.has(base)) {
      return 'private key file';
    }
    if (/^(?:~|\$HOME|%USERPROFILE%)\/\.ssh(?:\/|$)/i.test(normalizedSlashes)) {
      return '~/.ssh directory';
    }
  }

  if (lexicalResolved && isInsideDir(lexicalResolved, path.join(homeDir, '.ssh'))) {
    return '~/.ssh directory';
  }
  return false;
}

/** Return git checkout status for a target path (`worktree`, `primary`, or `none`). */
export function detectGitCheckoutKind(targetPath: any) {
  let cursor = resolveRealPath(targetPath);
  if (!fs.existsSync(cursor) || !fs.statSync(cursor).isDirectory()) {
    cursor = path.dirname(cursor);
  }
  while (cursor) {
    const dotGit = path.join(cursor, '.git');
    if (fs.existsSync(dotGit)) {
      try {
        const stat = fs.lstatSync(dotGit);
        if (stat.isFile()) return 'worktree';
        if (stat.isDirectory()) return 'primary';
      } catch {
        return 'none';
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return 'none';
}

function hasObviousShellWrite(cmd: any) {
  return /(?:^|\s)(?:>>?|tee\b|set-content\b|out-file\b|add-content\b|rm\b|del\b|remove-item\b|mv\b|cp\b|copy-item\b|move-item\b)/i.test(
    cmd,
  );
}

function isDangerousShellDelete(cmd: any, { homeDir, rootDir }: any) {
  const isRmRf =
    /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|-r\s+-f|-f\s+-r|--recursive\b[^\n]*--force\b)\s+([^\n;|&]+)/i.exec(
      cmd,
    );
  const isPsRemove =
    /\bremove-item\b[^\n;|&]*-recurse\b[^\n;|&]*-force\b|\bremove-item\b[^\n;|&]*-force\b[^\n;|&]*-recurse\b/i.test(
      cmd,
    );
  // Windows cmd: del/erase recursive+quiet/force, rd/rmdir recursive+quiet
  const isWinDelErase =
    /\b(?:del|erase)\b[^\n;|&]*\/[sS][^\n;|&]*\/[qQfF]|(\b(?:del|erase)\b[^\n;|&]*\/[qQfF][^\n;|&]*\/[sS])/i.test(
      cmd,
    );
  const isWinRd = /\b(?:rd|rmdir)\b[^\n;|&]*\/[sS][^\n;|&]*(?:\/[qQ])?/i.test(cmd) && /\/[sS]/i.test(cmd);
  if (!isRmRf && !isPsRemove && !isWinDelErase && !isWinRd) return false;

  const protectedTargets = [
    /(?:^|\s)(?:~|\$HOME|%USERPROFILE%|\$env:USERPROFILE)(?:[\\/]?)(?=$|\s|["'])/i,
    /(?:^|\s)(?:\$AI_TOWN_ROOT|%AI_TOWN_ROOT%|\$env:AI_TOWN_ROOT)(?:[\\/]?)(?=$|\s|["'])/i,
    /(?:^|\s)(?:\/|[A-Za-z]:[\\/]?)(?=$|\s|["'])/,
  ];
  if (protectedTargets.some((re: any) => re.test(cmd))) {
    return true;
  }
  for (const dir of [homeDir, rootDir].filter(Boolean)) {
    const escaped = path.resolve(dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`["']?${escaped}[\\\\/]?["']?(?=$|\\s)`, 'i').test(cmd)) {
      return true;
    }
  }
  return false;
}

const GIT_PREFIX = '\\bgit(?:\\s+(?:-C|-c|--git-dir|--work-tree)(?:=\\S+|\\s+\\S+))*\\s+';

/**
 * Strip inert text so destructive-command checks match executed commands, not quoted/heredoc content.
 * Bias: on unterminated quote/heredoc, return original command (keep blocking behavior).
 */
function stripInertText(cmd: string): string {
  let out = '';
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    const next = cmd[i + 1];

    // Line comment (best-effort; keeps # inside words/paths untouched by only matching whitespace-start).
    if (ch === '#' && (i === 0 || /\s/.test(cmd[i - 1]!))) {
      const nl = cmd.indexOf('\n', i);
      if (nl === -1) return out;
      out += ' ';
      i = nl - 1;
      continue;
    }

    // Heredoc body: <<'EOF' ... EOF, <<"EOF" ... EOF, <<-EOF ... EOF, <<EOF ... EOF
    if (ch === '<' && next === '<') {
      let j = i + 2;
      if (cmd[j] === '-') j++;
      while (j < cmd.length && /[ \t]/.test(cmd[j]!)) j++;
      let delim = '';
      let quotedDelim = false;
      if (cmd[j] === "'" || cmd[j] === '"') {
        quotedDelim = true;
        const quote = cmd[j]!;
        j++;
        const end = cmd.indexOf(quote, j);
        if (end === -1) return cmd;
        delim = cmd.slice(j, end);
        j = end + 1;
      } else {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(cmd.slice(j));
        if (!m) { out += ch; continue; }
        delim = m[0];
        j += delim.length;
      }
      const nl = cmd.indexOf('\n', j);
      if (nl === -1) return cmd; // unterminated heredoc
      const bodyStart = nl + 1;
      const lines = cmd.slice(bodyStart).split(/\n/);
      let pos = bodyStart;
      let found = false;
      for (let li = 0; li < lines.length; li++) {
        const line = lines[li]!;
        const check = quotedDelim ? line : line.replace(/^\t+/, '');
        if (check === delim) {
          found = true;
          i = pos + line.length; // continue after delimiter line
          break;
        }
        pos += line.length + 1;
      }
      if (!found) return cmd;
      out += ' ';
      continue;
    }

    // Single-quoted string: inert.
    if (ch === "'") {
      const end = cmd.indexOf("'", i + 1);
      if (end === -1) return cmd;
      out += "''";
      i = end;
      continue;
    }

    // Double-quoted string: strip inert text. Keep when it contains command substitution/backticks
    // (could execute) or when unterminated (bias: block). Exec payloads were already extracted.
    if (ch === '"') {
      let j = i + 1;
      let closed = false;
      let hasExec = false;
      while (j < cmd.length) {
        const c = cmd[j]!;
        if (c === '\\') { j += 2; continue; }
        if (c === '`' || (c === '$' && cmd[j + 1] === '(')) { hasExec = true; }
        if (c === '"') { closed = true; break; }
        j++;
      }
      if (!closed) return cmd; // unterminated: keep blocking behavior
      if (hasExec) {
        out += ch;
        continue;
      }
      out += '""';
      i = j;
      continue;
    }

    out += ch;
  }
  return out;
}

/** Cheap, unambiguous bypasses that would silently destroy uncommitted work. */
function findDestructiveGitCommand(cmd: string) {
  if (new RegExp(`${GIT_PREFIX}clean\\b[^\\n;|&]*(?:^|\\s)-[a-z]*f`, 'i').test(cmd)) {
    return 'git clean -f';
  }
  if (new RegExp(`${GIT_PREFIX}clean\\b[^\\n;|&]*(?:^|\\s)--force\\b`, 'i').test(cmd)) {
    return 'git clean --force';
  }
  if (
    new RegExp(`${GIT_PREFIX}branch\\b[^\\n;|&]*\\s-D(?=$|\\s)`).test(cmd) ||
    new RegExp(`${GIT_PREFIX}branch\\b[^\\n;|&]*\\s--delete\\b[^\\n;|&]*\\s--force\\b`, 'i').test(cmd) ||
    new RegExp(`${GIT_PREFIX}branch\\b[^\\n;|&]*\\s--force\\b[^\\n;|&]*--delete\\b`, 'i').test(cmd)
  ) {
    return 'git branch -D';
  }
  if (new RegExp(`${GIT_PREFIX}checkout\\b[^\\n;|&]*\\s--(?=$|\\s)`, 'i').test(cmd)) {
    return 'git checkout -- <paths>';
  }
  if (new RegExp(`${GIT_PREFIX}restore\\b`, 'i').test(cmd) && !/(?:\s--staged\b|\s-S(?=$|\s))/i.test(cmd)) {
    return 'git restore';
  }
  return '';
}

function extractExecutablePayloads(cmd: string): string[] {
  const payloads: string[] = [];
  const patterns = [
    /\b(?:bash|sh|zsh)\s+(?:-lc|-c)\s+("([^"\\]|\\.)*"|'[^']*'|[^\s;|&]+)/gi,
    /\b(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-NoProfile\s+)?(?:-Command|-c)\s+("([^"\\]|\\.)*"|'[^']*'|[^\s;|&]+)/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(cmd)) !== null) {
      let payload = m[1] ?? '';
      if ((payload.startsWith('"') && payload.endsWith('"')) || (payload.startsWith("'") && payload.endsWith("'"))) {
        payload = payload.slice(1, -1);
      }
      if (payload.trim()) payloads.push(payload);
    }
  }
  return payloads;
}

function checkShellCommand(command: any, ctx: any) {
  const cmd = String(command || '');
  if (!cmd.trim()) return;

  // Executed payloads (bash -c / sh -c / powershell -Command) must be checked as commands.
  for (const payload of extractExecutablePayloads(cmd)) {
    checkShellCommand(payload, ctx);
  }

  const scan = stripInertText(cmd);

  if (new RegExp(`${GIT_PREFIX}reset\\b[^\\n;|&]*--hard\\b`, 'i').test(scan)) {
    throw new Error('Blocked by ai-town guardrails: destructive command "git reset --hard" is prohibited.');
  }
  if (new RegExp(`${GIT_PREFIX}push\\b[^\\n;|&]*(?:\\s--force(?=$|\\s)|\\s-f(?=$|\\s))`, 'i').test(scan)) {
    throw new Error('Blocked by ai-town guardrails: destructive command "git push --force/-f" is prohibited.');
  }
  const destructiveGit = findDestructiveGitCommand(scan);
  if (destructiveGit) {
    throw new Error(
      `Blocked by ai-town guardrails: destructive command "${destructiveGit}" is prohibited (it discards uncommitted work).`,
    );
  }
  if (isDangerousShellDelete(scan, ctx)) {
    throw new Error(
      'Blocked by ai-town guardrails: destructive recursive deletion targeting home, ai-town root, or drive root is prohibited.',
    );
  }

  // Allow explicit .env.example / .env.sample / .env.template references while blocking real .env.
  const withoutAllowedEnv = scan.replace(/\.env\.(?:example|sample|template)\b/gi, '');
  if (/(?:^|[\s"'`\\/])\.env(?:\.[A-Za-z0-9_-]+)?(?=$|[\s"'`])/i.test(withoutAllowedEnv)) {
    throw new Error('Blocked by ai-town guardrails: shell access to .env files is prohibited.');
  }
  if (/(?:~|\$HOME|%USERPROFILE%|[A-Za-z]:)?[\\/]\.ssh(?:[\\/]|$|\s)/i.test(scan)) {
    throw new Error('Blocked by ai-town guardrails: shell access to ~/.ssh is prohibited.');
  }
  if (/(?:^|[\s"'`\\/])(?:id_rsa|id_ed25519|id_ecdsa|id_dsa|[^\s"'`]+\.(?:pem|key))(?=$|[\s"'`])/i.test(scan)) {
    throw new Error('Blocked by ai-town guardrails: shell access to private key files is prohibited.');
  }

  if (hasObviousShellWrite(scan)) {
    if (/[\\/]\.ai-town[\\/]preferences(?:[\\/]|$|\s)/i.test(cmd) || /[\\/]\.personal[\\/](?:preferences(?:[\\/]|$|\s)|profile\.md\b)/i.test(cmd)) {
      throw new Error('Blocked by ai-town guardrails: writes to personal preferences directory are prohibited.');
    }
    if (
      !hasMemoryWriteRole(ctx.role) &&
      /(?:^|[\s"'`\\/])memory[\\/](?:projects|town)(?:[\\/]|$)/i.test(cmd)
    ) {
      throw new Error(
        `Blocked by ai-town Memory Write-Gate: role "${ctx.role || 'unassigned'}" cannot write inside memory/projects/ or memory/town/ (requires master or ops).`,
      );
    }
  }
  if (/\b(?:Set-Content|Out-File|Add-Content)\b/i.test(cmd)) {
    throw new Error(
      'Blocked by ai-town guardrails: use native edit/write tools instead of PowerShell Set-Content/Out-File/Add-Content.',
    );
  }
}

export interface ToolExecuteBeforeInput {
  tool?: any;
  args?: any;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  rootDir?: string;
  userPrefsDir?: string;
  role?: any;
  /** Optional working directory of the harness session. When provided and outside rootDir with no active town task, guardrails short-circuit as out-of-town. */
  cwd?: string;
  /** Pane id (e.g. t113) used to resolve the active task from work/board.json. Defaults to env HC_TERMINAL_ID. */
  pane?: string;
  /** Optional pre-resolved active task. When absent it is resolved from work/board.json using pane. */
  currentTask?: ActiveTask | null;
  /** Optional non-blocking warning sink (e.g. memory search missing a project filter). */
  onWarn?: (message: string) => void;
}

export interface ActiveTask {
  id: string;
  project: string;
  kind: string;
  scope: string[];
  state: string;
  owner: string;
  repo?: string;
  worktree?: string;
}

/**
 * Resolve whether worktree isolation is required. Opt-in via AI_TOWN_WORKTREE_REQUIRED=1;
 * default off so builders can work directly on a branch in the main repo.
 */
export function isWorktreeRequired(role: any, env: NodeJS.ProcessEnv = process.env) {
  if (env?.AI_TOWN_WORKTREE_REQUIRED === '1') {
    return parseRoleList(role).some((r) => WORKTREE_REQUIRED_ROLES.has(r));
  }
  return false;
}

/**
 * Return true when the session is inside AI Town (cwd inside rootDir), running an
 * active Herdr task (resolved from work/board.json or AI_TOWN_TASK_ID), or when
 * cwd is omitted (legacy/direct API calls).
 */
export function isTownSessionContext({
  cwd = '',
  rootDir = '',
  pane = '',
  env = process.env,
  currentTask = undefined,
}: {
  cwd?: string | undefined;
  rootDir?: string | undefined;
  pane?: string | undefined;
  env?: NodeJS.ProcessEnv;
  currentTask?: ActiveTask | null | undefined;
} = {}): boolean {
  const trimmedCwd = String(cwd || '').trim();
  if (!trimmedCwd) return true;
  if (String(env?.AI_TOWN_TASK_ID || '').trim()) return true;
  const resolvedRoot = String(rootDir || '').trim();
  if (resolvedRoot && isInsideDir(resolveRealPath(trimmedCwd), resolveRealPath(resolvedRoot))) {
    return true;
  }
  const active = currentTask !== undefined ? currentTask : resolveCurrentTask(resolvedRoot, String(pane || '').trim());
  return active !== null;
}

/** Enforce secret confinement, junction containment, destructive shell guard, Memory Write-Gate, and worktree check, plus active-task scope/memory/graphify rules. */
export function checkToolExecuteBefore({
  tool,
  args = {},
  env = process.env,
  homeDir = os.homedir(),
  rootDir = env.AI_TOWN_ROOT || '',
  userPrefsDir = env.AI_TOWN_USER_DIR || path.join(homeDir, '.ai-town'),
  role = '',
  cwd = '',
  pane = env.HC_TERMINAL_ID || '',
  currentTask: optCurrentTask = null,
  onWarn,
}: ToolExecuteBeforeInput = {}) {
  const toolName = String(tool || '').trim().toLowerCase();
  const normalizedRole = resolveSessionRole({ rootDir, env, explicitRole: role });
  // Roleless sessions are unbound: no town guardrails are enforced.
  if (!normalizedRole) return { allowed: true };
  const paneId = String(pane || '').trim();
  const currentTask = optCurrentTask ?? resolveCurrentTask(rootDir, paneId);
  if (!isTownSessionContext({ cwd, rootDir, pane: paneId, env, currentTask })) {
    return { allowed: true };
  }

  if (SHELL_TOOLS.has(toolName)) {
    checkShellCommand(args.command ?? args.cmd ?? '', {
      homeDir,
      rootDir,
      userPrefsDir,
      role: normalizedRole,
    });
    if (currentTask && currentTask.kind !== 'graph-refresh' && /graphify\s+update/i.test(String(args.command ?? args.cmd ?? ''))) {
      throw new Error(`Blocked by ai-town guardrails: graphify update is only allowed for graph-refresh tasks while ${currentTask.id} is active.`);
    }
    return { allowed: true };
  }

  const isRead = FILE_READ_TOOLS.has(toolName);
  const isWrite = FILE_WRITE_TOOLS.has(toolName);
  if (!isRead && !isWrite) {
    if (currentTask) {
      const memStoreBlock = checkMemoryStoreBlock(toolName, args, currentTask);
      if (memStoreBlock) throw new Error(memStoreBlock);
      checkMemorySearchWarn(toolName, args, currentTask, onWarn ?? console.error);
    }
    return { allowed: true };
  }

  const paths = extractToolPaths(args);
  const prefsDir = path.resolve(userPrefsDir, 'preferences');
  const profileFile = path.resolve(userPrefsDir, 'profile.md');
  const projectMemoryDir = rootDir ? path.resolve(rootDir, 'memory', 'projects') : '';
  const townMemoryDir = rootDir ? path.resolve(rootDir, 'memory', 'town') : '';
  const memoryDbDir = rootDir ? path.resolve(rootDir, 'memory', 'agent-memory-db') : '';
  const reportsDir = rootDir ? path.resolve(rootDir, 'temp', 'reports') : '';
  const tempRootDir = rootDir ? path.resolve(rootDir, 'temp') : '';
  const worktreeRequired = isWorktreeRequired(normalizedRole, env);

  for (const rawPath of paths) {
    const secretHit = isSecretTargetPath(rawPath, { homeDir, rootDir });
    if (secretHit) {
      throw new Error(`Blocked by ai-town guardrails: ${toolName} access to ${secretHit} ("${rawPath}") is prohibited.`);
    }

    const resolved = resolveCandidatePath(rawPath, rootDir, homeDir);

    if (isWrite && currentTask) {
      const scopeBlock = checkScopeWriteBlock(resolved, rawPath, rootDir, currentTask);
      if (scopeBlock) throw new Error(scopeBlock);
    }
    if (isRead && currentTask && resolved) {
      const g4Hit = crossProjectReadHit(resolved, rootDir, currentTask.project);
      if (g4Hit) {
        throw new Error(`Blocked by ai-town guardrails: G4 cross-project read into ${g4Hit} ("${rawPath}") while task ${currentTask.id} is active.`);
      }
    }

    if (isWrite) {
      if (resolved && (isInsideDir(resolved, prefsDir) || normalizeForCompare(resolved) === normalizeForCompare(profileFile))) {
        throw new Error(
          `Blocked by ai-town guardrails: ${toolName} cannot modify read-only preferences ("${rawPath}").`,
        );
      }
      if (projectMemoryDir && resolved && isInsideDir(resolved, projectMemoryDir) && !hasMemoryWriteRole(normalizedRole)) {
        throw new Error(
          `Blocked by ai-town Memory Write-Gate: role "${normalizedRole || 'unassigned'}" cannot write to memory/projects/ ("${rawPath}"). Only master or ops may write.`,
        );
      }
      if (townMemoryDir && resolved && isInsideDir(resolved, townMemoryDir) && !hasMemoryWriteRole(normalizedRole)) {
        throw new Error(
          `Blocked by ai-town Memory Write-Gate: role "${normalizedRole || 'unassigned'}" cannot write to memory/town/ ("${rawPath}"). Only master or ops may write.`,
        );
      }
      if (memoryDbDir && resolved && isInsideDir(resolved, memoryDbDir) && !hasMemoryWriteRole(normalizedRole)) {
        throw new Error(
          `Blocked by ai-town Memory Write-Gate: role "${normalizedRole || 'unassigned'}" cannot write to memory/agent-memory-db/ ("${rawPath}"). Only master or ops may write.`,
        );
      }
      const tempBlock = checkTempRootWriteBlock(resolved, rawPath, tempRootDir);
      if (tempBlock) throw new Error(tempBlock);
      if (
        worktreeRequired &&
        resolved &&
        !hasMemoryWriteRole(normalizedRole) &&
        !(reportsDir && isInsideDir(resolved, reportsDir))
      ) {
        const checkoutKind = detectGitCheckoutKind(resolved);
        if (checkoutKind === 'primary') {
          throw new Error(
            `Blocked by ai-town Single-Writer Rule: builder/co-lead writes ("${rawPath}") must run inside a separate git worktree (set AI_TOWN_WORKTREE_REQUIRED=0 to opt out).`,
          );
        }
      }
    }
  }

  return { allowed: true };
}

/** Resolve the active task (claimed|in_progress) whose owner matches pane id. Null when none exists. */
export function resolveCurrentTask(rootDir: string, paneId: string): ActiveTask | null {
  if (!rootDir || !paneId) return null;
  const rows = readBoardJson(rootDir);
  for (const row of rows) {
    const state = String(row?.state ?? '');
    if (state !== 'claimed' && state !== 'in_progress') continue;
    if (!ownerMatchesPane(String(row?.owner ?? ''), paneId)) continue;
    const id = String(row?.id ?? '');
    let scope = Array.isArray(row?.scope) ? row.scope.map((glob) => normalizeScopeEntry(glob)) : [];
    let repo = typeof row?.repo === 'string' ? row.repo : '';
    let worktree = typeof row?.worktree === 'string' ? row.worktree : '';
    const taskMdPath = id ? path.join(rootDir, 'work', id, 'task.md') : '';
    if (taskMdPath && fs.existsSync(taskMdPath)) {
      try {
        const fm = readMarkdownDoc(taskMdPath).frontmatter;
        if (scope.length === 0 && Array.isArray(fm?.scope)) {
          scope = fm.scope.map((glob) => normalizeScopeEntry(glob));
        }
        if (!repo && typeof fm?.repo === 'string') {
          repo = fm.repo;
        }
        if (!worktree && typeof fm?.worktree === 'string') {
          worktree = fm.worktree;
        }
      } catch {
        // Keep board row values if task.md cannot be parsed.
      }
    }
    return {
      id,
      project: String(row?.project ?? ''),
      kind: String(row?.kind ?? ''),
      scope,
      state,
      owner: String(row?.owner ?? ''),
      ...(repo ? { repo } : {}),
      ...(worktree ? { worktree } : {}),
    };
  }
  return null;
}

function readBoardJson(rootDir: string): ActiveTask[] {
  try {
    const raw = fs.readFileSync(path.join(rootDir, 'work', 'board.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row) => row && typeof row === 'object')
      .map((row) => row as Partial<ActiveTask>)
      .filter((row): row is ActiveTask => typeof row.id === 'string')
      .map((row) => ({
        id: row.id,
        project: String(row.project ?? ''),
        kind: String(row.kind ?? ''),
        scope: Array.isArray(row.scope) ? row.scope.map((glob) => normalizeScopeEntry(glob)) : [],
        state: String(row.state ?? ''),
        owner: String(row.owner ?? ''),
        ...(typeof row.repo === 'string' && row.repo ? { repo: row.repo } : {}),
        ...(typeof row.worktree === 'string' && row.worktree ? { worktree: row.worktree } : {}),
      }));
  } catch {
    return [];
  }
}

function ownerMatchesPane(owner: string, paneId: string): boolean {
  if (!owner || !paneId) return false;
  if (owner === paneId) return true;
  // owner format: <harness>@<pane>#<session>
  return new RegExp(`@${escapeRegExp(paneId)}#`).test(owner);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeScopeEntry(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const keys = Object.keys(entry as Record<string, unknown>);
    if (keys.length === 1) {
      const cleanKey = keys[0]!.replace(/^["']|["']$/g, '');
      const val = (entry as Record<string, unknown>)[keys[0]!];
      if (/^[A-Za-z]$/.test(cleanKey) && typeof val === 'string' && (val.startsWith('/') || val.startsWith('\\'))) {
        return `${cleanKey}:${val}`;
      }
    }
  }
  return String(entry);
}

function resolveTaskDirs(rootDir: string, currentTask: ActiveTask): { work: string; temp: string } {
  return {
    work: path.resolve(rootDir, 'work', currentTask.id),
    temp: currentTask.project ? path.resolve(rootDir, 'temp', currentTask.project) : path.resolve(rootDir, 'temp'),
  };
}

function checkScopeWriteBlock(resolved: string | null, rawPath: string, rootDir: string, currentTask: ActiveTask): string | null {
  if (!resolved) return null;
  const allowed: string[] = [];
  if (rootDir && currentTask.id) allowed.push(path.resolve(rootDir, 'work', currentTask.id));
  if (rootDir && currentTask.project) allowed.push(path.resolve(rootDir, 'temp', currentTask.project));
  const inAllowed = allowed.some((base) => isInsideDir(resolved, base));
  if (inAllowed) return null;

  const resolvedReal = resolveRealPath(resolved);
  const resolvedNorm = normalizeRepoPath(resolvedReal);
  const baseCandidates = [currentTask.worktree, currentTask.repo, rootDir].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  );
  const matchedBase = baseCandidates.find((base) => isInsideDir(resolved, base));
  const rel = matchedBase ? normalizeRepoPath(path.relative(resolveRealPath(matchedBase), resolvedReal)) : null;

  const regexFlags = process.platform === 'win32' ? 'i' : '';
  const inScope = currentTask.scope.some((rawGlob) => {
    const glob = normalizeScopeEntry(rawGlob).trim();
    if (!glob) return false;
    if (path.isAbsolute(glob) || /^[A-Za-z]:[\\/]/.test(glob)) {
      if (/[*?]/.test(glob)) {
        return globToRegex(normalizeRepoPath(glob), regexFlags).test(resolvedNorm);
      }
      return isInsideDir(resolvedReal, glob);
    }
    return rel !== null && globToRegex(normalizeRepoPath(glob), regexFlags).test(rel);
  });
  if (inScope) return null;
  const { work, temp } = resolveTaskDirs(rootDir, currentTask);
  return `Blocked by ai-town guardrails: write outside task scope ${JSON.stringify(currentTask.scope)} ("${rawPath}"). Allowed: ${work}/, ${temp}/, or any scope glob.`;
}

const SYSTEM_TEMP_DIRS = new Set([
  'tasks',
  'reports',
  'plans',
  'responses',
  'verify',
  'guard',
  'help',
  'town',
  'checkpoints',
  'logs',
  'scratch',
]);

/** Known system files that may live directly at the temp root and must never be blocked or expired. */
const TEMP_ROOT_SYSTEM_FILES = new Set([
  'events.jsonl',
  'manifest.system.json',
  'device-status.json',
  'spawn-ledger.json',
  'doctor-output.json',
  'context-manifest.json',
  'town-state.json',
]);

/**
 * Block raw writes directly at 	emp/<file> (depth 1 under temp/), while allowing
 * known system files, 	emp/guard/*, and anything deeper (	emp/<project>/<type>/...,
 * legacy 	emp/{reports,tasks,plans,responses}/...). Deeper-path restrictions are
 * handled by the active-task scope guard.
 */
function checkTempRootWriteBlock(resolved: string | null, rawPath: string, tempRoot: string): string | null {
  if (!resolved || !tempRoot) return null;
  if (!isInsideDir(resolved, tempRoot)) return null;
  const rel = normalizeRepoPath(path.relative(tempRoot, resolved));
  const parts = rel.split(/[\\/]/);
  if (parts.length === 1) {
    const name = parts[0] ?? '';
    if (TEMP_ROOT_SYSTEM_FILES.has(name) || name === 'guard') return null;
    return `Blocked by ai-town guardrails: raw writes to the temp root ("${rawPath}") are prohibited. Use temp/<project>/<type>/... or a known system file.`;
  }
  return null;
}
function crossProjectReadHit(resolved: string, rootDir: string, currentProject: string): string | null {
  if (!rootDir) return null;
  for (const relDir of ['temp', path.join('memory', 'projects')]) {
    const base = path.resolve(rootDir, relDir);
    let entries: string[];
    try {
      entries = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      continue;
    }
    const isTemp = relDir === 'temp';
    for (const proj of entries) {
      if (!proj || proj === currentProject) continue;
      if (isTemp && SYSTEM_TEMP_DIRS.has(proj)) continue;
      if (!isTemp && proj === '_example') continue;
      const projBase = path.resolve(base, proj);
      if (isInsideDir(resolved, projBase)) return `${relDir.replace(/\\/g, '/')}/${proj}/`;
    }
  }
  return null;
}

function memoryToolName(toolName: string): string {
  return toolName.replace(/^mcp__agent[-_]memory__/, '');
}

function checkMemoryStoreBlock(toolName: string, args: any, currentTask: ActiveTask): string | null {
  const name = memoryToolName(toolName);
  if (name !== 'memory_store' && name !== 'store') return null;
  const tags = normalizeTags(args?.tags ?? args?.tag ?? []);
  const hasProjectTag = tags.some((t) => t === `project:${currentTask.project}`);
  const hasScopeTown = tags.includes('scope:town');
  if (hasProjectTag || hasScopeTown) return null;
  const projTag = currentTask.project ? `project:${currentTask.project}` : '';
  return `Blocked by ai-town guardrails: memory_store requires tag ${projTag ? projTag + ' or ' : ''}scope:town while task ${currentTask.id} is active.`;
}

function checkMemorySearchWarn(toolName: string, args: any, currentTask: ActiveTask, onWarn: (message: string) => void): void {
  const name = memoryToolName(toolName);
  if (name !== 'memory_search' && name !== 'memory_recall' && name !== 'memory_query' && name !== 'search' && name !== 'recall') return;
  const tags = normalizeTags(args?.tags ?? args?.tag ?? []);
  const hasProject = tags.some((t) => t.startsWith('project:'));
  if (hasProject) return;
  onWarn(`[ai-town guard] warn: memory search/recall without project filter while task ${currentTask.id} is active; prefer tag project:${currentTask.project}.`);
}

function normalizeTags(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return raw.map((t) => String(t ?? '')).filter(Boolean);
}

/** Redact common private keys, bearer tokens, and vendor API keys from tool output. */
export function redactSecrets(text: any) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|rk|pk)-(?:proj-|live-|test-|ant-[A-Za-z0-9-]+-)?[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED]')
    .replace(/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]')
    .replace(/(aws_secret_access_key\s*[:=]\s*['"]?)[A-Za-z0-9/+=]{20,}(['"]?)/gi, '$1[REDACTED]$2');
}

/** True when text contains at least one pattern that redactSecrets would rewrite. */
export function containsSecrets(text: any) {
  return typeof text === 'string' && text.length > 0 && redactSecrets(text) !== text;
}

function recordTaskBriefsFromText(text: any, state: any) {
  if (typeof text !== 'string' || !text) return;
  for (const match of text.matchAll(TASK_BRIEF_RE)) {
    const brief = match[1];
    if (brief) state.taskBriefs.add(brief);
  }
}

/** Redact a v2 tool result and track modified files + temp/tasks briefs for compaction. */
export function applyToolExecuteAfter(event: any = {}, state: any = { modifiedFiles: new Set(), taskBriefs: new Set() }) {
  if (!resolveSessionRole({ rootDir: String(state?.rootDir || process.env.AI_TOWN_ROOT || '').trim() })) {
    return event;
  }
  const toolName = String(event.tool || '')
    .trim()
    .toLowerCase();
  const args = event.input ?? {};

  if (event.status === 'completed' && event.result && typeof event.result === 'object') {
    for (const key of ['content', 'output']) {
      if (typeof event.result[key] === 'string') {
        event.result[key] = redactSecrets(event.result[key]);
        recordTaskBriefsFromText(event.result[key], state);
      }
    }
  }

  for (const p of extractToolPaths(args)) {
    if (FILE_WRITE_TOOLS.has(toolName)) {
      state.modifiedFiles.add(p);
    }
    recordTaskBriefsFromText(p, state);
  }

  if (typeof args.command === 'string') {
    recordTaskBriefsFromText(args.command, state);
  }

  return event;
}

/** Extract concise titles of the most recent town learnings for turn-0 boot injection. */
export function readRecentTownLearnings(rootDir: string, limit = 3): string[] {
  if (!rootDir || limit <= 0) return [];
  const learningsPath = path.join(rootDir, 'memory', 'town', 'LEARNINGS.md');
  if (!fs.existsSync(learningsPath)) return [];
  try {
    const lines = fs.readFileSync(learningsPath, 'utf8').split(/\r?\n/);
    const titles: string[] = [];
    for (const line of lines) {
      const m = line.match(/^- \*\*([^*]+)\*\*/);
      if (m?.[1]) {
        const clean = m[1].trim();
        titles.push(clean.length > 100 ? `${clean.slice(0, 97)}...` : clean);
      }
    }
    return titles.slice(-limit);
  } catch {
    return [];
  }
}

/** Read live Herdr panes and configured harness roles for turn-0 peer awareness. */
export function readHerdrTeamLines(rootDir: string): string[] {
  const out: string[] = [];
  if (process.env.AI_TOWN_SKIP_HC_PROBE !== '1') {
    try {
      const res = spawnSync('hc', ['ls', '--json'], { timeout: 1000, encoding: 'utf8', windowsHide: true });
      if (res.status === 0 && res.stdout) {
        const parsed = JSON.parse(res.stdout);
        const terms = Array.isArray(parsed?.terminals) ? parsed.terminals : [];
        const peers = terms
          .filter((t: any) => t?.address && t?.agent && !/pwsh\.exe|cmd\.exe|powershell\.exe/i.test(String(t.agent)))
          .map((t: any) => `${t.address}(${t.name || path.basename(String(t.agent))}:${t.status || t.state || 'live'})`);
        if (peers.length) out.push(`Live Herdr panes: ${peers.join(' | ')}`);
      }
    } catch {
      // Fail open if hc is missing or pipe is denied in sandbox.
    }
  }
  return out;
}

const ROLE_SKILLS: Record<string, string[]> = {
  master: ['token-economy', 'town-auto', 'herdr-master', 'town-dispatch', 'multi-agent-fanout', 'graphify', 'self-learning', 'code-review', 'council', 'red-team', 'root-cause-analysis', 'asd-ste100'],
  builder: ['token-economy', 'graphify', 'code-review', 'root-cause-analysis', 'asd-ste100', 'tdd'],
  scout: ['token-economy', 'graphify', 'scout-quickstart', 'code-review', 'root-cause-analysis', 'asd-ste100'],
  reviewer: ['token-economy', 'graphify', 'scout-quickstart', 'code-review', 'red-team', 'root-cause-analysis', 'asd-ste100'],
  ops: ['token-economy', 'self-learning', 'graphify', 'town-dispatch', 'herdr-master', 'asd-ste100'],
  'co-lead': ['token-economy', 'graphify', 'code-review', 'root-cause-analysis', 'asd-ste100', 'tdd'],
};

function skillsForRole(roleLabel: string): string[] {
  const roles = roleLabel.split(/[\s,+]+/).map((r) => r.trim().toLowerCase()).filter(Boolean);
  if (roles.length === 0) return ['token-economy', 'graphify', 'town-auto', 'herdr-master', 'self-learning'];
  const out = new Set<string>(['token-economy']);
  for (const r of roles) for (const s of (ROLE_SKILLS[r] ?? ['token-economy', 'graphify'])) out.add(s);
  return [...out];
}

/** Build concise boot checklist lines injected when a session has an assigned role. */
export function readTownBootLines(rootDir: string, role = ''): string[] {
  const roleLabel = String(role || '').trim();
  const roles = roleLabel.split(/[\s,+]+/).filter((r) => r && TOWN_ROLES.includes(r as any));
  if (roles.length === 0) return [];
  const lines = [
    `[ai-town boot] Role: ${roles.join(',')} | Style: caveman ultra`,
    `Boot: follow town/BOOT.md. Role card: ${roles.map((r) => `town/roles/${r}.md`).join(', ')}, then town/MISTAKES.md. Rules: town/RULES.md.`,
  ];
  const catalog = readSkillCatalog(rootDir).map((entry) => entry.name);
  const allowed = new Set(skillsForRole(roleLabel));
  const known = new Set(Object.values(ROLE_SKILLS).flat());
  const skills = catalog.filter((name) => allowed.has(name) || !known.has(name));
  if (skills.length) lines.push(`Skills (load matches only, max 3; token-economy always): ${skills.join(', ')}`);
  lines.push(...readHerdrTeamLines(rootDir));
  const recent = readRecentTownLearnings(rootDir, 3);
  if (recent.length) lines.push(`Recent town learnings: ${recent.join(' | ')}`);
  lines.push(...readTownCompactionLines(rootDir));
  return lines;
}

export function readTownCompactionLines(rootDir: string): string[] {
  if (!rootDir) return [];
  const statePath = path.join(rootDir, 'temp', 'town-state.json');
  if (!fs.existsSync(statePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const tasks = parsed?.tasks && typeof parsed.tasks === 'object' ? Object.values(parsed.tasks) : [];
    const active = tasks.filter((t: any) => t?.status === 'running' || t?.status === 'assist_requested');
    if (active.length === 0) return [];
    const running = active.filter((t: any) => t.status === 'running').map((t: any) => `${t.id}(${t.role}/${t.harness})`);
    const assist = active
      .filter((t: any) => t.status === 'assist_requested')
      .map((t: any) => `${t.id}:${t.lastAssistReason || 'assist'}`);
    const out: string[] = [];
    if (running.length) out.push(`Active town tasks: ${running.slice(-8).join(', ')}`);
    if (assist.length) out.push(`ASSIST blockers: ${assist.slice(-5).join('; ')}`);
    return out;
  } catch {
    return [];
  }
}

/** Inject active task briefs, modified files, and town-state tasks into v2 compaction context. */
export function applyCompactionContext(
  event: any = {},
  state: any = { modifiedFiles: new Set(), taskBriefs: new Set() },
) {
  const rootDir = String(state?.rootDir || process.env.AI_TOWN_ROOT || '').trim();
  if (!resolveSessionRole({ rootDir })) return event;
  const townLines = readTownCompactionLines(rootDir);
  const hasFiles = Boolean(state?.modifiedFiles?.size);
  const hasBriefs = Boolean(state?.taskBriefs?.size);
  if (!hasFiles && !hasBriefs && townLines.length === 0) {
    return event;
  }
  if (!Array.isArray(event.system)) {
    event.system = [];
  }

  const lines = ['[ai-town session recovery]'];
  if (hasBriefs) {
    lines.push(`Active task briefs: ${[...state.taskBriefs].slice(-5).join(', ')}`);
  }
  if (hasFiles) {
    lines.push(`Modified files: ${[...state.modifiedFiles].slice(-20).join(', ')}`);
  }
  lines.push(...townLines);
  event.system.push({ type: 'text', text: lines.join('\n') });
  return event;
}

export interface SkillIndexEntry {
  name: string;
  description: string;
  path: string;
}

/** Extract a YAML front-matter description, including folded/literal block scalars. */
function extractDescription(head: string): string {
  const lines = head.split(/\r?\n/);
  const idx = lines.findIndex((line) => /^description:\s*/.test(line));
  if (idx === -1) return '';
  const inlineLine = lines[idx];
  if (!inlineLine) return '';
  const inline = inlineLine.replace(/^description:\s*/, '').trim();
  if (!inline) return '';
  const block = inline.match(/^([|>]-{0,1})\s*$/);
  if (!block) return inline.replace(/^["']|["']$/g, '');

  const folded = block[1]?.startsWith('>');
  const parts: string[] = [];
  for (let i = idx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) break;
    if (line.trim() === '') continue;
    if (/^\S/.test(line)) break;
    parts.push(line.trim());
  }
  return folded ? parts.join(' ') : parts.join('\n');
}

/**
 * Build a compact skill index from skills/SKILL.md front-matter.
 * Borrowed from Hermes prompt_builder pattern: 60-char description truncation.
 * Returns name + truncated description; never reads full SKILL.md bodies.
 */
export function readSkillIndex(rootDir: string, maxDescChars = 60): SkillIndexEntry[] {
  if (!rootDir) return [];
  const skillsDir = path.join(rootDir, 'skills');
  if (!fs.existsSync(skillsDir)) return [];
  const entries: SkillIndexEntry[] = [];
  let dirs: string[];
  try {
    dirs = fs.readdirSync(skillsDir);
  } catch {
    return [];
  }
  for (const name of dirs) {
    const skillFile = path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) continue;
    let desc = '';
    try {
      // Read only the first 512 bytes — enough for front-matter, never the full body.
      const fd = fs.openSync(skillFile, 'r');
      const buf = Buffer.alloc(512);
      const bytesRead = fs.readSync(fd, buf, 0, 512, 0);
      fs.closeSync(fd);
      const head = buf.subarray(0, bytesRead).toString('utf8');
      desc = extractDescription(head);
    } catch {
      // Skip unreadable file; don't surface partial entries.
      continue;
    }
    if (desc.length > maxDescChars) {
      desc = desc.slice(0, maxDescChars - 1) + '…';
    }
    if (!desc) continue;
    entries.push({ name, description: desc, path: skillFile });
  }
  return entries;
}

/**
 * Build a boot catalog from shared skills and EGM skills.
 * Reads only front-matter (first 512 bytes); never skill bodies.
 */
export function readSkillCatalog(rootDir: string, maxDescChars = 90): SkillIndexEntry[] {
  if (!rootDir) return [];
  const dirs = [
    path.join(rootDir, 'skills'),
    path.join(rootDir, 'plugins', 'egm', 'skills'),
  ].filter((dir) => fs.existsSync(dir));
  const entries: SkillIndexEntry[] = [];
  for (const dir of dirs) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const skillFile = path.join(dir, name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      let desc = '';
      try {
        const fd = fs.openSync(skillFile, 'r');
        const buf = Buffer.alloc(2048);
        const bytesRead = fs.readSync(fd, buf, 0, 2048, 0);
        fs.closeSync(fd);
        const head = buf.subarray(0, bytesRead).toString('utf8');
        desc = extractDescription(head);
      } catch {
        continue;
      }
      if (!desc) continue;
      if (desc.length > maxDescChars) desc = desc.slice(0, maxDescChars - 1) + '…';
      entries.push({ name, description: desc, path: skillFile });
    }
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}
