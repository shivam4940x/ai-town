import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const UPSTREAM_BASE = "https://integrate.api.nvidia.com/v1";
const DEFAULT_MODEL = process.env.NVIDIA_DEFAULT_MODEL || "nvidia/nemotron-3.5-super-vl-120b-a12b";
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

async function callNimChat(model: string, messages: Array<{ role: string; content: string }>) {
  return fetch(`${UPSTREAM_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${NVIDIA_API_KEY}`,
    },
    body: JSON.stringify({ model, messages, stream: false }),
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

Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "POST" && url.pathname === "/v1/responses") {
      const body = (await req.json()) as Record<string, any>;
      const model = body.model || DEFAULT_MODEL;
      const messages: Array<{ role: string; content: string }> = [];
      if (body.instructions) messages.push({ role: "system", content: String(body.instructions) });
      if (typeof body.input === "string") {
        messages.push({ role: "user", content: body.input });
      } else if (Array.isArray(body.input)) {
        for (const item of body.input) {
          if (typeof item === "string") messages.push({ role: "user", content: item });
          else if (item?.content) {
            const text = Array.isArray(item.content)
              ? item.content.map((c: any) => c.text || "").join("\n")
              : String(item.content);
            messages.push({ role: item.role || "user", content: text });
          }
        }
      }

      const upstream = await callNimChat(model, messages);
      const data = (await upstream.json()) as any;
      if (!upstream.ok) return Response.json(data, { status: upstream.status });

      const text = data.choices?.[0]?.message?.content ?? "";
      const respId = `resp_${crypto.randomUUID()}`;
      const msgId = `msg_${crypto.randomUUID()}`;
      const responseObj = {
        id: respId,
        object: "response",
        status: "completed",
        model,
        output: [
          {
            id: msgId,
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ],
        usage: {
          input_tokens: data.usage?.prompt_tokens ?? 0,
          output_tokens: data.usage?.completion_tokens ?? 0,
          total_tokens: data.usage?.total_tokens ?? 0,
        },
      };

      if (body.stream !== false) {
        return sseResponse(
          [
            `event: response.created\ndata: ${JSON.stringify({ type: "response.created", response: { ...responseObj, status: "in_progress", output: [] } })}\n\n`,
            `event: response.output_item.added\ndata: ${JSON.stringify({ type: "response.output_item.added", output_index: 0, item: { id: msgId, type: "message", role: "assistant", status: "in_progress", content: [] } })}\n\n`,
            `event: response.content_part.added\ndata: ${JSON.stringify({ type: "response.content_part.added", item_id: msgId, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } })}\n\n`,
            `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", item_id: msgId, output_index: 0, content_index: 0, delta: text })}\n\n`,
            `event: response.output_text.done\ndata: ${JSON.stringify({ type: "response.output_text.done", item_id: msgId, output_index: 0, content_index: 0, text })}\n\n`,
            `event: response.content_part.done\ndata: ${JSON.stringify({ type: "response.content_part.done", item_id: msgId, output_index: 0, content_index: 0, part: { type: "output_text", text, annotations: [] } })}\n\n`,
            `event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", output_index: 0, item: responseObj.output[0] })}\n\n`,
            `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: responseObj })}\n\n`,
          ].join("")
        );
      }
      return Response.json(responseObj);
    }

    if (req.method === "POST" && url.pathname === "/v1/messages") {
      const body = (await req.json()) as Record<string, any>;
      const model = body.model?.startsWith("claude") ? DEFAULT_MODEL : body.model || DEFAULT_MODEL;
      const messages: Array<{ role: string; content: string }> = [];
      if (body.system) {
        const sysText = Array.isArray(body.system)
          ? body.system.map((s: any) => s.text || "").join("\n")
          : String(body.system);
        messages.push({ role: "system", content: sysText });
      }
      for (const m of body.messages || []) {
        const text = Array.isArray(m.content)
          ? m.content.map((c: any) => c.text || "").join("\n")
          : String(m.content ?? "");
        messages.push({ role: m.role || "user", content: text });
      }

      const upstream = await callNimChat(model, messages);
      const data = (await upstream.json()) as any;
      if (!upstream.ok) return Response.json(data, { status: upstream.status });

      const text = data.choices?.[0]?.message?.content ?? "";
      const msgId = `msg_${crypto.randomUUID()}`;
      const usage = {
        input_tokens: data.usage?.prompt_tokens ?? 0,
        output_tokens: data.usage?.completion_tokens ?? 0,
      };

      if (body.stream) {
        return sseResponse(
          [
            `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: msgId, type: "message", role: "assistant", model, content: [], stop_reason: null, usage } })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })}\n\n`,
            `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })}\n\n`,
            `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
          ].join("")
        );
      }

      return Response.json({
        id: msgId,
        type: "message",
        role: "assistant",
        model,
        content: [{ type: "text", text }],
        stop_reason: "end_turn",
        usage,
      });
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
