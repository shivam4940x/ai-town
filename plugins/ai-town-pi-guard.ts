import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = "{{AI_TOWN_ROOT}}";
const ROLE = "{{PI_ROLE}}";
const GUARD = path.join(ROOT, 'scripts', 'cli', 'guard.ts');

interface PiToolEvent {
  toolName: string;
  input?: Record<string, unknown>;
}

interface PiExtensionApi {
  on(
    event: 'tool_call',
    handler: (event: PiToolEvent) => { block: boolean; reason: string } | undefined,
  ): void;
}

export default function (pi: PiExtensionApi) {
  pi.on('tool_call', (event) => {
    const payload = JSON.stringify({
      toolName: event.toolName,
      toolInput: event.input ?? {},
      cwd: process.cwd(),
    });

    const res = spawnSync('bun', [GUARD, 'pre-tool', '--role', ROLE, '--format', 'pi'], {
      input: payload,
      encoding: 'utf8',
      timeout: 10000,
    });

    if (res.error) {
      return { block: true, reason: `ai-town guard failed to start: ${res.error.message}` };
    }

    let out: { decision?: string; reason?: string } = {};
    try {
      out = JSON.parse(res.stdout || '{}') as { decision?: string; reason?: string };
    } catch {
      out = {};
    }

    if (out.decision === 'block') {
      return { block: true, reason: out.reason || 'blocked by ai-town guardrails' };
    }
    if (res.status !== 0 && !out.decision) {
      return { block: true, reason: `ai-town guard exited ${res.status}` };
    }
    return undefined;
  });
}
