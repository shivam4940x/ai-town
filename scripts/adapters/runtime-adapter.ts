import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_INTEGRATIONS, getRootDir, loadLocalConfig, resolveCommand } from '../lib/common.js';

const DEFAULT_HC_TIMEOUT_MS = 4000;

function tailLines(text: any, lines: any) {
  if (!text) return '';
  if (!Number.isFinite(lines) || lines <= 0) return '';
  const trimmed = text.replace(/(?:\r?\n)+$/, '');
  if (!trimmed) return '';
  const all = trimmed.split(/\r?\n/);
  return all.slice(-lines).join('\n');
}

function formatManualCommand(command: any, args: any, taskPrompt: any) {
  const parts = [command, ...args].filter(Boolean);
  const base = parts.join(' ').trim();
  if (!base && taskPrompt) return taskPrompt;
  return taskPrompt ? `${base} — ${taskPrompt}` : base;
}

function defaultRunner(bin: any, args: any, opts: any = {}) {
  const res = spawnSync(bin, args, {
    cwd: opts.cwd,
    encoding: 'utf8',
    timeout: opts.timeout,
    shell: Boolean(opts.shell),
  });
  return {
    status: res.status,
    stdout: typeof res.stdout === 'string' ? res.stdout : '',
    stderr: typeof res.stderr === 'string' ? res.stderr : '',
    error: res.error ?? null,
    timedOut: (res.error as NodeJS.ErrnoException | null)?.code === 'ETIMEDOUT',
  };
}

function parseJsonSafe(raw: any) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw.trim());
  } catch {
    return null;
  }
}

function extractPipeErrorMessage(res: any) {
  const raw = [res.stderr, res.stdout, res.error?.message].filter(Boolean).join('\n').trim();
  const parsed = parseJsonSafe(res.stderr) ?? parseJsonSafe(res.stdout);
  if (parsed?.error?.message) {
    return parsed.error.message;
  }
  return raw;
}

/** Create a RuntimeAdapter wrapping optional HERDR (hc.exe) with a Windows shell/manual fallback. */
export function createRuntimeAdapter(opts: any = {}) {
  const root = opts.root ? path.resolve(opts.root) : getRootDir();
  const config = opts.config ?? loadLocalConfig(root);
  const herdrCfg = { ...DEFAULT_INTEGRATIONS.herdr, ...(config.integrations?.herdr || {}) };
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_HC_TIMEOUT_MS;
  const commandResolver = opts.commandResolver ?? resolveCommand;
  const runner =
    opts.runner ??
    (opts.executor
      ? (bin: any, args: any, runOpts: any) => {
          const r = opts.executor(bin, args, runOpts);
          return {
            status: r.status,
            stdout: typeof r.stdout === 'string' ? r.stdout : '',
            stderr: typeof r.stderr === 'string' ? r.stderr : '',
            error: r.error ?? null,
            timedOut: (r.error as NodeJS.ErrnoException | null)?.code === 'ETIMEDOUT',
          };
        }
      : defaultRunner);

  const sessions = new Map();
  let counter = 0;

  function requireSession(target: any) {
    const key = typeof target === 'string' ? target.trim() : '';
    const session = sessions.get(key);
    if (!session) {
      throw new Error(`Unknown runtime session "${target}"`);
    }
    return session;
  }

  function probe() {
    if (!herdrCfg.enabled) {
      return {
        available: false,
        runtime: 'shell',
        state: 'DISABLED',
        preferred: 'shell',
        herdrEnabled: false,
        herdrDetected: false,
        herdrPath: null,
        healthy: true,
        degraded: false,
        reason: 'HERDR disabled in config — using Windows manual/shell fallback',
      };
    }

    const hcPath = commandResolver('hc');
    if (!hcPath) {
      return {
        available: false,
        runtime: 'shell',
        state: 'MISSING',
        preferred: 'herdr',
        herdrEnabled: true,
        herdrDetected: false,
        herdrPath: null,
        healthy: false,
        degraded: false,
        reason: 'hc not found on PATH',
      };
    }

    const res = runner(hcPath, ['ls', '--json'], { cwd: root, timeout: timeoutMs });
    const timedOut = Boolean(res.timedOut || res.error?.code === 'ETIMEDOUT');
    const detail = extractPipeErrorMessage(res);

    if (timedOut) {
      return {
        available: false,
        runtime: 'shell',
        state: 'DEGRADED',
        preferred: 'herdr',
        herdrEnabled: true,
        herdrDetected: true,
        herdrPath: hcPath,
        healthy: false,
        degraded: true,
        reason: `hc ls --json timed out after ${timeoutMs}ms — using Windows manual/shell fallback`,
      };
    }

    if (res.error || res.status !== 0) {
      return {
        available: false,
        runtime: 'shell',
        state: 'DEGRADED',
        preferred: 'herdr',
        herdrEnabled: true,
        herdrDetected: true,
        herdrPath: hcPath,
        healthy: false,
        degraded: true,
        reason: detail || `hc ls --json failed (exit ${res.status ?? 1})`,
      };
    }

    return {
      available: true,
      runtime: 'herdr',
      state: 'READY',
      preferred: 'herdr',
      herdrEnabled: true,
      herdrDetected: true,
      herdrPath: hcPath,
      healthy: true,
      degraded: false,
      reason: 'hc.exe ready',
    };
  }

  function resolveActiveRuntime() {
    if (opts.mode === 'shell') {
      return { runtime: 'shell', hcPath: null };
    }
    const status = probe();
    return { runtime: status.runtime, hcPath: status.herdrPath };
  }

  function spawnShell(spec: any = {}) {
    counter += 1;
    const id =
      typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim() : `shell-${counter}`;
    if (sessions.has(id)) {
      throw new Error(`Runtime session "${id}" already exists`);
    }

    const cwd = spec.cwd ? path.resolve(spec.cwd) : root;
    const command = typeof spec.command === 'string' ? spec.command.trim() : '';
    const args = Array.isArray(spec.args) ? spec.args.map(String) : [];
    const taskPrompt = typeof spec.taskPrompt === 'string' ? spec.taskPrompt : '';
    const bg = Boolean(spec.bg);

    if (command && !bg) {
      const res = runner(command, args, {
        cwd,
        timeout: spec.timeoutMs ?? timeoutMs,
        shell: Boolean(spec.shell),
      });
      const stdout = typeof res.stdout === 'string' ? res.stdout : '';
      const stderr = typeof res.stderr === 'string' ? res.stderr : '';
      const errMsg = res.error ? res.error.message : '';
      const output = [stdout, stderr, errMsg].filter(Boolean).join(stdout || stderr ? '\n' : '');
      const exitCode = typeof res.status === 'number' ? res.status : 1;
      const status = !res.error && exitCode === 0 ? 'done' : 'error';

      const record = {
        id,
        name: id,
        runtime: 'shell',
        mode: 'exec',
        status,
        cwd,
        command,
        args,
        exitCode,
        output,
        messages: [],
      };
      sessions.set(id, record);
      return {
        id,
        name: id,
        runtime: 'shell',
        mode: 'exec',
        status,
        exitCode,
        output,
      };
    }

    const manualCommand = formatManualCommand(command, args, taskPrompt);
    const record = {
      id,
      name: id,
      runtime: 'shell',
      mode: 'manual',
      status: 'manual',
      cwd,
      command,
      args,
      taskPrompt,
      manualCommand,
      exitCode: null,
      output: manualCommand ? `[manual] Run in terminal (${cwd}): ${manualCommand}` : '',
      messages: [],
    };
    sessions.set(id, record);
    return {
      id,
      name: id,
      runtime: 'shell',
      mode: 'manual',
      status: 'manual',
      manualCommand,
      reason: 'Interactive/background PTY requires hc.exe; recorded for manual execution',
    };
  }

  return {
    /** Probe HERDR (hc.exe) availability and return READY / MISSING / DEGRADED / DISABLED. */
    probe,

    /** Spawn a terminal via hc.exe when READY, or fall back to Windows shell/manual execution. */
    spawn(spec: any = {}) {
      const { runtime, hcPath } = resolveActiveRuntime();
      if (runtime !== 'herdr') {
        return spawnShell(spec);
      }

      const cwd = spec.cwd ? path.resolve(spec.cwd) : root;
      const command = typeof spec.command === 'string' ? spec.command.trim() : '';
      const args = Array.isArray(spec.args) ? spec.args.map(String) : [];
      const taskPrompt = typeof spec.taskPrompt === 'string' ? spec.taskPrompt : '';
      const bg = spec.bg !== false;

      const argv = ['run', '--json'];
      if (bg) argv.push('--bg');
      if (typeof spec.name === 'string' && spec.name.trim()) {
        argv.push('--name', spec.name.trim());
      }
      argv.push('--cwd', cwd);
      if (spec.labels && typeof spec.labels === 'object') {
        for (const [k, v] of Object.entries(spec.labels)) {
          argv.push('--label', `${k}=${v}`);
        }
      }
      if (command) argv.push(command, ...args);
      if (taskPrompt) argv.push(taskPrompt);

      const masterPaneId =
        (typeof spec.masterPaneId === 'string' && spec.masterPaneId.trim()) ||
        (typeof process.env.HC_TERMINAL_ID === 'string' && process.env.HC_TERMINAL_ID.trim()) ||
        '';
      const childEnv = {
        ...process.env,
        AI_TOWN_ROOT: root,
        ...(masterPaneId ? { HC_TERMINAL_ID: masterPaneId } : {}),
        ...(spec.env && typeof spec.env === 'object' ? spec.env : {}),
      };
      const res = runner(hcPath, argv, { cwd, timeout: spec.timeoutMs ?? timeoutMs, env: childEnv });
      const parsed = parseJsonSafe(res.stdout);
      const id =
        parsed?.id ||
        parsed?.terminal?.id ||
        (typeof spec.name === 'string' && spec.name.trim()) ||
        null;

      return {
        id,
        name: parsed?.name || parsed?.terminal?.name || spec.name || id,
        runtime: 'herdr',
        mode: bg ? 'bg' : 'fg',
        status: res.status === 0 && !res.error ? parsed?.status || 'running' : 'error',
        firstMessage: parsed?.first_message ?? null,
        output: res.stdout || res.stderr || res.error?.message || '',
        raw: parsed,
      };
    },

    /** Send text into a live hc terminal, or queue manually in shell fallback mode. */
    send(target: any, text: any, sendOpts: any = {}) {
      const { runtime, hcPath } = resolveActiveRuntime();
      if (runtime !== 'herdr') {
        const session = requireSession(target);
        const message = String(text ?? '');
        session.messages.push(message);
        return {
          sent: false,
          runtime: 'shell',
          mode: session.mode,
          target: session.id,
          text: message,
          reason: 'Manual/shell fallback cannot inject input into a live terminal; deliver manually',
        };
      }

      const argv = ['send', '--json'];
      if (sendOpts.force) argv.push('--force');
      if (sendOpts.ifStatus) argv.push('--if', String(sendOpts.ifStatus));
      if (sendOpts.wait) argv.push('--wait');
      if (sendOpts.timeout) argv.push('--timeout', String(sendOpts.timeout));
      argv.push(String(target), String(text ?? ''));

      const res = runner(hcPath, argv, { cwd: root, timeout: sendOpts.timeoutMs ?? timeoutMs });
      const parsed = parseJsonSafe(res.stdout);
      return {
        sent: res.status === 0 && !res.error,
        runtime: 'herdr',
        target: String(target),
        text: String(text ?? ''),
        output: res.stdout || res.stderr || res.error?.message || '',
        raw: parsed,
      };
    },

    /** Wait on an hc terminal/children, or return completion state for shell fallback sessions. */
    wait(target: any, waitOpts: any = {}) {
      const { runtime, hcPath } = resolveActiveRuntime();
      if (runtime !== 'herdr') {
        const session = requireSession(target);
        if (session.mode === 'exec') {
          return {
            done: true,
            runtime: 'shell',
            target: session.id,
            status: session.status,
            exitCode: session.exitCode,
          };
        }
        return {
          done: false,
          runtime: 'shell',
          target: session.id,
          status: session.status,
          reason: 'Manual session cannot be awaited programmatically without hc.exe',
        };
      }

      const argv = ['wait', '--json'];
      if (waitOpts.children) argv.push('--children', String(waitOpts.children));
      if (waitOpts.output) argv.push('--output', String(waitOpts.output));
      if (waitOpts.timeout) argv.push('--timeout', String(waitOpts.timeout));
      if (target && !waitOpts.children) argv.push(String(target));

      const res = runner(hcPath, argv, { cwd: root, timeout: waitOpts.timeoutMs ?? timeoutMs });
      const parsed = parseJsonSafe(res.stdout);
      return {
        done: res.status === 0 && !res.error,
        runtime: 'herdr',
        target: target ?? null,
        reason: parsed?.reason ?? null,
        status: parsed?.status ?? (res.status === 0 ? 'done' : 'error'),
        exitCode: parsed?.exit_code ?? null,
        raw: parsed,
      };
    },

    /** Read screen/scrollback from an hc terminal, or captured output in shell fallback mode. */
    read(target: any, lines: any = 100) {
      const { runtime, hcPath } = resolveActiveRuntime();
      if (runtime !== 'herdr') {
        const session = requireSession(target);
        return {
          target: session.id,
          runtime: 'shell',
          status: session.status,
          output: tailLines(session.output, lines),
        };
      }

      const res = runner(hcPath, ['read', '--lines', String(lines), String(target)], {
        cwd: root,
        timeout: timeoutMs,
      });
      return {
        target: String(target),
        runtime: 'herdr',
        status: res.status === 0 && !res.error ? 'ok' : 'error',
        output: res.stdout || res.stderr || res.error?.message || '',
      };
    },

    /** List live hc terminals, or sessions tracked in shell fallback mode. */
    list() {
      const { runtime, hcPath } = resolveActiveRuntime();
      if (runtime !== 'herdr') {
        return [...sessions.values()].map((s: any) => ({
          id: s.id,
          name: s.name,
          runtime: s.runtime,
          mode: s.mode,
          status: s.status,
          cwd: s.cwd,
        }));
      }

      const res = runner(hcPath, ['ls', '--json'], { cwd: root, timeout: timeoutMs });
      if (res.status !== 0 || res.error) {
        return [];
      }
      const parsed = parseJsonSafe(res.stdout);
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.terminals)
          ? parsed.terminals
          : [];
      return rows.map((t: any) => ({
        id: t.id ?? null,
        name: t.name ?? null,
        runtime: 'herdr',
        status: t.status ?? t.state ?? 'unknown',
        cwd: t.foreground?.cwd ?? t.cwd ?? null,
        raw: t,
      }));
    },
  };
}
