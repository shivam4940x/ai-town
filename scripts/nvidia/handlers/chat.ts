import { UPSTREAM_BASE, NVIDIA_API_KEY, writeProxyLog, resolveRequestedModel } from '../nvidia-proxy-common.js';
import { optimizeChatPayload } from '../optimizer.js';
import { executeWithRateLimitAndFallback } from '../rate-limit.js';
import { optOverrideFromRequest } from './common.js';

export async function handleChatCompletions(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawBody: string | undefined = req.method === 'GET' ? undefined : await req.text();

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions' && rawBody) {
    try {
      const parsed = JSON.parse(rawBody) as Record<string, any>;
      if (Array.isArray(parsed.messages)) {
        const primaryModel = resolveRequestedModel(parsed.model);
        const { messages, tools, metrics } = optimizeChatPayload(
          parsed.messages,
          parsed.tools,
          optOverrideFromRequest(req)
        );
        if (process.env.NVIDIA_OPT_DEBUG === '1' || metrics.savedChars > 0 || metrics.droppedGroups > 0) {
          writeProxyLog(
            'info',
            `[opt] model=${primaryModel} mode=${metrics.mode} chars=${metrics.charsIn}->${metrics.charsOut} saved=${metrics.savedChars} est_tok=${metrics.estTokensIn}->${metrics.estTokensOut} dropped=${metrics.droppedGroups}`
          );
        }
        parsed.messages = messages;
        if (tools !== undefined) parsed.tools = tools;

        const { response } = await executeWithRateLimitAndFallback(primaryModel, (activeModel) =>
          fetch(`${UPSTREAM_BASE}${url.pathname.replace(/^\/v1/, '')}${url.search}`, {
            method: req.method,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${NVIDIA_API_KEY}`,
            },
            body: JSON.stringify({ ...parsed, model: activeModel }),
          })
        );
        return response;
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
    body: rawBody,
  });
}