import { UPSTREAM_BASE, NVIDIA_API_KEY, writeProxyLog } from '../nvidia-proxy-common.js';
import { optimizeChatPayload } from '../optimizer.js';
import { optOverrideFromRequest } from './common.js';

export async function handleChatCompletions(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let body: string | undefined = req.method === 'GET' ? undefined : await req.text();

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions' && body) {
    try {
      const parsed = JSON.parse(body) as Record<string, any>;
      if (Array.isArray(parsed.messages)) {
        const { messages, tools, metrics } = optimizeChatPayload(
          parsed.messages,
          parsed.tools,
          optOverrideFromRequest(req)
        );
        if (process.env.NVIDIA_OPT_DEBUG === '1' || metrics.savedChars > 0 || metrics.droppedGroups > 0) {
          writeProxyLog(
            'info',
            `[opt] model=${parsed.model || 'unknown'} mode=${metrics.mode} chars=${metrics.charsIn}->${metrics.charsOut} saved=${metrics.savedChars} est_tok=${metrics.estTokensIn}->${metrics.estTokensOut} dropped=${metrics.droppedGroups}`
          );
        }
        parsed.messages = messages;
        if (tools !== undefined) parsed.tools = tools;
        body = JSON.stringify(parsed);
      }
    } catch {
      // Non-JSON or malformed body falls through unmodified
    }
  }

  return fetch(`${UPSTREAM_BASE}${url.pathname.replace(/^\/v1/, '')}${url.search}`, {
    method: req.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${NVIDIA_API_KEY}`,
    },
    body,
  });
}