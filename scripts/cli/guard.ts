#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRootDir, normalizePathForCompare } from '../lib/common.js';
import { appendEvent } from '../lib/event-log.js';
import { snapshotCheckpoint } from '../lib/checkpoint.js';
import {
  checkToolExecuteBefore,
  containsSecrets,
  extractToolPaths,
  FILE_WRITE_TOOLS,
  isTownSessionContext,
  readTownBootLines,
  readTownCompactionLines,
  redactSecrets,
  resolveSessionRole,
} from '../lib/guardrails-core.js';
import { recordSpawnLedgerEntry } from '../lib/spawn-ledger.js';

export interface HookDecision {
  exitCode: 0 | 2;
  reason?: string;
  warnings?: string[];
}

export interface PostToolDecision extends HookDecision {
  secretFound: boolean;
  touchedFiles: string[];
  redactedText: string;
}

export interface StopDecision extends HookDecision {
  taskId?: string;
  artifactPath?: string;
}

const HOOK_TOOL_NAMES: Record<string, string> = {
  bash: 'bash',
  shell: 'bash',
  run_command: 'bash',
  terminal: 'bash',
  write: 'write',
  edit: 'edit',
  multiedit: 'multiedit',
  multi_edit: 'multiedit',
  read: 'read',
  view: 'read',
  grep: 'grep',
  glob: 'glob',
  apply_patch: 'apply_patch',
  patch: 'patch',
  notebookedit: 'edit',
  notebook_edit: 'edit',
  write_file: 'write',
  read_file: 'read',
  edit_file: 'edit',
  write_to_file: 'write',
};

/** Map Claude/Codex hook tool names (`Bash`, `Write`, `MultiEdit`, ...) to guardrail names. */
export function mapHookToolName(toolName: unknown): string {
  const normalized = String(toolName || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return HOOK_TOOL_NAMES[normalized] ?? normalized;
}

function readHookInput(input: any = {}) {
  const pre = input.preToolUse ?? input.toolCall ?? {};
  return {
    toolName:
      input.tool_name ??
      input.toolName ??
      input.tool ??
      pre.toolName ??
      pre.name ??
      '',
    toolInput:
      input.tool_input ??
      input.toolInput ??
      input.input ??
      pre.parameters ??
      pre.args ??
      input.args ??
      {},
    cwd: String(input.cwd ?? input.working_directory ?? input.workingDirectory ?? ''),
    sessionId: String(input.session_id ?? input.sessionId ?? ''),
  };
}

/** Normalize Antigravity (`Path`/`CommandLine`) and Cline (`path`/`command`) arg names. */
function normalizeToolArgs(tool: string, args: any): any {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args;
  const out: any = { ...args };
  if (['read', 'write', 'edit', 'multiedit', 'apply_patch', 'grep', 'glob'].includes(tool)) {
    const filePath = out.Path ?? out.path ?? out.file_path ?? out.filePath ?? out.directory ?? out.dir;
    if (filePath && !out.filePath) out.filePath = filePath;
  }
  if (tool === 'bash') {
    const command = out.CommandLine ?? out.command_line ?? out.cmd ?? out.command;
    if (command && !out.command) out.command = command;
  }
  return out;
}

function resolveRoot(opts: any, cwd: string) {
  return String(opts.rootDir ?? process.env.AI_TOWN_ROOT ?? getRootDir() ?? cwd);
}

/** Evaluate a Claude Code `PreToolUse` hook payload (no process exit). */
export function evaluatePreToolHook(input: any = {}, opts: any = {}): HookDecision {
  const { toolName, toolInput, cwd } = readHookInput(input);
  const tool = mapHookToolName(toolName);
  const root = resolveRoot(opts, cwd);
  const env = opts.env ?? process.env;
  const pane = opts.pane ?? env.HC_TERMINAL_ID;
  if (!isTownSessionContext({ cwd, rootDir: root, pane, env })) {
    return { exitCode: 0 };
  }
  const warnings: string[] = [];
  try {
    checkToolExecuteBefore({
      tool,
      args: normalizeToolArgs(tool, toolInput ?? {}),
      env,
      homeDir: opts.homeDir ?? os.homedir(),
      rootDir: root,
      cwd,
      pane,
      userPrefsDir:
        opts.userPrefsDir ?? env.AI_TOWN_USER_DIR ?? path.join(opts.homeDir ?? os.homedir(), '.ai-town'),
      role: resolveSessionRole({
        rootDir: root,
        env,
        sessionId: opts.sessionId ?? '',
        explicitRole: opts.role,
      }),
      onWarn: (msg) => warnings.push(msg),
    });
    const taskId = String(opts.taskId ?? env.AI_TOWN_TASK_ID ?? '').trim();
    if (taskId && FILE_WRITE_TOOLS.has(tool)) {
      try {
        snapshotCheckpoint(root, cwd || root, taskId);
      } catch {
        // Best-effort checkpointing; never break an allowed edit.
      }
    }
    return warnings.length > 0 ? { exitCode: 0, warnings } : { exitCode: 0 };
  } catch (err: any) {
    return {
      exitCode: 2,
      reason: String(err?.message ?? err ?? 'blocked by ai-town guardrails'),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
}

function stringifyHookResult(value: any): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function recordTouchedFiles(root: string, tool: string, files: string[], sessionId: string) {
  if (!files.length) return;
  const logPath = path.join(root, 'temp', 'guard', 'touched-files.jsonl');
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const entry = { ts: new Date().toISOString(), tool, sessionId, files };
    fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Best-effort tracking; never block the tool result on logging.
  }
}

/** Evaluate a Claude Code `PostToolUse` hook payload (no process exit). */
export function evaluatePostToolHook(input: any = {}, opts: any = {}): PostToolDecision {
  const { toolName, toolInput, cwd, sessionId } = readHookInput(input);
  const tool = mapHookToolName(toolName);
  const root = resolveRoot(opts, cwd);
  const env = opts.env ?? process.env;
  if (!isTownSessionContext({ cwd, rootDir: root, pane: opts.pane ?? env.HC_TERMINAL_ID, env })) {
    return { exitCode: 0, secretFound: false, touchedFiles: [], redactedText: '' };
  }
  const rawResult = stringifyHookResult(input.tool_response ?? input.toolResponse ?? input.result ?? '');
  const secretFound = containsSecrets(rawResult);
  const touchedFiles = FILE_WRITE_TOOLS.has(tool)
    ? extractToolPaths(normalizeToolArgs(tool, toolInput ?? {}))
    : [];

  recordTouchedFiles(root, tool, touchedFiles, sessionId);

  // Spawn ledger: record hc run / hc send outcomes for reuse-before-spawn gate.
  if (tool === 'bash') {
    const cmd = String(toolInput?.command ?? toolInput?.cmd ?? '');
    const hcMatch = cmd.match(/\bhc(?:\.exe)?\s+(run|send)\b/);
    if (hcMatch) {
      const hcSubcmd = hcMatch[1] === 'run' ? 'hc_run' : 'hc_send';
      // Parse pane: for `hc run` prefer --name <name>, else first non-flag arg after subcommand.
      // For `hc send` the first positional arg is the pane.
      const afterSubcmd = cmd.slice(cmd.indexOf(hcMatch[1]!) + hcMatch[1]!.length).trim();
      const nameFlag = afterSubcmd.match(/--name\s+(\S+)/);
      const firstPositional = afterSubcmd.match(/(?:^|\s)([^-\s]\S*)/);
      const pane = nameFlag?.[1] ?? firstPositional?.[1] ?? '';
      // Read actual exit code and error from tool_response.
      const rawExitCode = input.tool_response?.exit_code ?? input.tool_response?.exitCode ?? input.result?.exit_code;
      const exitCode = typeof rawExitCode === 'number' ? rawExitCode : undefined;
      const hasError = typeof input.tool_response?.error === 'string' && input.tool_response.error.length > 0;
      const failed = (exitCode !== undefined && exitCode !== 0) || hasError;
      try {
        recordSpawnLedgerEntry(root, {
          pane,
          ts: new Date().toISOString(),
          command: hcSubcmd,
          args: cmd.slice(0, 200),
          ...(exitCode !== undefined ? { exitCode } : {}),
          status: failed ? 'failed' : hcSubcmd === 'hc_run' ? 'started' : 'sent',
        });
      } catch {
        // Best-effort spawn ledger; never block post-tool.
      }
    }
  }

  if (secretFound) {
    try {
      appendEvent(root, {
        type: 'guard_post_tool',
        actor: 'guard.ts',
        state: 'warn',
        detail: `secret pattern detected in ${tool || 'tool'} output (tool response redacted by harness policy)`,
        source: 'guard.ts',
        ...(sessionId ? { meta: { tool, sessionId } } : { meta: { tool } }),
      });
    } catch {
      // Event logging is best-effort.
    }
  }

  return {
    exitCode: 0,
    secretFound,
    touchedFiles,
    redactedText: secretFound ? String(redactSecrets(rawResult)) : rawResult,
  };
}

function readVerificationArtifact(artifactPath: string) {
  try {
    return JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  } catch {
    return null;
  }
}

function verificationFailure(artifact: any): string {
  if (!artifact || typeof artifact !== 'object') {
    return 'verification artifact is missing or unreadable';
  }
  if (artifact.ok === true || artifact.passed === true) return '';
  if (typeof artifact.reason === 'string' && artifact.reason.trim()) return artifact.reason.trim();
  const commands = Array.isArray(artifact.commands) ? artifact.commands : [];
  if (commands.length > 0) {
    const failing = commands.filter((c: any) => Number(c?.exitCode) !== 0);
    if (failing.length === 0) return '';
    const labels = failing.map((c: any) => String(c?.command ?? c?.cmd ?? 'command')).join(', ');
    return `verification commands failed: ${labels}`;
  }
  return 'verification artifact does not record a passing check';
}

/**
 * Evaluate a Claude Code `Stop` hook payload. Only gates when a task id is
 * active (`AI_TOWN_TASK_ID` or an explicit `taskId`), so ad-hoc sessions can
 * always stop.
 */
export function evaluateStopHook(input: any = {}, opts: any = {}): StopDecision {
  const { cwd } = readHookInput(input);
  const root = resolveRoot(opts, cwd);
  const env = opts.env ?? process.env;
  if (!opts.taskId && !isTownSessionContext({ cwd, rootDir: root, pane: opts.pane ?? env.HC_TERMINAL_ID, env })) {
    return { exitCode: 0 };
  }
  const rawTaskId = String(opts.taskId ?? env.AI_TOWN_TASK_ID ?? '').trim();
  if (!rawTaskId) return { exitCode: 0 };
  if (rawTaskId.includes('..') || /[\\/]/.test(rawTaskId)) {
    return {
      exitCode: 2,
      reason: `Invalid task id "${rawTaskId}": path separators and ".." are prohibited.`,
      taskId: rawTaskId,
    };
  }
  const taskId = rawTaskId;

  const candidates = [
    path.join(root, 'temp', 'verify', `${taskId}.json`),
    cwd ? path.join(cwd, 'temp', 'verify', `${taskId}.json`) : '',
  ].filter(Boolean);

  const artifactPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!artifactPath) {
    return {
      exitCode: 2,
      reason: `No verification artifact found at temp/verify/${taskId}.json. Run the task verification gate before stopping.`,
      taskId,
    };
  }

  const artifact = readVerificationArtifact(artifactPath);
  const failure = verificationFailure(artifact);
  if (failure) {
    return { exitCode: 2, reason: failure, taskId, artifactPath };
  }
  return { exitCode: 0, taskId, artifactPath };
}

async function readStdin(): Promise<string> {
  try {
    return await Bun.stdin.text();
  } catch {
    try {
      return fs.readFileSync(0, 'utf8');
    } catch {
      return '';
    }
  }
}

/** Parse `--format`, `--role`, and `--root` flags from guard CLI arguments. */
export function parseGuardCliArgs(argv: string[]): {
  format: string;
  hermesFormat: boolean;
  role?: string;
  rootDir?: string;
} {
  let format = 'claude';
  let role: string | undefined;
  let rootDir: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--format' && argv[i + 1]) {
      const next = argv[++i];
      if (next) format = next;
    } else if (a?.startsWith('--format=')) {
      format = a.slice('--format='.length);
    } else if (a === '--role' && argv[i + 1]) {
      role = argv[++i];
    } else if (a?.startsWith('--role=')) {
      role = a.slice('--role='.length);
    } else if (a === '--root' && argv[i + 1]) {
      rootDir = argv[++i];
    } else if (a?.startsWith('--root=')) {
      rootDir = a.slice('--root='.length);
    }
  }

  return {
    format,
    hermesFormat: format === 'hermes',
    ...(role ? { role } : {}),
    ...(rootDir ? { rootDir } : {}),
  };
}

function printHermesDecision(decision: HookDecision): void {
  if (decision.exitCode !== 0) {
    console.log(JSON.stringify({ decision: 'block', reason: decision.reason ?? 'blocked by ai-town guardrails' }));
  } else {
    console.log('{}');
  }
}

function printClineDecision(decision: HookDecision): void {
  if (decision.exitCode !== 0) {
    console.log(JSON.stringify({ cancel: true, errorMessage: decision.reason ?? 'blocked by ai-town guardrails' }));
  } else {
    console.log('{}');
  }
}

function printAgyDecision(decision: HookDecision): void {
  console.log(
    JSON.stringify(
      decision.exitCode !== 0
        ? { decision: 'deny', reason: decision.reason ?? 'blocked by ai-town guardrails' }
        : { decision: 'allow' },
    ),
  );
}

function printPiDecision(decision: HookDecision): void {
  console.log(
    JSON.stringify(
      decision.exitCode !== 0
        ? { decision: 'block', reason: decision.reason ?? 'blocked by ai-town guardrails' }
        : { decision: 'allow' },
    ),
  );
}

function printAgyPostDecision(decision: PostToolDecision): void {
  console.log(JSON.stringify(decision.secretFound ? { overwriteResult: decision.redactedText } : {}));
}

function parseHookJson(raw: string) {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function isCliEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  return normalizePathForCompare(path.resolve(entry)) === normalizePathForCompare(fileURLToPath(import.meta.url));
}

if (isCliEntry()) {
  const subcommand = process.argv[2] ?? '';
  const cliOpts = parseGuardCliArgs(process.argv.slice(3));
  // Env AI_TOWN_ROLE always takes precedence over CLI --role to prevent privilege escalation.
  if (process.env.AI_TOWN_ROLE) {
    cliOpts.role = process.env.AI_TOWN_ROLE;
  }
  const hookFormat = cliOpts.format ?? 'claude';
  const rawInput = process.stdin.isTTY ? {} : parseHookJson(await readStdin());
  const parsedHook = readHookInput(rawInput);
  const effectiveCliCwd = parsedHook.cwd || process.cwd();
  const input = parsedHook.cwd ? rawInput : { ...rawInput, cwd: effectiveCliCwd };

  if (subcommand === 'pre-tool') {
    const decision = evaluatePreToolHook(input, cliOpts);
    if (hookFormat === 'hermes') {
      printHermesDecision(decision);
      process.exit(0);
    }
    if (hookFormat === 'cline') {
      printClineDecision(decision);
      process.exit(0);
    }
    if (hookFormat === 'agy') {
      printAgyDecision(decision);
      process.exit(0);
    }
    if (hookFormat === 'pi') {
      printPiDecision(decision);
      process.exit(0);
    }
    if (decision.exitCode !== 0) {
      console.error(`[ai-town guard] ${decision.reason}`);
      process.exit(2);
    }
    for (const warning of decision.warnings ?? []) {
      console.error(warning);
    }
    process.exit(0);
  }

  if (subcommand === 'post-tool') {
    const decision = evaluatePostToolHook(input, cliOpts);
    if (hookFormat === 'hermes') {
      console.log('{}');
      process.exit(0);
    }
    if (hookFormat === 'agy') {
      printAgyPostDecision(decision);
      process.exit(0);
    }
    if (hookFormat === 'cline' || hookFormat === 'pi') {
      console.log('{}');
      process.exit(0);
    }
    if (decision.secretFound) {
      console.error('[ai-town guard] Warning: secret pattern detected in tool output; avoid pasting it into shared logs.');
    }
    process.exit(0);
  }

  if (subcommand === 'boot') {
    const { cwd } = readHookInput(input);
    const effectiveCwd = cwd || process.cwd();
    const root = resolveRoot(cliOpts, effectiveCwd);
    if (!isTownSessionContext({ cwd: effectiveCwd, rootDir: root, pane: process.env.HC_TERMINAL_ID, env: process.env })) {
      process.exit(0);
    }
    const lines = readTownBootLines(root, cliOpts.role ?? '');
    process.stdout.write(lines.join('\n') + (lines.length ? '\n' : ''));
    process.exit(0);
  }

  if (subcommand === 'pre-compact') {
    const { cwd } = readHookInput(input);
    const effectiveCwd = cwd || process.cwd();
    const root = resolveRoot(cliOpts, effectiveCwd);
    if (!isTownSessionContext({ cwd: effectiveCwd, rootDir: root, pane: process.env.HC_TERMINAL_ID, env: process.env })) {
      process.exit(0);
    }
    const lines = readTownCompactionLines(root);
    process.stdout.write(lines.join('\n') + (lines.length ? '\n' : ''));
    process.exit(0);
  }

  if (subcommand === 'stop') {
    const decision = evaluateStopHook(input, cliOpts);
    if (cliOpts.hermesFormat) {
      printHermesDecision(decision);
      process.exit(0);
    }
    if (decision.exitCode !== 0) {
      console.error(`[ai-town guard] ${decision.reason}`);
      process.exit(2);
    }
    const { cwd, sessionId } = readHookInput(input);
    const root = resolveRoot(cliOpts, cwd);
    if (!isTownSessionContext({ cwd, rootDir: root, pane: process.env.HC_TERMINAL_ID, env: process.env })) {
      process.exit(0);
    }
    // Interrupted-turn memory gate: skip persist nudge on interrupted or errored turns —
    // partial output is not durable truth (borrowed from Hermes run_agent.py:928 pattern).
    const isInterrupted = input.interrupted === true || input.stop_reason === 'error';
    const touchedPath = path.join(root, 'temp', 'guard', 'touched-files.jsonl');
    if (!isInterrupted && sessionId && fs.existsSync(touchedPath)) {
      try {
        const lines = fs.readFileSync(touchedPath, 'utf8').split(/\r?\n/).filter(Boolean);
        if (lines.some((l) => l.includes(`"sessionId":"${sessionId}"`))) {
          console.error('[ai-town memory] Files changed this session: persist durable lessons via agent-memory store (master/ops) or ## Learning Proposal (builder/scout).');
        }
      } catch {
        // Best-effort memory nudge; never fail stop.
      }
    }
    process.exit(0);
  }

  console.error('[ai-town guard] Usage: guard.ts <pre-tool|post-tool|stop> (hook JSON on stdin)');
  process.exit(2);
}
