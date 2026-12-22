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
  'nvidia/nemotron-3.5-lightning-30b-a3b';
export const FAST_MODEL =
  process.env.NVIDIA_FAST_MODEL ||
  rootEnv.NVIDIA_FAST_MODEL ||
  agentEnv.NVIDIA_FAST_MODEL ||
  'nvidia/nemotron-3.5-lightning-30b-a3b';
export const MEDIUM_MODEL =
  process.env.NVIDIA_MEDIUM_MODEL ||
  rootEnv.NVIDIA_MEDIUM_MODEL ||
  agentEnv.NVIDIA_MEDIUM_MODEL ||
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
export const PORT = Number(process.env.NVIDIA_PROXY_PORT || rootEnv.NVIDIA_PROXY_PORT || agentEnv.NVIDIA_PROXY_PORT || 4000);

function loadModelAliases(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const modelsPath = path.join(ROOT_DIR, 'configs', 'nvidia-models.json');
    if (!fs.existsSync(modelsPath)) return map;
    const data = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
    for (const m of data?.models || []) {
      if (m?.alias && m?.id) map.set(String(m.alias).toLowerCase(), String(m.id));
    }
  } catch {
    // ignore invalid models file
  }
  return map;
}

const MODEL_ALIASES = loadModelAliases();

/** Resolve model aliases (e.g. `lightning`, `kimi`) and Claude tier names (`haiku` -> FAST_MODEL). */
export function resolveRequestedModel(requested?: string): string {
  const raw = (requested || '').trim();
  if (!raw) return DEFAULT_MODEL;
  const lower = raw.toLowerCase();
  if (MODEL_ALIASES.has(lower)) return MODEL_ALIASES.get(lower)!;
  if (lower.includes('haiku')) return FAST_MODEL;
  if (lower.includes('sonnet')) return MEDIUM_MODEL;
  if (lower.startsWith('claude')) return DEFAULT_MODEL;
  return raw;
}
export const PROXY_LOG_FILE = process.env.NVIDIA_PROXY_LOG_FILE || path.join(ROOT_DIR, 'proxy.log');

export function writeProxyLog(level: 'info' | 'error', msg: string): void {
  const line = `${new Date().toISOString()} ${msg}`;
  if (level === 'error') console.error(line);
  else console.log(line);
  try {
    fs.mkdirSync(path.dirname(PROXY_LOG_FILE), { recursive: true });
    fs.appendFileSync(PROXY_LOG_FILE, `${line}\n`, 'utf8');
  } catch {
    // ignore log file write failure
  }
}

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

/** Log any 3xx/4xx/5xx proxy response with a bounded, single-line body snippet. */
export async function logErrorResponse(
  req: Request,
  res: Response,
  durationMs: number,
  logger: (msg: string) => void = (m) => writeProxyLog('error', m)
): Promise<void> {
  if (res.status < 300) return;
  const pathname = new URL(req.url).pathname;
  let snippet = '';
  try {
    const raw = (await res.clone().text()).replace(/\s+/g, ' ').trim();
    if (raw) snippet = ` body=${raw.length > 300 ? `${raw.slice(0, 300)}...` : raw}`;
  } catch {
    // ignore unreadable body
  }
  logger(`[err] status=${res.status} ${req.method} ${pathname} (${durationMs}ms)${snippet}`);
}