import path from 'node:path';

/** Claude Code hook entry pointing at the `guard.ts` CLI. */
export interface ClaudeHookCommand {
  type: 'command';
  command: string;
  timeout?: number;
}

export interface ClaudeHookMatcher {
  matcher?: string;
  hooks: ClaudeHookCommand[];
}

export type ClaudeHooksPayload = Record<string, ClaudeHookMatcher[]>;

export interface ClaudeSettings {
  hooks?: Record<string, ClaudeHookMatcher[]>;
  [key: string]: any;
}

const GUARD_COMMAND_RE = /scripts[\\/](?:cli[\\/])?guard\.ts(?=$|\s|["'])/;

/** True when a hook command is one of the ai-town guard hooks (so re-merges replace, not duplicate). */
export function isAiTownGuardHook(command: unknown) {
  return typeof command === 'string' && GUARD_COMMAND_RE.test(command);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Build the Claude Code hook payload that routes tool activity through `scripts/cli/guard.ts`. */
export function buildClaudeHooks(rootDir: string, opts: { role?: string | string[] } = {}): ClaudeHooksPayload {
  const guardScript = path.join(rootDir, 'scripts', 'cli', 'guard.ts');
  const guard = `bun "${guardScript}"`;
  const rawRole = Array.isArray(opts.role) ? opts.role.join(',') : (opts.role ?? '');
  const roleStr = rawRole
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean)
    .join(',');
  const roleFlag = roleStr ? ` --role "${roleStr}"` : '';
  return {
    SessionStart: [{ hooks: [{ type: 'command', command: `${guard} boot${roleFlag}` }] }],
    PreToolUse: [
      {
        matcher: '^(Bash|Write|Edit|MultiEdit|Read|Grep|Glob|mcp__agent-memory__.*)$',
        hooks: [{ type: 'command', command: `${guard} pre-tool${roleFlag}` }],
      },
    ],
    PostToolUse: [
      {
        matcher: '^(Bash|Write|Edit|MultiEdit)$',
        hooks: [{ type: 'command', command: `${guard} post-tool${roleFlag}` }],
      },
    ],
    Stop: [{ hooks: [{ type: 'command', command: `${guard} stop${roleFlag}` }] }],
    PreCompact: [
      {
        hooks: [{ type: 'command', command: `${guard} pre-compact` }],
      },
    ],
  };
}

/**
 * Merge guard hooks into an existing `~/.claude/settings.json` object.
 *
 * Preserves every unrelated key (`env`, `theme`, `enabledPlugins`) and every
 * non-ai-town hook entry (`rtk`, `caveman-blocks`, `herdr-agent-state`), while
 * replacing previously synced ai-town entries so repeated syncs are
 * idempotent.
 */
export function mergeClaudeSettings(existing: any, hooksPayload: ClaudeHooksPayload): ClaudeSettings {
  const base: ClaudeSettings =
    existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {};
  if (base.excludeDynamicSystemPromptSections === undefined) {
    base.excludeDynamicSystemPromptSections = true;
  }
  const existingPerms =
    base.permissions && typeof base.permissions === 'object' && !Array.isArray(base.permissions)
      ? { ...base.permissions }
      : {};
  const existingAllow = Array.isArray(existingPerms.allow) ? [...existingPerms.allow] : [];
  for (const rule of ['Bash(hc *)', 'Bash(hc.exe *)', 'Bash(herdr *)']) {
    if (!existingAllow.includes(rule)) existingAllow.push(rule);
  }
  base.permissions = { ...existingPerms, allow: existingAllow };
  const existingHooks: Record<string, any> =
    base.hooks && typeof base.hooks === 'object' && !Array.isArray(base.hooks) ? base.hooks : {};

  const eventNames = new Set([...Object.keys(existingHooks), ...Object.keys(hooksPayload)]);
  const mergedHooks: Record<string, ClaudeHookMatcher[]> = {};

  for (const eventName of eventNames) {
    const preserved = (Array.isArray(existingHooks[eventName]) ? existingHooks[eventName] : [])
      .map((entry: any) => {
        const hooks = (Array.isArray(entry?.hooks) ? entry.hooks : []).filter(
          (hook: any) => !isAiTownGuardHook(hook?.command),
        );
        return { ...entry, hooks };
      })
      .filter((entry: any) => entry.hooks.length > 0);

    const additions = Array.isArray(hooksPayload[eventName]) ? clone(hooksPayload[eventName]) : [];
    const combined = [...preserved, ...additions];
    if (combined.length > 0) mergedHooks[eventName] = combined;
  }

  return { ...base, hooks: mergedHooks };
}
