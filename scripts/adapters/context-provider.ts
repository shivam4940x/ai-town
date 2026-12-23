import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_INTEGRATIONS,
  DEFAULT_PERSONALIZATION,
  getHomeDir,
  getRootDir,
  getUserPrefsDir,
  loadLocalConfig,
  PREFERENCE_FILES,
  resolveUserPath,
} from '../lib/common.js';
import { readProjectContext } from '../lib/project-context.js';

export { PREFERENCE_FILES };

const DEFAULT_MAX_CONTEXT_CHARS = 4000;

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
  const homeDir = getHomeDir(root);
  if (fs.existsSync(path.join(homeDir, 'profile.md')) || fs.existsSync(path.join(homeDir, 'config.json')) || fs.existsSync(path.join(homeDir, 'context'))) {
    return homeDir;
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
    '> Auto-projected read-only context from `.personal/local.config.json` and `.personal/profile.md`. Do not edit directly.',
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

  const tier = opts?.tier === 'core' ? 'core' : 'full';
  if (ctx.profileMarkdown) {
    const body = stripTemplateComments(ctx.profileMarkdown.replace(/^---[\s\S]*?---\s*/, ''));
    const filtered =
      tier === 'core'
        ? body.replace(/\n## Master Context[\s\S]*$/i, '').trim()
        : body;
    if (filtered) {
      lines.push('', filtered);
    }
  } else {
    for (const fileName of PREFERENCE_FILES) {
      const rawDoc = ctx.documents?.[fileName];
      if (!rawDoc) continue;
      const cleaned = stripTemplateComments(rawDoc);
      if (!cleaned) continue;
      const label = fileName.replace(/\.md$/i, '');
      lines.push('', `## ${label}`, cleaned);
    }
  }

  return `${truncateBounded(lines.join('\n'), maxChars)}\n`;
}

/** Create a self-contained ContextProvider reading .personal/preferences/ + local.config.json. */
export function createContextProvider(opts: any = {}) {
  const root = opts.root ? path.resolve(opts.root) : getRootDir();
  const config = opts.config ?? loadLocalConfig(root, { userPrefsDir: opts.userPrefsDir });
  const personalization = { ...DEFAULT_PERSONALIZATION, ...(config.personalization || {}) };
  const prefsEnabled =
    config?.integrations?.preferences?.enabled ?? DEFAULT_INTEGRATIONS.preferences.enabled;
  const userPrefsDir = resolvePrefsRoot(root, config, opts.userPrefsDir);
  const prefsDir = path.join(userPrefsDir, 'preferences');

  const profilePath = path.join(userPrefsDir, 'profile.md');

  function readPreferenceDocs() {
    const documents: Record<string, string> = {};
    const filesFound: string[] = [];
    const profileMarkdown = prefsEnabled ? readOptionalText(profilePath) : null;
    if (profileMarkdown !== null) {
      return { documents, filesFound: ['profile.md'], profileMarkdown };
    }
    if (!prefsEnabled || !fs.existsSync(prefsDir)) {
      return { documents, filesFound, profileMarkdown: null as string | null };
    }
    for (const fileName of PREFERENCE_FILES) {
      const fullPath = path.join(prefsDir, fileName);
      const text = readOptionalText(fullPath);
      if (text !== null) {
        documents[fileName] = text;
        filesFound.push(fileName);
      }
    }
    return { documents, filesFound, profileMarkdown: null as string | null };
  }

  const provider = {
    /** Detect whether external .personal/preferences/ exists alongside native local.config.json. */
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

    /** Return Tier 1 personal context merged from .personal/profile.md (or preferences/) and local.config.json. */
    getPersonalContext() {
      const { documents, filesFound, profileMarkdown } = readPreferenceDocs();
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
        profilePath,
        profileMarkdown,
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
      const ctx = readProjectContext(root, projectName);
      const readme = ctx.files.find((file) => file.name === 'README.md');
      const notes = ctx.files.find((file) => file.name === 'notes.md');

      return {
        project: ctx.project,
        exists: ctx.exists,
        dir: ctx.dir,
        readmePath: readme?.path ?? path.join(ctx.dir, 'README.md'),
        notesPath: notes?.path ?? path.join(ctx.dir, 'notes.md'),
        readme: readme?.content ?? null,
        notes: notes?.content ?? null,
        memoryDbPath: path.join(ctx.dir, 'agent-memory-db'),
        canonicalMemoryDbPath: ctx.canonicalMemoryDbPath,
        hasIsolatedDb: ctx.hasIsolatedDb,
        memoryTags: ctx.memoryTags,
        warnings: ctx.warnings,
        source: 'native',
      };
    },

    /** Describe the projected personal-context file path for harness instruction wiring. */
    syncInstructionHook(harness: any, hookOpts: any = {}) {
      const targetHarness = typeof harness === 'string' ? harness.trim().toLowerCase() : '';
      const projectionPath = path.join(root, '.personal', 'context', 'personal-context.md');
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
