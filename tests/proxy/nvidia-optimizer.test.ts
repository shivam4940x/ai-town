import { describe, expect, test, beforeEach } from 'bun:test';
import {
  optimizeChatPayload,
  getOptimizerStats,
  resetOptimizerStats,
  estimateTokens,
} from '../../scripts/nvidia/optimizer.js';
import { logErrorResponse, resolveRequestedModel, DEFAULT_MODEL, FAST_MODEL, MEDIUM_MODEL } from '../../scripts/nvidia/nvidia-proxy-common.js';
import { executeWithRateLimitAndFallback } from '../../scripts/nvidia/rate-limit.js';

describe('nvidia proxy optimizer', () => {
  beforeEach(() => {
    resetOptimizerStats();
  });

  test('bypasses optimization when mode is off', () => {
    const msgs = [
      { role: 'system', content: 'sys\n\n\n\nrule' },
      { role: 'user', content: 'hi' },
    ];
    const res = optimizeChatPayload(msgs, undefined, { mode: 'off' });
    expect(res.metrics.bypassed).toBe(true);
    expect(res.messages).toEqual(msgs);
    expect(getOptimizerStats().bypassed).toBe(1);
  });

  test('deduplicates identical system messages and preserves code blocks', () => {
    const msgs = [
      { role: 'system', content: 'Rule 1\n\n\n\nRule 2' },
      { role: 'system', content: 'Rule 1\n\nRule 2' },
      { role: 'user', content: 'hello\n\n\n\n```ts\nconst a = 1;\n\n\nconst b = 2;\n```' },
      { role: 'assistant', content: 'ok' },
    ];
    const res = optimizeChatPayload(msgs, undefined, { keepRecentTurns: 1 });
    expect(res.messages.filter((m) => m.role === 'system')).toHaveLength(1);
    expect(res.messages[0]?.content).toBe('Rule 1\n\nRule 2');
    // Code block internal blank lines preserved, outer collapsed
    expect(res.messages[1]?.content).toContain('const a = 1;\n\n\nconst b = 2;');
    expect(res.messages[1]?.content).not.toContain('hello\n\n\n\n');
  });

  test('compacts old tool outputs, strips ANSI, deduplicates repeats, keeps recent turns intact', () => {
    const big = `\x1b[32mOK\x1b[0m\n${'line\n'.repeat(500)}`;
    const recentBig = 'RECENT_EXACT_OUTPUT_'.repeat(150);
    const msgs = [
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: big },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c2', content: big },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c3', type: 'function', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c3', content: recentBig },
    ];

    const res = optimizeChatPayload(msgs, undefined, { keepRecentTurns: 1, toolMaxChars: 400 });
    expect(res.messages[1]?.content).not.toContain('\x1b[');
    expect(res.messages[1]?.content.length).toBeLessThanOrEqual(420);
    expect(res.messages[1]?.content).toContain('truncated');
    expect(res.messages[3]?.content).toContain('duplicate of earlier tool output c1');
    expect(res.messages[5]?.content).toBe(recentBig);
    expect(res.metrics.dedupedToolOutputs).toBe(1);
  });

  test('slims tool descriptions and removes examples/$comment while preserving schema', () => {
    const tools = [
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: 'Read a file from disk. ' + 'Extra verbose explanation. '.repeat(20),
          parameters: {
            type: 'object',
            $comment: 'internal note',
            examples: [{ path: '/a' }],
            properties: {
              path: { type: 'string', examples: ['/tmp/x'] },
            },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: { name: 'blocked_tool', description: 'Should be filtered' },
      },
    ];

    const res = optimizeChatPayload([{ role: 'user', content: 'hi' }], tools, {
      toolDescMaxChars: 60,
      toolBlocklist: ['blocked_tool'],
    });
    expect(res.tools).toHaveLength(1);
    expect(res.tools?.[0]?.function.description).toBe('Read a file from disk.');
    expect(res.tools?.[0]?.function.parameters.$comment).toBeUndefined();
    expect(res.tools?.[0]?.function.parameters.examples).toBeUndefined();
    expect(res.tools?.[0]?.function.parameters.properties.path.examples).toBeUndefined();
    expect(res.tools?.[0]?.function.parameters.required).toEqual(['path']);
  });

  test('drops oldest atomic tool-call groups when exceeding token budget without orphaning tool messages', () => {
    const msgs = [
      { role: 'system', content: 'system prompt' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'old1', type: 'function', function: { name: 'a', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'old1', content: 'A'.repeat(2000) },
      { role: 'user', content: 'latest question' },
    ];
    const latestTokens = estimateTokens([msgs[0]!, msgs[3]!]);
    const res = optimizeChatPayload(msgs, undefined, { maxInputTokens: latestTokens + 20 });

    expect(res.metrics.droppedGroups).toBe(1);
    expect(res.messages.map((m) => m.role)).toEqual(['system', 'user']);
  });

  test('pins initial user task turn when dropping older middle turns', () => {
    const msgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'INITIAL_TASK_BRIEF' },
      { role: 'assistant', content: 'reading...' },
      { role: 'user', content: 'A'.repeat(2000) },
      { role: 'user', content: 'latest step' },
    ];
    const targetTokens = estimateTokens([msgs[0]!, msgs[1]!, msgs[4]!]);
    const res = optimizeChatPayload(msgs, undefined, { maxInputTokens: targetTokens + 30 });

    expect(res.metrics.droppedGroups).toBe(2);
    expect(res.messages.map((m) => m.content)).toEqual(['sys', 'INITIAL_TASK_BRIEF', 'latest step']);
  });

  test('logs 3xx, 4xx, and 5xx responses and skips 2xx', async () => {
    const logs: string[] = [];
    const req = new Request('http://127.0.0.1:4099/v1/chat/completions', { method: 'POST' });

    await logErrorResponse(req, new Response('ok', { status: 200 }), 5, (m) => logs.push(m));
    await logErrorResponse(req, new Response('moved', { status: 302 }), 10, (m) => logs.push(m));
    await logErrorResponse(req, new Response('bad request', { status: 400 }), 12, (m) => logs.push(m));
    await logErrorResponse(req, new Response('upstream err', { status: 502 }), 25, (m) => logs.push(m));

    expect(logs).toHaveLength(3);
    expect(logs[0]).toContain('status=302 POST /v1/chat/completions (10ms) body=moved');
    expect(logs[1]).toContain('status=400 POST /v1/chat/completions (12ms) body=bad request');
    expect(logs[2]).toContain('status=502 POST /v1/chat/completions (25ms) body=upstream err');
  });

  test('resolves model aliases and routes claude tiers to fast/medium/default', () => {
    expect(resolveRequestedModel('claude-3-5-haiku-20241022')).toBe(FAST_MODEL);
    expect(resolveRequestedModel('claude-sonnet-4-20250514')).toBe(MEDIUM_MODEL);
    expect(resolveRequestedModel('claude-opus-4')).toBe(DEFAULT_MODEL);
    expect(resolveRequestedModel('lightning')).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect(resolveRequestedModel('kimi')).toBe('moonshotai/kimi-k3.1-pro');
    expect(resolveRequestedModel('minimaxai/minimax-m3.1-flash')).toBe('minimaxai/minimax-m3.1-flash');
  });

  test('retries 429 with backoff and falls back across multiple models', async () => {
    const calls: string[] = [];
    const res = await executeWithRateLimitAndFallback(
      'model-primary',
      async (model) => {
        calls.push(model);
        if (model === 'model-primary') return new Response('rate limit', { status: 429 });
        return new Response('ok', { status: 200 });
      },
      { maxConcurrent: 1, minIntervalMs: 0, maxRetries: 1, baseBackoffMs: 10, fallbackModels: ['model-fallback'] }
    );

    expect(res.response.status).toBe(200);
    expect(res.model).toBe('model-fallback');
    expect(calls).toEqual(['model-primary', 'model-primary', 'model-fallback']);
  });
});
