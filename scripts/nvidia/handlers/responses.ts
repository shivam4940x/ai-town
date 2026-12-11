import {
  DEFAULT_MODEL,
  resolveRequestedModel,
  callNimChat,
  sseResponse,
  textFromContent,
  toOpenAiToolsFromResponses,
  parseNimToolCalls,
  optOverrideFromRequest,
} from './common.js';

export async function handleResponses(req: Request): Promise<Response> {
  const body = (await req.json()) as Record<string, any>;
  const model = resolveRequestedModel(body.model);
  const messages: Array<Record<string, any>> = [];
  if (body.instructions) messages.push({ role: 'system', content: String(body.instructions) });

  if (typeof body.input === 'string') {
    messages.push({ role: 'user', content: body.input });
  } else if (Array.isArray(body.input)) {
    for (const item of body.input) {
      if (typeof item === 'string') {
        messages.push({ role: 'user', content: item });
      } else if (item?.type === 'function_call') {
        messages.push({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: item.call_id || item.id || `call_${crypto.randomUUID()}`,
              type: 'function',
              function: { name: item.name, arguments: item.arguments || '{' + '}' },
            },
          ],
        });
      } else if (item?.type === 'function_call_output') {
        messages.push({
          role: 'tool',
          tool_call_id: item.call_id,
          content: typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? ''),
        });
      } else if (item?.content !== undefined) {
        messages.push({ role: item.role || 'user', content: textFromContent(item.content) });
      }
    }
  }

  const tools = toOpenAiToolsFromResponses(body.tools);
  const upstream = await callNimChat(model, messages, tools, body.tool_choice, optOverrideFromRequest(req));
  const data = (await upstream.json()) as any;
  if (!upstream.ok) return Response.json(data, { status: upstream.status });

  const choiceMsg = data.choices?.[0]?.message || {};
  const text = choiceMsg.content ?? '';
  const toolCalls: any[] = choiceMsg.tool_calls || [];
  const respId = `resp_${crypto.randomUUID()}`;
  const output: any[] = [];

  if (text) {
    output.push({
      id: `msg_${crypto.randomUUID()}`,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text, annotations: [] }],
    });
  }
  for (const tc of toolCalls) {
    output.push({
      id: `fc_${crypto.randomUUID()}`,
      type: 'function_call',
      call_id: tc.id || `call_${crypto.randomUUID()}`,
      name: tc.function?.name,
      arguments: tc.function?.arguments || '{' + '}',
      status: 'completed',
    });
  }

  // Fallback: parse NIM tool call format if no structured tool_calls
  if (toolCalls.length === 0 && text) {
    const parsed = parseNimToolCalls(text);
    for (const tc of parsed) {
      output.push({
        id: `fc_${crypto.randomUUID()}`,
        type: 'function_call',
        call_id: `call_${crypto.randomUUID()}`,
        name: tc.function.name,
        arguments: tc.function.arguments,
        status: 'completed',
      });
    }
  }

  const responseObj = {
    id: respId,
    object: 'response',
    status: 'completed',
    model,
    output,
    usage: {
      input_tokens: data.usage?.prompt_tokens ?? 0,
      output_tokens: data.usage?.completion_tokens ?? 0,
      total_tokens: data.usage?.total_tokens ?? 0,
    },
  };

  if (body.stream !== false) {
    const events: string[] = [
      `event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { ...responseObj, status: 'in_progress', output: [] } })}\n\n`,
    ];
    output.forEach((item, idx) => {
      if (item.type === 'message') {
        const msgText = item.content[0].text;
        events.push(
          `event: response.output_item.added\ndata: ${JSON.stringify({ type: 'response.output_item.added', output_index: idx, item: { ...item, status: 'in_progress', content: [] } })}\n\n`,
          `event: response.content_part.added\ndata: ${JSON.stringify({ type: 'response.content_part.added', item_id: item.id, output_index: idx, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } })}\n\n`,
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', item_id: item.id, output_index: idx, content_index: 0, delta: msgText })}\n\n`,
          `event: response.output_text.done\ndata: ${JSON.stringify({ type: 'response.output_text.done', item_id: item.id, output_index: idx, content_index: 0, text: msgText })}\n\n`,
          `event: response.content_part.done\ndata: ${JSON.stringify({ type: 'response.content_part.done', item_id: item.id, output_index: idx, content_index: 0, part: item.content[0] })}\n\n`,
          `event: response.output_item.done\ndata: ${JSON.stringify({ type: 'response.output_item.done', output_index: idx, item })}\n\n`
        );
      } else if (item.type === 'function_call') {
        events.push(
          `event: response.output_item.added\ndata: ${JSON.stringify({ type: 'response.output_item.added', output_index: idx, item: { ...item, status: 'in_progress', arguments: '' } })}\n\n`,
          `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: item.id, output_index: idx, delta: item.arguments })}\n\n`,
          `event: response.function_call_arguments.done\ndata: ${JSON.stringify({ type: 'response.function_call_arguments.done', item_id: item.id, output_index: idx, arguments: item.arguments })}\n\n`,
          `event: response.output_item.done\ndata: ${JSON.stringify({ type: 'response.output_item.done', output_index: idx, item })}\n\n`
        );
      }
    });
    events.push(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: responseObj })}\n\n`);
    return sseResponse(events.join(''));
  }
  return Response.json(responseObj);
}