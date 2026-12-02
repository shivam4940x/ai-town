import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import type { AgentMemoryInput } from './learning-graph.js';

/**
 * Minimal stdio client for the shared `agent-memory-mcp` server.
 *
 * ai-town keeps one LanceDB store (`memory/agent-memory-db`). This client is
 * the only programmatic path used by the learning graph/curator so the town
 * does not need a second memory database or a long-running server.
 */

export interface AgentMemoryStoreRequest {
  content: string;
  category: string;
  tags: string[];
}

export interface AgentMemoryClientOptions {
  root: string;
  /** Override the executable (default: `agent-memory-mcp`). */
  command?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

const MCP_PROTOCOL_VERSION = '2024-11-05';

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
};

function asRecord(value: unknown): Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function normalizeTags(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((tag): tag is string => typeof tag === 'string');
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizeTags(parsed);
    } catch {
      return raw.split(',').map((tag) => tag.trim()).filter(Boolean);
    }
  }
  return [];
}

function normalizeEntry(raw: unknown, index: number): AgentMemoryInput | null {
  const entry = asRecord(raw);
  if (typeof entry.content !== 'string' || !entry.content.trim()) return null;
  const id = typeof entry.id === 'string' && entry.id ? entry.id : `unknown-${index}`;
  return {
    id,
    content: entry.content,
    category: typeof entry.category === 'string' ? entry.category : 'other',
    tags: normalizeTags(entry.tags),
    ...(typeof entry.createdAt === 'string' ? { createdAt: entry.createdAt } : {}),
    ...(typeof entry.created_at === 'string' ? { createdAt: entry.created_at } : {}),
    ...(typeof entry.updatedAt === 'string' ? { updatedAt: entry.updatedAt } : {}),
  };
}

function parseToolPayload(result: unknown): unknown {
  const payload = asRecord(result);
  if (payload.isError) {
    const message = Array.isArray(payload.content)
      ? payload.content.map((part: any) => (part?.type === 'text' ? part.text : '')).join(' ')
      : 'agent-memory tool returned an error';
    throw new Error(message || 'agent-memory tool returned an error');
  }
  if (payload.structuredContent !== undefined) return payload.structuredContent;
  const textPart = Array.isArray(payload.content)
    ? payload.content.find((part: any) => part?.type === 'text' && typeof part.text === 'string')
    : null;
  if (!textPart?.text) return null;
  try {
    return JSON.parse(textPart.text);
  } catch {
    return textPart.text;
  }
}

export class AgentMemoryClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly timeoutMs: number;
  private buffer = '';
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly ready: Promise<void>;
  private closed = false;

  constructor(opts: AgentMemoryClientOptions) {
    const root = path.resolve(opts.root);
    const command = opts.command ?? 'agent-memory-mcp';
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...opts.env,
      MEMORY_DB_PATH: path.join(root, 'memory', 'agent-memory-db'),
    };
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.child = spawn(command, [], {
      cwd: root,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', () => {
      // The server logs to stderr; ignore it so CLI stdout stays machine-readable.
    });
    this.child.on('error', (error) => this.failAll(error));
    this.child.on('exit', (code) => {
      if (!this.closed) this.failAll(new Error(`agent-memory-mcp exited with code ${code ?? 'unknown'}`));
    });
    this.ready = this.initialize();
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.onLine(line);
      newline = this.buffer.indexOf('\n');
    }
  }

  private onLine(line: string): void {
    let message: JsonRpcResponse;
    try {
      message = JSON.parse(line) as JsonRpcResponse;
    } catch {
      return;
    }
    if (typeof message.id !== 'number') return;
    const waiter = this.pending.get(message.id);
    if (!waiter) return;
    this.pending.delete(message.id);
    clearTimeout(waiter.timer);
    if (message.error) {
      waiter.reject(new Error(message.error.message || `JSON-RPC error ${message.error.code ?? ''}`));
    } else {
      waiter.resolve(message.result);
    }
  }

  private failAll(error: Error): void {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  private request(method: string, params: unknown): Promise<any> {
    if (this.closed) return Promise.reject(new Error('agent-memory client is closed'));
    const id = this.nextId;
    this.nextId += 1;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`agent-memory request timed out: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${payload}\n`, (error) => {
        if (!error) return;
        const waiter = this.pending.get(id);
        if (!waiter) return;
        this.pending.delete(id);
        clearTimeout(waiter.timer);
        waiter.reject(error);
      });
    });
  }

  private notify(method: string, params: unknown): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  private async initialize(): Promise<void> {
    await this.request('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'ai-town-learning', version: '1.0.0' },
    });
    this.notify('notifications/initialized', {});
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ready;
    const result = await this.request('tools/call', { name, arguments: args });
    return parseToolPayload(result);
  }

  /** Read Tier 3 entries, newest first. `limit` is passed straight to the server. */
  async listRecent(limit = 1000): Promise<AgentMemoryInput[]> {
    const payload = await this.callTool('list_recent', { limit });
    const rawEntries: unknown[] = Array.isArray(payload)
      ? payload
      : Array.isArray(asRecord(payload).memories)
        ? asRecord(payload).memories
        : Array.isArray(asRecord(payload).results)
          ? asRecord(payload).results
          : [];
    return rawEntries
      .map((raw: unknown, index: number) => normalizeEntry(raw, index))
      .filter((entry): entry is AgentMemoryInput => entry !== null);
  }

  /** Store one durable fact in the shared Tier 3 database. */
  async store(request: AgentMemoryStoreRequest): Promise<AgentMemoryInput> {
    const payload = await this.callTool('store', {
      content: request.content,
      category: request.category,
      tags: request.tags,
    });
    const entry = normalizeEntry(payload, 0);
    if (!entry) throw new Error('agent-memory store returned an unexpected payload');
    return entry;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.failAll(new Error('agent-memory client closed'));
    try {
      this.child.stdin.end();
      this.child.kill();
    } catch {
      // Best effort; the process may already be gone.
    }
  }
}
