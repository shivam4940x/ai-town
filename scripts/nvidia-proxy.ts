import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const UPSTREAM_BASE = "https://integrate.api.nvidia.com/v1";
const DEFAULT_MODEL = process.env.NVIDIA_DEFAULT_MODEL || "nvidia/nemotron-3-ultra-550b-a55b";
const PORT = Number(process.env.NVIDIA_PROXY_PORT || 4000);

function loadEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return out;
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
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

function resolveApiKey(): string {
  const rootEnv = loadEnvFile(path.resolve(import.meta.dir, "..", ".env"));
  const agentEnv = loadEnvFile(path.join(os.homedir(), ".config", "nvidia", "agent.env"));
  return rootEnv.NVIDIA_API_KEY || agentEnv.NVIDIA_API_KEY || process.env.NVIDIA_API_KEY || "";
}

const NVIDIA_API_KEY = resolveApiKey();
if (!NVIDIA_API_KEY || NVIDIA_API_KEY.includes("<YOUR_API_KEY>")) {
  console.error("Missing NVIDIA_API_KEY in .env, ~/.config/nvidia/agent.env, or environment.");
  process.exit(1);
}

async function callNimChat(
  model: string,
  messages: Array<Record<string, any>>,
  tools?: Array<Record<string, any>>,
  tool_choice?: any
) {
  const payload: Record<string, any> = { model, messages, stream: false };
  if (tools && tools.length > 0) payload.tools = tools;
  if (tool_choice !== undefined) payload.tool_choice = tool_choice;
  return fetch(`${UPSTREAM_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${NVIDIA_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });
}

function sseResponse(body: string) {
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

function textFromContent(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  return content
    .map((c: any) => (typeof c === "string" ? c : c.text || c.content || ""))
    .filter(Boolean)
    .join("\n");
}

function toOpenAiToolsFromResponses(tools: any[] = []) {
  return tools
    .filter((t) => t?.type === "function" && (t.name || t.function?.name))
    .map((t) =>
      t.function
        ? t
        : {
            type: "function",
            function: {
              name: t.name,
              description: t.description || "",
              parameters: t.parameters || { type: "object", properties: {} },
            },
          }
    );
}

function toOpenAiToolsFromAnthropic(tools: any[] = []) {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description || "",
      parameters: t.input_schema || { type: "object", properties: {} },
    },
  }));
}

Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "POST" && url.pathname === "/v1/responses") {
      const body = (await req.json()) as Record<string, any>;
      const model = body.model || DEFAULT_MODEL;
      const messages: Array<Record<string, any>> = [];
      if (body.instructions) messages.push({ role: "system", content: String(body.instructions) });

      if (typeof body.input === "string") {
        messages.push({ role: "user", content: body.input });
      } else if (Array.isArray(body.input)) {
        for (const item of body.input) {
          if (typeof item === "string") {
            messages.push({ role: "user", content: item });
          } else if (item?.type === "function_call") {
            messages.push({
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: item.call_id || item.id || `call_${crypto.randomUUID()}`,
                  type: "function",
                  function: { name: item.name, arguments: item.arguments || "{}" },
                },
              ],
            });
          } else if (item?.type === "function_call_output") {
            messages.push({
              role: "tool",
              tool_call_id: item.call_id,
              content: typeof item.output === "string" ? item.output : JSON.stringify(item.output ?? ""),
            });
          } else if (item?.content !== undefined) {
            messages.push({ role: item.role || "user", content: textFromContent(item.content) });
          }
        }
      }

      const tools = toOpenAiToolsFromResponses(body.tools);
      const upstream = await callNimChat(model, messages, tools, body.tool_choice);
      const data = (await upstream.json()) as any;
      if (!upstream.ok) return Response.json(data, { status: upstream.status });

      const choiceMsg = data.choices?.[0]?.message || {};
      const text = choiceMsg.content ?? "";
      const toolCalls: any[] = choiceMsg.tool_calls || [];
      const respId = `resp_${crypto.randomUUID()}`;
      const output: any[] = [];

      if (text) {
        output.push({
          id: `msg_${crypto.randomUUID()}`,
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text, annotations: [] }],
        });
      }
      for (const tc of toolCalls) {
        output.push({
          id: `fc_${crypto.randomUUID()}`,
          type: "function_call",
          call_id: tc.id || `call_${crypto.randomUUID()}`,
          name: tc.function?.name,
          arguments: tc.function?.arguments || "{}",
          status: "completed",
        });
      }

      const responseObj = {
        id: respId,
        object: "response",
        status: "completed",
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
          `event: response.created\ndata: ${JSON.stringify({ type: "response.created", response: { ...responseObj, status: "in_progress", output: [] } })}\n\n`,
        ];
        output.forEach((item, idx) => {
          if (item.type === "message") {
            const msgText = item.content[0].text;
            events.push(
              `event: response.output_item.added\ndata: ${JSON.stringify({ type: "response.output_item.added", output_index: idx, item: { ...item, status: "in_progress", content: [] } })}\n\n`,
              `event: response.content_part.added\ndata: ${JSON.stringify({ type: "response.content_part.added", item_id: item.id, output_index: idx, content_index: 0, part: { type: "output_text", text: "", annotations: [] } })}\n\n`,
              `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", item_id: item.id, output_index: idx, content_index: 0, delta: msgText })}\n\n`,
              `event: response.output_text.done\ndata: ${JSON.stringify({ type: "response.output_text.done", item_id: item.id, output_index: idx, content_index: 0, text: msgText })}\n\n`,
              `event: response.content_part.done\ndata: ${JSON.stringify({ type: "response.content_part.done", item_id: item.id, output_index: idx, content_index: 0, part: item.content[0] })}\n\n`,
              `event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", output_index: idx, item })}\n\n`
            );
          } else if (item.type === "function_call") {
            events.push(
              `event: response.output_item.added\ndata: ${JSON.stringify({ type: "response.output_item.added", output_index: idx, item: { ...item, status: "in_progress", arguments: "" } })}\n\n`,
              `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({ type: "response.function_call_arguments.delta", item_id: item.id, output_index: idx, delta: item.arguments })}\n\n`,
              `event: response.function_call_arguments.done\ndata: ${JSON.stringify({ type: "response.function_call_arguments.done", item_id: item.id, output_index: idx, arguments: item.arguments })}\n\n`,
              `event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", output_index: idx, item })}\n\n`
            );
          }
        });
        events.push(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: responseObj })}\n\n`);
        return sseResponse(events.join(""));
      }
      return Response.json(responseObj);
    }

    if (req.method === "POST" && url.pathname === "/v1/messages") {
      const body = (await req.json()) as Record<string, any>;
      const model = body.model?.startsWith("claude") ? DEFAULT_MODEL : body.model || DEFAULT_MODEL;
      const messages: Array<Record<string, any>> = [];
      if (body.system) {
        messages.push({ role: "system", content: textFromContent(body.system) });
      }

      for (const m of body.messages || []) {
        if (!Array.isArray(m.content)) {
          messages.push({ role: m.role || "user", content: String(m.content ?? "") });
          continue;
        }
        const toolResults = m.content.filter((c: any) => c.type === "tool_result");
        const toolUses = m.content.filter((c: any) => c.type === "tool_use");
        const textParts = m.content.filter((c: any) => c.type === "text");

        if (toolResults.length > 0) {
          for (const tr of toolResults) {
            messages.push({
              role: "tool",
              tool_call_id: tr.tool_use_id,
              content: textFromContent(tr.content),
            });
          }
          if (textParts.length > 0) {
            messages.push({ role: "user", content: textFromContent(textParts) });
          }
        } else if (toolUses.length > 0) {
          messages.push({
            role: "assistant",
            content: textParts.length > 0 ? textFromContent(textParts) : null,
            tool_calls: toolUses.map((tu: any) => ({
              id: tu.id,
              type: "function",
              function: { name: tu.name, arguments: JSON.stringify(tu.input ?? {}) },
            })),
          });
        } else {
          messages.push({ role: m.role || "user", content: textFromContent(m.content) });
        }
      }

      const tools = toOpenAiToolsFromAnthropic(body.tools);
      const upstream = await callNimChat(model, messages, tools);
      const data = (await upstream.json()) as any;
      if (!upstream.ok) return Response.json(data, { status: upstream.status });

      const choiceMsg = data.choices?.[0]?.message || {};
      const text = choiceMsg.content ?? "";
      const toolCalls: any[] = choiceMsg.tool_calls || [];
      const content: any[] = [];
      if (text) content.push({ type: "text", text });
      for (const tc of toolCalls) {
        let parsedInput: Record<string, any> = {};
        try {
          parsedInput = JSON.parse(tc.function?.arguments || "{}");
        } catch {
          parsedInput = {};
        }
        content.push({
          type: "tool_use",
          id: tc.id || `toolu_${crypto.randomUUID()}`,
          name: tc.function?.name,
          input: parsedInput,
        });
      }
      if (content.length === 0) content.push({ type: "text", text: "" });

      const stop_reason = toolCalls.length > 0 ? "tool_use" : "end_turn";
      const msgId = `msg_${crypto.randomUUID()}`;
      const usage = {
        input_tokens: data.usage?.prompt_tokens ?? 0,
        output_tokens: data.usage?.completion_tokens ?? 0,
      };

      if (body.stream) {
        const events: string[] = [
          `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: msgId, type: "message", role: "assistant", model, content: [], stop_reason: null, usage } })}\n\n`,
        ];
        content.forEach((block, idx) => {
          if (block.type === "text") {
            events.push(
              `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: idx, content_block: { type: "text", text: "" } })}\n\n`,
              `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: idx, delta: { type: "text_delta", text: block.text } })}\n\n`,
              `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: idx })}\n\n`
            );
          } else if (block.type === "tool_use") {
            events.push(
              `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: idx, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } })}\n\n`,
              `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: idx, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } })}\n\n`,
              `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: idx })}\n\n`
            );
          }
        });
        events.push(
          `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`
        );
        return sseResponse(events.join(""));
      }

      return Response.json({ id: msgId, type: "message", role: "assistant", model, content, stop_reason, usage });
    }

    if (url.pathname === "/v1/chat/completions" || url.pathname === "/v1/models") {
      return fetch(`${UPSTREAM_BASE}${url.pathname.replace(/^\/v1/, "")}${url.search}`, {
        method: req.method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${NVIDIA_API_KEY}`,
        },
        body: req.method === "GET" ? undefined : await req.text(),
      });
    }

    return Response.json({ error: { message: "Not found" } }, { status: 404 });
  },
});

console.log(`ai-town NVIDIA proxy listening on http://127.0.0.1:${PORT}/v1 (model: ${DEFAULT_MODEL})`);
