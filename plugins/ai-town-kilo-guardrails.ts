import os from 'node:os';
import path from 'node:path';
import {
  applyToolExecuteAfter,
  checkToolExecuteBefore,
  resolveRealPath,
  isSecretTargetPath,
  detectGitCheckoutKind,
  redactSecrets,
} from '../scripts/lib/guardrails-core.js';

/**
 * Kilo v1 plugin adapter. Kilo is an OpenCode fork, so the hook surface is
 * `tool.execute.before` / `tool.execute.after`. All policy lives in
 * `scripts/lib/guardrails-core.ts` so behavior matches OpenCode and Claude Code.
 */
export const AiTownGuardrailsPlugin = async (ctx: any = {}) => {
  const state = {
    modifiedFiles: new Set<string>(),
    taskBriefs: new Set<string>(),
  };

  const rootDir = process.env.AI_TOWN_ROOT || ctx.directory || ctx.project?.path || '';
  const userPrefsDir = process.env.AI_TOWN_USER_DIR || path.join(os.homedir(), '.ai-town');
  const role = String(process.env.AI_TOWN_ROLE || '').trim().toLowerCase();

  return {
    'tool.execute.before': async (input: any = {}, output: any = {}) => {
      checkToolExecuteBefore({
        tool: input.tool,
        args: output.args ?? input.args ?? {},
        env: process.env,
        homeDir: os.homedir(),
        rootDir,
        userPrefsDir,
        role,
      });
    },
    'tool.execute.after': async (input: any = {}, output: any = {}) => {
      applyToolExecuteAfter(
        {
          tool: input.tool,
          status: output.status ?? 'completed',
          input: output.args ?? input.args ?? {},
          result: output.result ?? output,
        },
        state,
      );
    },
  };
};

/** Re-exported so Kilo plugin consumers share the exact OpenCode policy symbols. */
export {
  checkToolExecuteBefore,
  redactSecrets,
  resolveRealPath,
  isSecretTargetPath,
  detectGitCheckoutKind,
  applyToolExecuteAfter,
};

export default AiTownGuardrailsPlugin;
