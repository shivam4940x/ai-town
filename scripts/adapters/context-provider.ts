import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_INTEGRATIONS,
  DEFAULT_PERSONALIZATION,
  getRootDir,
  getUserPrefsDir,
  loadLocalConfig,
  resolveUserPath,
} from '../common.js';

export const PREFERENCE_FILES = [
  'IDENTITY.md',
  'DA_IDENTITY.md',
  'PRINCIPAL_IDENTITY.md',
  'OPERATIONAL_PREFERENCES.md',
  'AI_WRITING_PATTERNS.md',
  'TELOS.md',
  'PROJECTS.md',
];

const DEFAULT_MAX_CONTEXT_CHARS = 4000;
const VALID_PROJECT_NAME = /^[A-Za-z0-9._-]+$/;

function readOptionalText(filePath: any) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
}

function stripTemplateComments(markdown: any) {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncateBounded(text: any, maxChars: any) {
  if (text.length <= maxChars) return text;
  const suffix = '\n\n...[truncated]';
  const budget = Math.max(0, maxChars - suffix.length);
  return `${text.slice(0, budget).trimEnd()}${suffix}`;
}

function resolvePrefsRoot(root: any, config: any, explicitUserPrefsDir: any) {
  if (typeof explicitUserPrefsDir === 'string' && explicitUserPrefsDir.trim()) {
    return resolveUserPath(explicitUserPrefsDir);
  }
  const cfgUserDir = config?.integrations?.preferences?.userDir;
  if (typeof cfgUserDir === 'string' && cfgUserDir.trim()) {
    return resolveUserPath(cfgUserDir);
  }
  if (typeof config?.userPrefsDir === 'string' && config.userPrefsDir.trim()) {
    return resolveUserPath(config.userPrefsDir);
  }
  return getUserPrefsDir(root);
}

/** Format a compact, bounded Markdown projection from merged personal context. */
export function formatPersonalContextMarkdown(input: any = {}, maybeOpts: any = {}) {
  const isContextObj =
    input &&
    typeof input === 'object' &&
    ('ownerName' in input || 'documents' in input || 'defaultBranch' in input);
  const ctx = isContextObj ? input : createContextProvider(input).getPersonalContext();
  const opts = isContextObj ? maybeOpts : input;
  const maxChars =
    typeof opts?.maxChars === 'number' && opts.maxChars > 0
      ? opts.maxChars
      : DEFAULT_MAX_CONTEXT_CHARS;

  const lines = [
    '# Personal Context (ai-town)',
    '',
    '> Auto-projected read-only context from `local.config.json` and `USER_PREFS_DIR/preferences/`. Do not edit directly.',
    '',
    '## Core Preferences',
    `- **Owner:** ${ctx.ownerName || '(unset)'}`,
    `- **Default Branch:** ${ctx.defaultBranch || 'main'}`,
    `- **Commit Style:** ${ctx.commitStyle || 'conventional'}`,
    `- **Preferred Skills:** ${ctx.preferredSkills?.length ? ctx.preferredSkills.join(', ') : 'none'}`,
  ];
  if (ctx.notes) {
    lines.push(`- **Notes:** ${ctx.notes}`);
  }

  for (const fileName of PREFERENCE_FILES) {
    const rawDoc = ctx.documents?.[fileName];
    if (!rawDoc) continue;
    const cleaned = stripTemplateComments(rawDoc);
    if (!cleaned) continue;
    const label = fileName.replace(/\.md$/i, '');
    lines.push('', `## ${label}`, cleaned);
  }

  return `${truncateBounded(lines.join('\n'), maxChars)}\n`;
}

/** Create a self-contained ContextProvider reading USER_PREFS_DIR/preferences/ + local.config.json. */
export function createContextProvider(opts: any = {}) {
  const root = opts.root ? path.resolve(opts.root) : getRootDir();
  const config = opts.config ?? loadLocalConfig(root, { userPrefsDir: opts.userPrefsDir });
  const personalization = { ...DEFAULT_PERSONALIZATION, ...(config.personalization || {}) };
  const prefsEnabled =
    config?.integrations?.preferences?.enabled ?? DEFAULT_INTEGRATIONS.preferences.enabled;
  const userPrefsDir = resolvePrefsRoot(root, config, opts.userPrefsDir);
  const prefsDir = path.join(userPrefsDir, 'preferences');

  function readPreferenceDocs() {
    const documents: Record<string, string> = {};
    const filesFound: string[] = [];
    if (!prefsEnabled || !fs.existsSync(prefsDir)) {
      return { documents, filesFound };
    }
    for (const fileName of PREFERENCE_FILES) {
      const fullPath = path.join(prefsDir, fileName);
      const text = readOptionalText(fullPath);
      if (text !== null) {
        documents[fileName] = text;
        filesFound.push(fileName);
      }
    }
    return { documents, filesFound };
  }

  const provider = {
    /** Detect whether external USER_PREFS_DIR/preferences/ exists alongside native local.config.json. */
    detect() {
      const { filesFound } = readPreferenceDocs();
      const hasExternalPrefs = prefsEnabled && filesFound.length > 0;
      return {
        available: true,
        provider: hasExternalPrefs ? 'user-preferences' : 'native',
        fallback: hasExternalPrefs ? null : 'native',
        configured: true,
        rootPath: hasExternalPrefs ? prefsDir : root,
        userPrefsDir,
        prefsDir,
        filesFound,
        issues: [],
      };
    },

    /** Return Tier 1 personal context merged from USER_PREFS_DIR/preferences/ and local.config.json. */
    getPersonalContext() {
      const { documents, filesFound } = readPreferenceDocs();
      return {
        ownerName: personalization.ownerName || '',
        defaultBranch: personalization.defaultBranch || 'main',
        commitStyle: personalization.commitStyle || 'conventional',
        preferredSkills: Array.isArray(personalization.preferredSkills)
          ? [...personalization.preferredSkills]
          : [],
        notes: personalization.notes || '',
        userPrefsDir,
        prefsDir,
        filesFound,
        documents,
        source: filesFound.length > 0 ? 'user-preferences' : 'native',
      };
    },

    /** Render a compact, bounded Markdown projection for OpenCode, Antigravity, and Claude Code. */
    formatPersonalContextMarkdown(formatOpts: any = {}) {
      return formatPersonalContextMarkdown(provider.getPersonalContext(), formatOpts);
    },

    /** Return Tier 2 project context from memory/projects/<projectName>/. */
    getProjectContext(projectName: any) {
      if (
        typeof projectName !== 'string' ||
        !projectName ||
        projectName === '.' ||
        projectName === '..' ||
        !VALID_PROJECT_NAME.test(projectName)
      ) {
        throw new Error(`Invalid project name: "${projectName}"`);
      }

      const dir = path.join(root, 'memory', 'projects', projectName);
      const readmePath = path.join(dir, 'README.md');
      const notesPath = path.join(dir, 'notes.md');
      const memoryDbPath = path.join(dir, 'agent-memory-db');
      const canonicalMemoryDbPath = path.join(root, 'memory', 'agent-memory-db');

      return {
        project: projectName,
        exists: fs.existsSync(dir),
        dir,
        readmePath,
        notesPath,
        readme: readOptionalText(readmePath),
        notes: readOptionalText(notesPath),
        memoryDbPath,
        canonicalMemoryDbPath,
        hasIsolatedDb: fs.existsSync(memoryDbPath),
        memoryTags: [`project:${projectName}`],
        source: 'native',
      };
    },

    /** Describe the projected personal-context file path for harness instruction wiring. */
    syncInstructionHook(harness: any, hookOpts: any = {}) {
      const targetHarness = typeof harness === 'string' ? harness.trim().toLowerCase() : '';
      const projectionPath = path.join(root, 'temp', 'context', 'personal-context.md');
      return {
        supported: true,
        applied: false,
        provider: provider.detect().provider,
        harness: targetHarness,
        projectionPath,
        dryRun: Boolean(hookOpts.dryRun),
        reason: 'Managed by sync-configs.ts (non-destructive marker block / instructions list)',
      };
    },
  };

  return provider;
}
