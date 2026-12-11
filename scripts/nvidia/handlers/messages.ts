import {
  DEFAULT_MODEL,
  callNimChat,
  sseResponse,
  textFromContent,
  toOpenAiToolsFromAnthropic,
  parseNimToolCalls,
  optOverrideFromRequest,
} from './common.js';

export async function handleMessages(req: Request): Promise<Response> {
  const body = (await req.json()) as Record<string, any>;
  const model = body.model?.startsWith('claude') ? DEFAULT_MODEL : body.model || DEFAULT_MODEL;
  const messages: Array<Record<string, any>> = [];
  if (body.system) {
    messages.push({ role: 'system', content: textFromContent(body.system) });
  }

  for (const m of body.messages || []) {
    if (!Array.isArray(m.content)) {
      messages.push({ role: m.role || 'user', content: String(m.content ?? '') });
      continue;
    }
    const toolResults = m.content.filter((c: any) => c.type === 'tool_result');
    const toolUses = m.content.filter((c: any) => c.type === 'tool_use');
    const textParts = m.content.filter((c: any) => c.type === 'text');

    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        messages.push({
          role: 'tool',
          tool_call_id: tr.tool_use_id,
          content: textFromContent(tr.content),
        });
      }
      if (textParts.length > 0) {
        messages.push({ role: 'user', content: textFromContent(textParts) });
      }
    } else if (toolUses.length > 0) {
      messages.push({
        role: 'assistant',
        content: textParts.length > 0 ? textFromContent(textParts) : null,
        tool_calls: toolUses.map((tu: any) => ({
          id: tu.id,
          type: 'function',
          function: { name: tu.name, arguments: JSON.stringify(tu.input ?? {}) },
        })),
      });
    } else {
      messages.push({ role: m.role || 'user', content: textFromContent(m.content) });
    }
  }

  const tools = toOpenAiToolsFromAnthropic(body.tools);
  const upstream = await callNimChat(model, messages, tools, undefined, optOverrideFromRequest(req));
  const data = (await upstream.json()) as any;
  if (!upstream.ok) return Response.json(data, { status: upstream.status });

  const choiceMsg = data.choices?.[0]?.message || {};
  const text = choiceMsg.content ?? '';
  const toolCalls: any[] = choiceMsg.tool_calls || [];
  const content: any[] = [];
  if (text) content.push({ type: 'text', text });
  for (const tc of toolCalls) {
    let parsedInput: Record<string, any> = {};
    try {
      parsedInput = JSON.parse(tc.function?.arguments || '{' + '}');
    } catch {
      parsedInput = {};
    }
    content.push({
      type: 'tool_use',
      id: tc.id || `toolu_${crypto.randomUUID()}`,
      name: tc.function?.name,
      input: parsedInput,
    });
  }
  if (content.length === 0) content.push({ type: 'text', text: '' });

  // Fallback: parse NIM tool call format if no structured tool_calls
  if (toolCalls.length === 0 && text) {
    const parsed = parseNimToolCalls(text);
    for (const tc of parsed) {
      let parsedInput: Record<string, any> = {};
      try {
        parsedInput = JSON.parse(tc.function.arguments);
      } catch {
        parsedInput = {};
      }
      content.push({
        type: 'tool_use',
        id: `toolu_${crypto.randomUUID()}`,
        name: tc.function.name,
        input: parsedInput,
      });
    }
  }

  const stop_reason = content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn';
  const msgId = `msg_${crypto.randomUUID()}`;
  const usage = {
    input_tokens: data.usage?.prompt_tokens ?? 0,
    output_tokens: data.usage?.completion_tokens ?? 0,
  };

  if (body.stream) {
    const events: string[] = [
      `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: msgId, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage } })}\n\n`,
    ];
    content.forEach((block, idx) => {
      if (block.type === 'text') {
        events.push(
          `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: idx, content_block: { type: 'text', text: '' } })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: idx, delta: { type: 'text_delta', text: block.text } })}\n\n`,
          `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: idx })}\n\n`
        );
      } else if (block.type === 'tool_use') {
        events.push(
          `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: idx, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: idx, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })}\n\n`,
          `event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: idx })}\n\n`
        );
      }
    });
    events.push(
      `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })}\n\n`,
      `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`
    );
    return sseResponse(events.join(''));
  }

  return Response.json({ id: msgId, type: 'message', role: 'assistant', model, content, stop_reason, usage });
}