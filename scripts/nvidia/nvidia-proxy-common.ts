import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const UPSTREAM_BASE = 'https://integrate.api.nvidia.com/v1';

export function loadEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return out;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const ROOT_DIR = path.resolve(import.meta.dir, '..', '..');
const rootEnv = loadEnvFile(path.join(ROOT_DIR, '.env'));
const agentEnv = loadEnvFile(path.join(os.homedir(), '.config', 'nvidia', 'agent.env'));
const localCfgPath = path.join(ROOT_DIR, '.personal', 'local.config.json');

function readUserPreferredModel(): string {
  try {
    if (!fs.existsSync(localCfgPath)) return '';
    const cfg = JSON.parse(fs.readFileSync(localCfgPath, 'utf8'));
    return typeof cfg?.personalization?.nvidiaModel === 'string' ? cfg.personalization.nvidiaModel : '';
  } catch {
    return '';
  }
}

export const DEFAULT_MODEL =
  process.env.NVIDIA_DEFAULT_MODEL ||
  readUserPreferredModel() ||
  rootEnv.NVIDIA_DEFAULT_MODEL ||
  agentEnv.NVIDIA_DEFAULT_MODEL ||
  'moonshotai/kimi-k3.1-pro';
export const PORT = Number(process.env.NVIDIA_PROXY_PORT || rootEnv.NVIDIA_PROXY_PORT || agentEnv.NVIDIA_PROXY_PORT || 4000);

export function resolveApiKey(): string {
  return process.env.NVIDIA_API_KEY || rootEnv.NVIDIA_API_KEY || agentEnv.NVIDIA_API_KEY || '';
}

export const NVIDIA_API_KEY = resolveApiKey();
export function assertApiKey(): void {
  if (!NVIDIA_API_KEY || NVIDIA_API_KEY.includes('<YOUR_API_KEY>')) {
    console.error('Missing NVIDIA_API_KEY in .env, ~/.config/nvidia/agent.env, or environment.');
    process.exit(1);
  }
}

export function sseResponse(body: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}

export function textFromContent(content: any): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return String(content ?? '');
  return content
    .map((c: any) => (typeof c === 'string' ? c : c.text || c.content || ''))
    .filter(Boolean)
    .join('\n');
}

export function toOpenAiToolsFromResponses(tools: any[] = []): any[] {
  return tools
    .filter((t) => t?.type === 'function' && (t.name || t.function?.name))
    .map((t) =>
      t.function
        ? t
        : {
            type: 'function',
            function: {
              name: t.name,
              description: t.description || '',
              parameters: t.parameters || { type: 'object', properties: {} },
            },
          }
    );
}

export function toOpenAiToolsFromAnthropic(tools: any[] = []): any[] {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description || '',
      parameters: t.input_schema || { type: 'object', properties: {} },
    },
  }));
}

export async function callNimChat(
  model: string,
  messages: Array<Record<string, any>>,
  tools?: Array<Record<string, any>>,
  toolChoice?: any
): Promise<Response> {
  const payload: Record<string, any> = { model, messages, stream: false };
  if (tools && tools.length > 0) payload.tools = tools;
  if (toolChoice !== undefined) payload.tool_choice = toolChoice;
  return fetch(`${UPSTREAM_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${NVIDIA_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });
}

export function parseNimToolCalls(content: string): any[] {
  const toolCalls: any[] = [];
  const openRegex = /<\|open\|>argument\s+key="([^"]+)"\s+type="([^"]+)"<\|sep\|>([\s\S]*?)<\|close\|>argument/g;
  let match;
  while ((match = openRegex.exec(content)) !== null) {
    const [, name, type, args] = match;
    if (type === 'string' && args !== undefined) {
      try {
        toolCalls.push({
          type: 'function',
          function: { name, arguments: args.trim() },
        });
      } catch {
        // ignore parse errors
      }
    }
  }
  return toolCalls;
}

export async function handleHealth(req: Request): Promise<Response | null> {
  if (req.method === 'GET' && new URL(req.url).pathname === '/health') {
    return Response.json({ status: 'ok', timestamp: new Date().toISOString() });
  }
  return null;
}