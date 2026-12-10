import { PORT, handleHealth } from './nvidia-proxy-common.js';
import { handleResponses } from './handlers/responses.js';
import { handleMessages } from './handlers/messages.js';
import { handleChatCompletions } from './handlers/chat.js';
import { handleModels } from './handlers/models.js';

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    // Health check
    const health = await handleHealth(req);
    if (health) return health;

    if (req.method === 'POST' && pathname === '/v1/responses') {
      return handleResponses(req);
    }

    if (req.method === 'POST' && pathname === '/v1/messages') {
      return handleMessages(req);
    }

    if (pathname === '/v1/chat/completions' || pathname === '/v1/models') {
      return handleChatCompletions(req);
    }

    return Response.json({ error: { message: 'Not found' } }, { status: 404 });
  },
});

console.log(`ai-town NVIDIA proxy listening on http://127.0.0.1:${PORT}/v1 (model: ${process.env.NVIDIA_DEFAULT_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b'})`);