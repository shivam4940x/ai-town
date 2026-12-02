import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Rendered by scripts/sync-configs.ts when synced to ~/.config/opencode/plugins/.
// Unrendered placeholders stay inert during direct unit testing.
const DEFAULT_AI_TOWN_ROOT = '{{AI_TOWN_ROOT}}';
const DEFAULT_USER_PREFS_DIR = '{{AI_TOWN_USER_DIR}}';
const DEFAULT_OPENCODE_ROLE = '{{OPENCODE_ROLE}}';

const FILE_READ_TOOLS = new Set(['read', 'view']);
const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multiedit', 'patch']);
const SHELL_TOOLS = new Set(['bash', 'shell', 'run_command', 'terminal']);
const ALLOWED_MEMORY_ROLES = new Set(['master', 'coordinator', 'lead', 'ops']);
const ALLOWED_ENV_EXAMPLES = new Set(['.env.example', '.env.sample', '.env.template']);
const PRIVATE_KEY_NAMES = new Set(['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa']);

const TASK_BRIEF_RE = /(?:^|[\s"'`])([^\s"'`]*temp[\\/]tasks[\\/][^\s"'`]+\.md)/gi;

function untemplated(val: any) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || (trimmed.startsWith('{{') && trimmed.endsWith('}}'))) return '';
  return trimmed;
}

function normalizeForCompare(targetPath: any) {
  const resolved = path.resolve(String(targetPath));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Resolve targetPath through symlinks/junctions via its nearest existing ancestor. */
export function resolveRealPath(targetPath: any) {
  const resolved = path.resolve(targetPath);
  const tail = [];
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

function resolveCandidatePath(rawPath: any, rootDir: any, homeDir: any) {
  const trimmed = String(rawPath || '').trim().replace(/^["']|["']$/g, '');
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
  for (const match of patchText.matchAll(/^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+(.+)$/gm)) {
    const rawPath = match[1];
    if (rawPath) paths.push(rawPath.trim());
  }
  return paths;
}

function extractToolPaths(args: any) {
  if (!args || typeof args !== 'object') return [];
  const candidates: any[] = [
    args.filePath,
    args.path,
    args.file,
    args.target,
    args.filename,
    ...extractPatchPaths(args.patchText),
  ];
  // Bounded fallback: scan other string args for path-like values (skip shell command args).
  const known = new Set(['filePath', 'path', 'file', 'target', 'filename', 'patchText', 'command', 'cmd']);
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
      if (typeof v === 'string' && looksLikePath(v)) candidates.push(v);
      else if (v && typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(args, 0);
  return [...new Set(candidates.filter((p: any) => typeof p === 'string' && p.trim().length > 0))];
}

/** Detect whether targetPath (lexically or after realpath/junction resolution) targets a secret. */
export function isSecretTargetPath(
  rawPath: any,
  { homeDir = os.homedir(), rootDir = '' }: { homeDir?: string; rootDir?: string } = {},
) {
  const cleaned = String(rawPath || '').trim().replace(/^["']|["']$/g, '');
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
  const isRmRf = /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|--recursive\b[^\n]*--force\b)\s+([^\n;|&]+)/i.exec(
    cmd,
  );
  const isPsRemove = /\bremove-item\b[^\n;|&]*-recurse\b[^\n;|&]*-force\b|\bremove-item\b[^\n;|&]*-force\b[^\n;|&]*-recurse\b/i.test(
    cmd,
  );
  // Windows cmd: del/erase recursive+quiet/force, rd/rmdir recursive+quiet
  const isWinDelErase = /\b(?:del|erase)\b[^\n;|&]*\/[sS][^\n;|&]*\/[qQfF]|(\b(?:del|erase)\b[^\n;|&]*\/[qQfF][^\n;|&]*\/[sS])/i.test(cmd);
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

function checkShellCommand(command: any, ctx: any) {
  const cmd = String(command || '');
  if (!cmd.trim()) return;

  if (/\bgit\s+reset\b[^\n;|&]*--hard\b/i.test(cmd)) {
    throw new Error('Blocked by ai-town guardrails: destructive command "git reset --hard" is prohibited.');
  }
  if (/\bgit\s+push\b[^\n;|&]*(?:\s--force(?=$|\s)|\s-f(?=$|\s))/i.test(cmd)) {
    throw new Error('Blocked by ai-town guardrails: destructive command "git push --force/-f" is prohibited.');
  }
  if (isDangerousShellDelete(cmd, ctx)) {
    throw new Error(
      'Blocked by ai-town guardrails: destructive recursive deletion targeting home, ai-town root, or drive root is prohibited.',
    );
  }

  // Allow explicit .env.example / .env.sample / .env.template references while blocking real .env.
  const withoutAllowedEnv = cmd.replace(/\.env\.(?:example|sample|template)\b/gi, '');
  if (/(?:^|[\s"'`\\/])\.env(?:\.[A-Za-z0-9_-]+)?(?=$|[\s"'`])/i.test(withoutAllowedEnv)) {
    throw new Error('Blocked by ai-town guardrails: shell access to .env files is prohibited.');
  }
  if (/(?:~|\$HOME|%USERPROFILE%|[A-Za-z]:)?[\\/]\.ssh(?:[\\/]|$|\s)/i.test(cmd)) {
    throw new Error('Blocked by ai-town guardrails: shell access to ~/.ssh is prohibited.');
  }
  if (/(?:^|[\s"'`\\/])(?:id_rsa|id_ed25519|id_ecdsa|id_dsa|[^\s"'`]+\.(?:pem|key))(?=$|[\s"'`])/i.test(cmd)) {
    throw new Error('Blocked by ai-town guardrails: shell access to private key files is prohibited.');
  }

  if (hasObviousShellWrite(cmd)) {
    if (
      /[\\/]\.ai-town[\\/]preferences(?:[\\/]|$|\s)/i.test(cmd) ||
      /[\\/]\.personal[\\/]preferences(?:[\\/]|$|\s)/i.test(cmd)
    ) {
      throw new Error(
        'Blocked by ai-town guardrails: writes to personal preferences directory are prohibited.',
      );
    }
    if (
      !ALLOWED_MEMORY_ROLES.has(ctx.role) &&
      /(?:^|[\s"'`\\/])memory[\\/](?:projects|town)(?:[\\/]|$)/i.test(cmd)
    ) {
      throw new Error(
        `Blocked by ai-town Memory Write-Gate: role "${ctx.role || 'unassigned'}" cannot write inside memory/projects/ or memory/town/ (requires master or ops).`,
      );
    }
  }
}

interface ToolExecuteBeforeInput {
  tool?: any;
  args?: any;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  rootDir?: string;
  userPrefsDir?: string;
  role?: any;
}

/** Enforce secret confinement, junction containment, destructive shell guard, Memory Write-Gate, and worktree check. */
export function checkToolExecuteBefore({
  tool,
  args = {},
  env = process.env,
  homeDir = os.homedir(),
  rootDir = untemplated(DEFAULT_AI_TOWN_ROOT) || env.AI_TOWN_ROOT || '',
  userPrefsDir = untemplated(DEFAULT_USER_PREFS_DIR) ||
    env.AI_TOWN_USER_DIR ||
    path.join(homeDir, '.ai-town'),
  role = env.AI_TOWN_ROLE || untemplated(DEFAULT_OPENCODE_ROLE),
}: ToolExecuteBeforeInput = {}) {
  const toolName = String(tool || '').trim().toLowerCase();
  const normalizedRole = String(role || '').trim().toLowerCase();

  if (SHELL_TOOLS.has(toolName)) {
    checkShellCommand(args.command ?? args.cmd ?? '', {
      homeDir,
      rootDir,
      userPrefsDir,
      role: normalizedRole,
    });
    return { allowed: true };
  }

  const isRead = FILE_READ_TOOLS.has(toolName);
  const isWrite = FILE_WRITE_TOOLS.has(toolName);
  if (!isRead && !isWrite) {
    return { allowed: true };
  }

  const paths = extractToolPaths(args);
  const prefsDir = path.resolve(userPrefsDir, 'preferences');
  const projectMemoryDir = rootDir ? path.resolve(rootDir, 'memory', 'projects') : '';
  const townMemoryDir = rootDir ? path.resolve(rootDir, 'memory', 'town') : '';
  const memoryDbDir = rootDir ? path.resolve(rootDir, 'memory', 'agent-memory-db') : '';
  const reportsDir = rootDir ? path.resolve(rootDir, 'temp', 'reports') : '';
  const worktreeRequired = env?.AI_TOWN_WORKTREE_REQUIRED === '1';

  for (const rawPath of paths) {
    const secretHit = isSecretTargetPath(rawPath, { homeDir, rootDir });
    if (secretHit) {
      throw new Error(
        `Blocked by ai-town guardrails: ${toolName} access to ${secretHit} ("${rawPath}") is prohibited.`,
      );
    }

    if (isWrite) {
      const resolved = resolveCandidatePath(rawPath, rootDir, homeDir);
      if (resolved && isInsideDir(resolved, prefsDir)) {
        throw new Error(
          `Blocked by ai-town guardrails: ${toolName} cannot modify read-only preferences ("${rawPath}").`,
        );
      }
      if (
        projectMemoryDir &&
        resolved &&
        isInsideDir(resolved, projectMemoryDir) &&
        !ALLOWED_MEMORY_ROLES.has(normalizedRole)
      ) {
        throw new Error(
          `Blocked by ai-town Memory Write-Gate: role "${normalizedRole || 'unassigned'}" cannot write to memory/projects/ ("${rawPath}"). Only master or ops may write.`,
        );
      }
      if (
        townMemoryDir &&
        resolved &&
        isInsideDir(resolved, townMemoryDir) &&
        !ALLOWED_MEMORY_ROLES.has(normalizedRole)
      ) {
        throw new Error(
          `Blocked by ai-town Memory Write-Gate: role "${normalizedRole || 'unassigned'}" cannot write to memory/town/ ("${rawPath}"). Only master or ops may write.`,
        );
      }
      if (
        memoryDbDir &&
        resolved &&
        isInsideDir(resolved, memoryDbDir) &&
        !ALLOWED_MEMORY_ROLES.has(normalizedRole)
      ) {
        throw new Error(
          `Blocked by ai-town Memory Write-Gate: role "${normalizedRole || 'unassigned'}" cannot write to memory/agent-memory-db/ ("${rawPath}"). Only master or ops may write.`,
        );
      }
      if (
        worktreeRequired &&
        resolved &&
        !ALLOWED_MEMORY_ROLES.has(normalizedRole) &&
        !(reportsDir && isInsideDir(resolved, reportsDir))
      ) {
        const checkoutKind = detectGitCheckoutKind(resolved);
        if (checkoutKind === 'primary') {
          throw new Error(
            `Blocked by ai-town Single-Writer Rule: AI_TOWN_WORKTREE_REQUIRED=1 requires non-master writes ("${rawPath}") to run inside a separate git worktree.`,
          );
        }
      }
    }
  }

  return { allowed: true };
}

/** Redact common private keys, bearer tokens, and vendor API keys from tool output. */
export function redactSecrets(text: any) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      '[REDACTED]',
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-(?:proj-|ant-[A-Za-z0-9-]+-)?[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]')
    .replace(
      /(aws_secret_access_key\s*[:=]\s*['"]?)[A-Za-z0-9/+=]{20,}(['"]?)/gi,
      '$1[REDACTED]$2',
    );
}

function recordTaskBriefsFromText(text: any, state: any) {
  if (typeof text !== 'string' || !text) return;
  for (const match of text.matchAll(TASK_BRIEF_RE)) {
    const brief = match[1];
    if (brief) state.taskBriefs.add(brief);
  }
}

/** Redact a v2 tool result and track modified files + temp/tasks briefs for compaction. */
export function applyToolExecuteAfter(
  event: any = {},
  state: any = { modifiedFiles: new Set(), taskBriefs: new Set() },
) {
  const toolName = String(event.tool || '').trim().toLowerCase();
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

/** Inject active task briefs and modified files into the v2 compaction system context. */
export function applyCompactionContext(
  event: any = {},
  state: any = { modifiedFiles: new Set(), taskBriefs: new Set() },
) {
  if (!state.modifiedFiles.size && !state.taskBriefs.size) {
    return event;
  }
  if (!Array.isArray(event.system)) {
    event.system = [];
  }

  const lines = ['[ai-town session recovery]'];
  if (state.taskBriefs.size > 0) {
    lines.push(`Active task briefs: ${[...state.taskBriefs].slice(-5).join(', ')}`);
  }
  if (state.modifiedFiles.size > 0) {
    lines.push(`Modified files: ${[...state.modifiedFiles].slice(-20).join(', ')}`);
  }
  event.system.push({ type: 'text', text: lines.join('\n') });
  return event;
}

/** Resolve guardrail settings from explicit options, environment, and plugin context. */
function resolveGuardrailOptions(ctx: any = {}, opts: any = {}) {
  const homeDir = opts.homeDir ?? os.homedir();
  const env = opts.env ?? process.env;
  const rootDir =
    opts.rootDir ??
    (untemplated(DEFAULT_AI_TOWN_ROOT) ||
      env.AI_TOWN_ROOT ||
      ctx.location?.directory ||
      ctx.directory ||
      '');
  const userPrefsDir =
    opts.userPrefsDir ??
    (untemplated(DEFAULT_USER_PREFS_DIR) ||
      env.AI_TOWN_USER_DIR ||
      path.join(homeDir, '.ai-town'));
  const role = opts.role ?? env.AI_TOWN_ROLE ?? untemplated(DEFAULT_OPENCODE_ROLE);
  return { env, homeDir, rootDir, userPrefsDir, role: String(role || '').trim().toLowerCase() };
}

/** Register guardrails on an OpenCode v2 plugin context. */
export async function setupGuardrails(ctx: any = {}, opts: any = {}) {
  const settings = resolveGuardrailOptions(ctx, opts);
  const state = {
    modifiedFiles: new Set(),
    taskBriefs: new Set(),
  };

  await ctx.tool.hook('execute.before', async (event: any = {}) => {
    checkToolExecuteBefore({
      tool: event.tool,
      args: event.input ?? {},
      ...settings,
    });
  });

  await ctx.tool.hook('execute.after', async (event: any = {}) => {
    applyToolExecuteAfter(event, state);
  });

  await ctx.session.hook('compaction', async (event: any = {}) => {
    applyCompactionContext(event, state);
  });
}

/** OpenCode v2 plugin definition. */
export default {
  id: 'ai-town.guardrails',
  setup: setupGuardrails,
};
