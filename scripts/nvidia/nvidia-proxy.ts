import { PORT, DEFAULT_MODEL, assertApiKey, handleHealth, logErrorResponse, writeProxyLog } from './nvidia-proxy-common.js';
import { handleResponses } from './handlers/responses.js';
import { handleMessages } from './handlers/messages.js';
import { handleChatCompletions } from './handlers/chat.js';
import { handleModels } from './handlers/models.js';
import { getOptimizerStats } from './optimizer.js';

assertApiKey();

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  async fetch(req) {
    const started = Date.now();
    const url = new URL(req.url);
    const pathname = url.pathname;
    let res: Response;

    try {
      const health = await handleHealth(req);
      if (health) {
        res = health;
      } else if (req.method === 'GET' && pathname === '/v1/stats') {
        res = Response.json(getOptimizerStats());
      } else if (req.method === 'POST' && pathname === '/v1/responses') {
        res = await handleResponses(req);
      } else if (req.method === 'POST' && pathname === '/v1/messages') {
        res = await handleMessages(req);
      } else if (pathname === '/v1/chat/completions' || pathname === '/v1/models') {
        res = await handleChatCompletions(req);
      } else {
        res = Response.json({ error: { message: 'Not found' } }, { status: 404 });
      }
    } catch (err: any) {
      res = Response.json({ error: { message: err?.message || 'Internal proxy error' } }, { status: 500 });
    }

    await logErrorResponse(req, res, Date.now() - started);
    return res;
  },
});

writeProxyLog('info', `ai-town NVIDIA proxy listening on http://127.0.0.1:${PORT}/v1 (model: ${DEFAULT_MODEL})`);