import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Rendered by scripts/sync-configs.mjs when synced to ~/.config/opencode/plugins/.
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

function untemplated(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || (trimmed.startsWith('{{') && trimmed.endsWith('}}'))) return '';
  return trimmed;
}

function normalizeForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Resolve targetPath through symlinks/junctions via its nearest existing ancestor. */
export function resolveRealPath(targetPath) {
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

function isInsideDir(targetPath, baseDir) {
  if (!baseDir) return false;
  const targetNorm = normalizeForCompare(resolveRealPath(targetPath));
  const baseNorm = normalizeForCompare(resolveRealPath(baseDir));
  return targetNorm === baseNorm || targetNorm.startsWith(`${baseNorm}${path.sep}`);
}

function resolveCandidatePath(rawPath, rootDir, homeDir) {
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

function extractPatchPaths(patchText) {
  const paths = [];
  if (typeof patchText !== 'string') return paths;
  for (const match of patchText.matchAll(/^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+(.+)$/gm)) {
    paths.push(match[1].trim());
  }
  return paths;
}

function extractToolPaths(args) {
  if (!args || typeof args !== 'object') return [];
  const candidates = [
    args.filePath,
    args.path,
    args.file,
    args.target,
    args.filename,
    ...extractPatchPaths(args.patchText),
  ];
  return candidates.filter((p) => typeof p === 'string' && p.trim().length > 0);
}

/** Detect whether targetPath (lexically or after realpath/junction resolution) targets a secret. */
export function isSecretTargetPath(rawPath, { homeDir = os.homedir(), rootDir = '' } = {}) {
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
export function detectGitCheckoutKind(targetPath) {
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

function hasObviousShellWrite(cmd) {
  return /(?:^|\s)(?:>>?|tee\b|set-content\b|out-file\b|add-content\b|rm\b|del\b|remove-item\b|mv\b|cp\b|copy-item\b|move-item\b)/i.test(
    cmd,
  );
}

function isDangerousShellDelete(cmd, { homeDir, rootDir }) {
  const isRmRf = /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|--recursive\b[^\n]*--force\b)\s+([^\n;|&]+)/i.exec(
    cmd,
  );
  const isPsRemove = /\bremove-item\b[^\n;|&]*-recurse\b[^\n;|&]*-force\b|\bremove-item\b[^\n;|&]*-force\b[^\n;|&]*-recurse\b/i.test(
    cmd,
  );
  if (!isRmRf && !isPsRemove) return false;

  const protectedTargets = [
    /(?:^|\s)(?:~|\$HOME|%USERPROFILE%|\$env:USERPROFILE)(?:[\\/]?)(?=$|\s|["'])/i,
    /(?:^|\s)(?:\$AI_TOWN_ROOT|%AI_TOWN_ROOT%|\$env:AI_TOWN_ROOT)(?:[\\/]?)(?=$|\s|["'])/i,
    /(?:^|\s)(?:\/|[A-Za-z]:[\\/]?)(?=$|\s|["'])/,
  ];
  if (protectedTargets.some((re) => re.test(cmd))) {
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

function checkShellCommand(command, ctx) {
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
    if (/[\\/]\.ai-town[\\/]preferences(?:[\\/]|$|\s)/i.test(cmd)) {
      throw new Error(
        'Blocked by ai-town guardrails: writes to personal preferences directory are prohibited.',
      );
    }
    if (
      !ALLOWED_MEMORY_ROLES.has(ctx.role) &&
      /(?:^|[\s"'`\\/])memory[\\/]projects(?:[\\/]|$)/i.test(cmd)
    ) {
      throw new Error(
        `Blocked by ai-town Memory Write-Gate: role "${ctx.role || 'unassigned'}" cannot write inside memory/projects/ (requires master or ops).`,
      );
    }
  }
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
} = {}) {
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
export function redactSecrets(text) {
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

function recordTaskBriefsFromText(text, state) {
  if (typeof text !== 'string' || !text) return;
  for (const match of text.matchAll(TASK_BRIEF_RE)) {
    state.taskBriefs.add(match[1]);
  }
}

/** Redact tool outputs and track modified files + temp/tasks briefs for compaction. */
export function applyToolExecuteAfter(
  input = {},
  output = {},
  state = { modifiedFiles: new Set(), taskBriefs: new Set() },
) {
  const toolName = String(input.tool || '').trim().toLowerCase();
  const args = input.args ?? {};

  if (typeof output?.output === 'string') {
    output.output = redactSecrets(output.output);
    recordTaskBriefsFromText(output.output, state);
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

  return output;
}

/** Inject active task briefs and modified files into compaction recovery context. */
export function applyCompactionContext(
  output = {},
  state = { modifiedFiles: new Set(), taskBriefs: new Set() },
) {
  if (!state.modifiedFiles.size && !state.taskBriefs.size) {
    return output;
  }
  if (!Array.isArray(output.context)) {
    output.context = [];
  }

  const lines = ['[ai-town session recovery]'];
  if (state.taskBriefs.size > 0) {
    lines.push(`Active task briefs: ${[...state.taskBriefs].slice(-5).join(', ')}`);
  }
  if (state.modifiedFiles.size > 0) {
    lines.push(`Modified files: ${[...state.modifiedFiles].slice(-20).join(', ')}`);
  }
  output.context.push(lines.join('\n'));
  return output;
}

/** Create the OpenCode guardrails plugin hooks object. */
export function createGuardrailsPlugin(opts = {}) {
  const homeDir = opts.homeDir ?? os.homedir();
  const rootDir =
    opts.rootDir ??
    (untemplated(DEFAULT_AI_TOWN_ROOT) || process.env.AI_TOWN_ROOT || opts.directory || '');
  const userPrefsDir =
    opts.userPrefsDir ??
    (untemplated(DEFAULT_USER_PREFS_DIR) ||
      process.env.AI_TOWN_USER_DIR ||
      path.join(homeDir, '.ai-town'));
  const role = opts.role ?? process.env.AI_TOWN_ROLE ?? untemplated(DEFAULT_OPENCODE_ROLE);

  const pendingCalls = new Map();
  const state = {
    modifiedFiles: new Set(),
    taskBriefs: new Set(),
  };

  return {
    'tool.execute.before': async (input = {}, output = {}) => {
      const args = output?.args ?? input?.args ?? {};
      if (input.callID) {
        pendingCalls.set(input.callID, args);
      }
      checkToolExecuteBefore({
        tool: input.tool,
        args,
        env: opts.env ?? process.env,
        homeDir,
        rootDir,
        userPrefsDir,
        role,
      });
    },

    'tool.execute.after': async (input = {}, output = {}) => {
      const rememberedArgs = input.callID ? pendingCalls.get(input.callID) : undefined;
      if (input.callID) pendingCalls.delete(input.callID);
      const mergedInput = {
        ...input,
        args: input.args ?? rememberedArgs ?? {},
      };
      applyToolExecuteAfter(mergedInput, output, state);
    },

    'experimental.session.compacting': async (_input = {}, output = {}) => {
      applyCompactionContext(output, state);
    },
  };
}

export default async function aiTownGuardrails(ctx = {}) {
  return createGuardrailsPlugin({ directory: ctx.directory || ctx.worktree || '' });
}
