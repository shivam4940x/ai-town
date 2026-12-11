import { UPSTREAM_BASE, DEFAULT_MODEL, NVIDIA_API_KEY } from '../nvidia-proxy-common.js';

export { DEFAULT_MODEL };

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