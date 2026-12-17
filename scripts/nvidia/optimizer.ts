export type OptMode = 'off' | 'safe' | 'aggressive';

export interface OptConfig {
  mode: OptMode;
  keepRecentTurns: number;
  toolMaxChars: number;
  toolDescMaxChars: number;
  maxInputTokens: number;
  toolAllowlist: string[];
  toolBlocklist: string[];
}

export interface OptMetrics {
  mode: OptMode;
  bypassed: boolean;
  charsIn: number;
  charsOut: number;
  savedChars: number;
  estTokensIn: number;
  estTokensOut: number;
  estTokensSaved: number;
  droppedGroups: number;
  dedupedToolOutputs: number;
}

export interface OptResult {
  messages: Array<Record<string, any>>;
  tools: Array<Record<string, any>> | undefined;
  metrics: OptMetrics;
}

const stats = {
  requests: 0,
  bypassed: 0,
  charsIn: 0,
  charsOut: 0,
  estTokensSaved: 0,
  droppedGroups: 0,
  dedupedToolOutputs: 0,
};

export function getOptimizerStats() {
  const savedChars = Math.max(0, stats.charsIn - stats.charsOut);
  const reductionPct = stats.charsIn > 0 ? Number(((savedChars / stats.charsIn) * 100).toFixed(1)) : 0;
  return { ...stats, savedChars, reductionPct };
}

export function resetOptimizerStats(): void {
  stats.requests = 0;
  stats.bypassed = 0;
  stats.charsIn = 0;
  stats.charsOut = 0;
  stats.estTokensSaved = 0;
  stats.droppedGroups = 0;
  stats.dedupedToolOutputs = 0;
}

function parseCsvEnv(val?: string): string[] {
  return (val || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function resolveOptConfig(override?: Partial<OptConfig>): OptConfig {
  const rawMode = (override?.mode || process.env.NVIDIA_OPT_MODE || 'safe').toLowerCase();
  const mode: OptMode = rawMode === 'off' || rawMode === 'aggressive' ? rawMode : 'safe';
  const aggressive = mode === 'aggressive';
  return {
    mode,
    keepRecentTurns: override?.keepRecentTurns ?? Number(process.env.NVIDIA_KEEP_RECENT_TURNS || 4),
    toolMaxChars: override?.toolMaxChars ?? Number(process.env.NVIDIA_TOOL_MAX_CHARS || (aggressive ? 900 : 1600)),
    toolDescMaxChars:
      override?.toolDescMaxChars ?? Number(process.env.NVIDIA_TOOL_DESC_MAX_CHARS || (aggressive ? 120 : 240)),
    maxInputTokens: override?.maxInputTokens ?? Number(process.env.NVIDIA_MAX_INPUT_TOKENS || 96000),
    toolAllowlist: override?.toolAllowlist ?? parseCsvEnv(process.env.NVIDIA_TOOL_ALLOWLIST),
    toolBlocklist: override?.toolBlocklist ?? parseCsvEnv(process.env.NVIDIA_TOOL_BLOCKLIST),
  };
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

/** Collapse >=3 newlines outside fenced code blocks. */
function collapseBlankLinesOutsideCode(text: string): string {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')))
    .join('');
}

function truncateHeadTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const marker = `\n[... truncated ${text.length - maxChars} chars ...]\n`;
  const budget = Math.max(120, maxChars - marker.length);
  const headLen = Math.floor(budget * 0.65);
  const tailLen = Math.max(0, budget - headLen);
  return `${text.slice(0, headLen)}${marker}${tailLen > 0 ? text.slice(-tailLen) : ''}`;
}

function messageChars(m: Record<string, any>): number {
  let total = typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content ?? '').length;
  if (m.tool_calls) total += JSON.stringify(m.tool_calls).length;
  return total;
}

function payloadChars(messages: Array<Record<string, any>>, tools?: Array<Record<string, any>>): number {
  const msgChars = messages.reduce((sum, m) => sum + messageChars(m), 0);
  const toolChars = tools && tools.length > 0 ? JSON.stringify(tools).length : 0;
  return msgChars + toolChars;
}

export function estimateTokens(messages: Array<Record<string, any>>, tools?: Array<Record<string, any>>): number {
  const chars = payloadChars(messages, tools);
  return Math.ceil(chars / 3.8) + messages.length * 4;
}

function slimSchemaNode(node: any): any {
  if (Array.isArray(node)) return node.map(slimSchemaNode);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'examples' || k === '$comment') continue;
    out[k] = slimSchemaNode(v);
  }
  return out;
}

function trimDescription(desc: string, maxChars: number): string {
  const clean = desc.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const firstPeriod = clean.indexOf('. ');
  if (firstPeriod > 20 && firstPeriod + 1 <= maxChars) {
    return clean.slice(0, firstPeriod + 1);
  }
  return `${clean.slice(0, Math.max(20, maxChars - 3)).trimEnd()}...`;
}

function slimTools(
  tools: Array<Record<string, any>> | undefined,
  cfg: OptConfig
): Array<Record<string, any>> | undefined {
  if (!tools || tools.length === 0) return tools;
  const allow = cfg.toolAllowlist.length > 0 ? new Set(cfg.toolAllowlist) : null;
  const block = cfg.toolBlocklist.length > 0 ? new Set(cfg.toolBlocklist) : null;

  return tools
    .filter((t) => {
      const name = t?.function?.name || t?.name || '';
      if (allow && !allow.has(name)) return false;
      if (block && block.has(name)) return false;
      return true;
    })
    .map((t) => {
      if (!t?.function) return t;
      return {
        ...t,
        function: {
          ...t.function,
          description: t.function.description ? trimDescription(String(t.function.description), cfg.toolDescMaxChars) : '',
          parameters: t.function.parameters ? slimSchemaNode(t.function.parameters) : t.function.parameters,
        },
      };
    });
}

/** Group non-system messages so assistant(tool_calls) and its tool results stay atomic. */
function groupAtomicTurns(messages: Array<Record<string, any>>): Array<Array<Record<string, any>>> {
  const groups: Array<Array<Record<string, any>>> = [];
  let i = 0;
  while (i < messages.length) {
    const cur = messages[i];
    if (!cur) {
      i++;
      continue;
    }
    if (cur.role === 'assistant' && Array.isArray(cur.tool_calls) && cur.tool_calls.length > 0) {
      const group: Array<Record<string, any>> = [cur];
      i++;
      while (i < messages.length) {
        const next = messages[i];
        if (!next || next.role !== 'tool') break;
        group.push(next);
        i++;
      }
      groups.push(group);
      continue;
    }
    groups.push([cur]);
    i++;
  }
  return groups;
}

export function optimizeChatPayload(
  messages: Array<Record<string, any>>,
  tools?: Array<Record<string, any>>,
  override?: Partial<OptConfig>
): OptResult {
  const cfg = resolveOptConfig(override);
  const charsIn = payloadChars(messages, tools);
  const estTokensIn = estimateTokens(messages, tools);
  stats.requests++;

  if (cfg.mode === 'off') {
    stats.bypassed++;
    stats.charsIn += charsIn;
    stats.charsOut += charsIn;
    return {
      messages,
      tools,
      metrics: {
        mode: cfg.mode,
        bypassed: true,
        charsIn,
        charsOut: charsIn,
        savedChars: 0,
        estTokensIn,
        estTokensOut: estTokensIn,
        estTokensSaved: 0,
        droppedGroups: 0,
        dedupedToolOutputs: 0,
      },
    };
  }

  // Stage B1: Deduplicate identical system messages and separate system vs conversation.
  const seenSystem = new Set<string>();
  const systemMsgs: Array<Record<string, any>> = [];
  const convMsgs: Array<Record<string, any>> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      const content = typeof m.content === 'string' ? collapseBlankLinesOutsideCode(m.content) : m.content;
      const key = typeof content === 'string' ? content : JSON.stringify(content ?? '');
      if (seenSystem.has(key)) continue;
      seenSystem.add(key);
      systemMsgs.push({ ...m, content });
    } else {
      convMsgs.push({ ...m });
    }
  }

  // Stage A + B2: Group into atomic turns, keep last N groups untouched, compact older turns.
  const groups = groupAtomicTurns(convMsgs);
  const keepFrom = Math.max(0, groups.length - Math.max(1, cfg.keepRecentTurns));
  const seenToolOutputs = new Map<string, string>();
  let dedupedToolOutputs = 0;

  for (let gi = 0; gi < keepFrom; gi++) {
    const group = groups[gi];
    if (!group) continue;
    for (const msg of group) {
      if (msg.role === 'tool' && typeof msg.content === 'string') {
        const cleaned = collapseBlankLinesOutsideCode(stripAnsi(msg.content));
        const prevId = cleaned.length > 120 ? seenToolOutputs.get(cleaned) : undefined;
        if (prevId) {
          msg.content = `[duplicate of earlier tool output ${prevId}]`;
          dedupedToolOutputs++;
        } else {
          if (cleaned.length > 120) {
            seenToolOutputs.set(cleaned, msg.tool_call_id || `turn_${gi}`);
          }
          msg.content = truncateHeadTail(cleaned, cfg.toolMaxChars);
        }
      } else if (typeof msg.content === 'string') {
        msg.content = collapseBlankLinesOutsideCode(msg.content);
      }
    }
  }

  // Stage C: Slim tool schemas.
  const optimizedTools = slimTools(tools, cfg);

  // Stage D: Atomic budget guard (pin initial user task turn if present; drop oldest middle groups).
  let droppedGroups = 0;
  let activeGroups = groups;
  const pinFirstUser = activeGroups[0]?.[0]?.role === 'user';
  while (
    activeGroups.length > (pinFirstUser ? 2 : 1) &&
    estimateTokens([...systemMsgs, ...activeGroups.flat()], optimizedTools) > cfg.maxInputTokens
  ) {
    activeGroups = pinFirstUser ? [activeGroups[0]!, ...activeGroups.slice(2)] : activeGroups.slice(1);
    droppedGroups++;
  }

  const finalMessages = [...systemMsgs, ...activeGroups.flat()];
  const charsOut = payloadChars(finalMessages, optimizedTools);
  const estTokensOut = estimateTokens(finalMessages, optimizedTools);
  const savedChars = Math.max(0, charsIn - charsOut);
  const estTokensSaved = Math.max(0, estTokensIn - estTokensOut);

  stats.charsIn += charsIn;
  stats.charsOut += charsOut;
  stats.estTokensSaved += estTokensSaved;
  stats.droppedGroups += droppedGroups;
  stats.dedupedToolOutputs += dedupedToolOutputs;

  return {
    messages: finalMessages,
    tools: optimizedTools,
    metrics: {
      mode: cfg.mode,
      bypassed: false,
      charsIn,
      charsOut,
      savedChars,
      estTokensIn,
      estTokensOut,
      estTokensSaved,
      droppedGroups,
      dedupedToolOutputs,
    },
  };
}
