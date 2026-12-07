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
const MAX_STDOUT_BUFFER_BYTES = 16 * 1024 * 1024;
const MAX_STDERR_LINES = 20;
const MAX_STDERR_BYTES = 4096;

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

function extractEntries(payload: unknown): AgentMemoryInput[] {
  const record = asRecord(payload);
  const rawEntries: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(record.memories)
      ? record.memories
      : Array.isArray(record.results)
        ? record.results
        : record.topics && typeof record.topics === 'object' && !Array.isArray(record.topics)
          ? [
              ...Object.values(asRecord(record.topics)).flatMap((v) => (Array.isArray(v) ? v : [])),
              ...(Array.isArray(record.recent) ? record.recent : []),
            ]
          : Array.isArray(record.recent)
            ? record.recent
            : [];
  return rawEntries
    .map((raw: unknown, index: number) => normalizeEntry(raw, index))
    .filter((entry): entry is AgentMemoryInput => entry !== null);
}

export class AgentMemoryClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly timeoutMs: number;
  private buffer = '';
  private stderrLines: string[] = [];
  private stderrBytes = 0;
  private stderrPartial = '';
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
    this.child.stderr.on('data', (chunk: string) => this.onStderr(chunk));
    this.child.on('error', (error) => this.failAll(error));
    this.child.on('exit', (code) => {
      if (!this.closed) this.failAll(new Error(`agent-memory-mcp exited with code ${code ?? 'unknown'}`));
    });
    this.ready = this.initialize();
  }

  private onStderr(chunk: string): void {
    const combined = this.stderrPartial + chunk;
    const parts = combined.split(/\r?\n/);
    this.stderrPartial = parts.pop() ?? '';
    if (this.stderrPartial.length > MAX_STDERR_BYTES) {
      this.stderrPartial = this.stderrPartial.slice(-MAX_STDERR_BYTES);
    }
    for (const rawLine of parts) {
      const line = rawLine.trimEnd();
      if (!line) continue;
      const bounded = line.length > MAX_STDERR_BYTES ? line.slice(-MAX_STDERR_BYTES) : line;
      this.stderrLines.push(bounded);
      this.stderrBytes += bounded.length;
      while (this.stderrLines.length > MAX_STDERR_LINES || this.stderrBytes > MAX_STDERR_BYTES) {
        const removed = this.stderrLines.shift();
        if (removed !== undefined) this.stderrBytes -= removed.length;
      }
    }
  }

  private getStderrDiagnostics(): string {
    const lines = [...this.stderrLines];
    if (this.stderrPartial.trim()) lines.push(this.stderrPartial.trimEnd());
    return lines.join('\n').trim();
  }

  private withStderr(error: Error): Error {
    const diag = this.getStderrDiagnostics();
    if (!diag || error.message.includes('Recent stderr:')) return error;
    return new Error(`${error.message}\nRecent stderr:\n${diag}`);
  }

  private onData(chunk: string): void {
    if (this.buffer.length + chunk.length > MAX_STDOUT_BUFFER_BYTES) {
      this.buffer = '';
      this.failAll(new Error(`agent-memory-mcp stdout buffer exceeded ${MAX_STDOUT_BUFFER_BYTES} bytes`));
      this.close();
      return;
    }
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
      waiter.reject(this.withStderr(new Error(message.error.message || `JSON-RPC error ${message.error.code ?? ''}`)));
    } else {
      waiter.resolve(message.result);
    }
  }

  private failAll(error: Error): void {
    const enriched = this.withStderr(error);
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(enriched);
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
    try {
      return parseToolPayload(result);
    } catch (error) {
      throw error instanceof Error ? this.withStderr(error) : new Error(String(error));
    }
  }

  /** Read Tier 3 entries, newest first. `limit` is passed straight to the server. */
  async listRecent(limit = 1000): Promise<AgentMemoryInput[]> {
    const payload = await this.callTool('list_recent', { limit });
    return extractEntries(payload);
  }

  /** Search Tier 3 memories by query and optional filters. */
  async search(
    query: string,
    opts?: { tags?: string[]; category?: string; limit?: number },
  ): Promise<AgentMemoryInput[]> {
    const args: Record<string, unknown> = { query };
    if (opts?.tags !== undefined) args.tags = opts.tags;
    if (opts?.category !== undefined) args.category = opts.category;
    if (opts?.limit !== undefined) args.limit = opts.limit;
    const payload = await this.callTool('search', args);
    return extractEntries(payload);
  }

  /** Contextual recall for a query/topic, optionally filtered by tags and limited. */
  async recall(
    query: string,
    opts?: { tags?: string[]; limit?: number },
  ): Promise<AgentMemoryInput[]> {
    const args: Record<string, unknown> = { topics: [query] };
    if (opts?.limit !== undefined) args.limit_per_topic = opts.limit;
    const payload = await this.callTool('recall', args);
    const entries = extractEntries(payload);
    if (opts?.tags && opts.tags.length > 0) {
      return entries.filter((entry) => opts.tags!.some((tag) => entry.tags.includes(tag)));
    }
    return entries;
  }

  /** Update an existing memory by ID. Returns null if the server returns no entry. */
  async update(
    id: string,
    patch: { content?: string; category?: string; tags?: string[] },
  ): Promise<AgentMemoryInput | null> {
    const args: Record<string, unknown> = { id };
    if (patch.content !== undefined) args.content = patch.content;
    if (patch.category !== undefined) args.category = patch.category;
    if (patch.tags !== undefined) args.tags = patch.tags;
    const payload = await this.callTool('update', args);
    if (payload === null || payload === undefined) return null;
    const record = asRecord(payload);
    const candidate = record.memory ?? record.entry ?? payload;
    return normalizeEntry(candidate, 0);
  }

  /** Delete a memory by ID. */
  async deleteMemory(id: string): Promise<boolean> {
    const payload = await this.callTool('delete', { id });
    if (typeof payload === 'boolean') return payload;
    if (typeof payload === 'string') return payload.trim().length > 0 && !/not found|false/i.test(payload);
    const record = asRecord(payload);
    if (typeof record.deleted === 'boolean') return record.deleted;
    if (typeof record.success === 'boolean') return record.success;
    if (typeof record.ok === 'boolean') return record.ok;
    return payload !== null && payload !== undefined;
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
