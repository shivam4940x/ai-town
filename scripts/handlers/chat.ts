import { UPSTREAM_BASE, NVIDIA_API_KEY } from '../nvidia-proxy-common.js';

export async function handleChatCompletions(req: Request): Promise<Response> {
  const url = new URL(req.url);
  return fetch(`${UPSTREAM_BASE}${url.pathname.replace(/^\/v1/, '')}${url.search}`, {
    method: req.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${NVIDIA_API_KEY}`,
    },
    body: req.method === 'GET' ? undefined : await req.text(),
  });
}