// Tool calling for web-chat accounts.
//
// Claude.ai / DeepSeek web chats have no native tool API, so the router gives
// the model the tool list plus a strict reply format, then turns what the
// model writes back into real tool calls (OpenAI `tool_calls` or Anthropic
// `tool_use` blocks). History that contains tool calls and tool results is
// rendered back into the same text format, so a multi-step agent loop reads
// like one continuous chat — and chat reuse keeps working across steps, which
// means only the new tool results are sent upstream each turn.
//
// Accepted tool-call formats in the model's reply (most to least preferred):
//   <tool_call>{"name": "...", "arguments": {...}}</tool_call>
//   <invoke name="..."><parameter name="p">value</parameter></invoke>
//   ```tool_call {"name": "...", "arguments": {...}} ```
import { randomHex } from './util.js';

const OPENERS = ['<tool_call', '<function_calls', '<invoke', '```tool_call'];
const MAX_TOOLS = 128;

/* ---------------- specs ---------------- */

// OpenAI {type:'function', function:{...}} or Anthropic {name, input_schema}.
export function normalizeToolSpecs(tools) {
  if (!Array.isArray(tools)) return [];
  const out = [];
  for (const tool of tools.slice(0, MAX_TOOLS)) {
    if (!tool || typeof tool !== 'object') continue;
    const fn = tool.type === 'function' && tool.function ? tool.function : tool;
    const name = String(fn.name || '').trim();
    if (!name || !/^[\w.:-]{1,128}$/.test(name)) continue;
    const schema = fn.parameters || fn.input_schema || tool.input_schema || { type: 'object', properties: {} };
    out.push({ name, description: String(fn.description || '').trim(), schema });
  }
  return out;
}

function compactSchema(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 3) return schema;
  const out = {};
  for (const key of ['type', 'enum', 'required', 'items', 'properties', 'anyOf', 'oneOf']) {
    if (schema[key] === undefined) continue;
    if (key === 'properties') {
      out.properties = {};
      for (const [prop, value] of Object.entries(schema.properties)) {
        const child = compactSchema(value, depth + 1);
        if (value?.description) child.description = String(value.description).slice(0, 120);
        out.properties[prop] = child;
      }
    } else if (key === 'items') out.items = compactSchema(schema.items, depth + 1);
    else out[key] = schema[key];
  }
  return out;
}

/* ---------------- instructions ---------------- */

export function toolChoiceMode(choice, format = 'openai') {
  if (!choice) return { mode: 'auto' };
  if (typeof choice === 'string') {
    if (choice === 'none') return { mode: 'none' };
    if (choice === 'required' || choice === 'any') return { mode: 'required' };
    return { mode: 'auto' };
  }
  const type = choice.type;
  if (type === 'none') return { mode: 'none' };
  if (type === 'any') return { mode: 'required' };
  if (type === 'tool' && choice.name) return { mode: 'tool', name: choice.name };
  if (type === 'function' && choice.function?.name) return { mode: 'tool', name: choice.function.name };
  return { mode: 'auto', format };
}

export function toolInstructions(specs, choice = { mode: 'auto' }, { compact = false } = {}) {
  if (!specs.length || choice.mode === 'none') return '';
  const lines = [
    '[Tool use — read carefully]',
    'You are connected to tools that run on the user\'s side. You CAN use them. To call a tool, write a tool call block exactly like this:',
    '<tool_call>',
    '{"name": "TOOL_NAME", "arguments": {"param": "value"}}',
    '</tool_call>',
    'Rules:',
    '1. "arguments" must be valid JSON that matches the tool\'s parameters (use the exact parameter names).',
    '2. You may write one short sentence before the block(s). You may call several tools by writing several blocks.',
    '3. After your last </tool_call>, STOP your reply immediately. Never write tool results yourself — the real results are sent back to you as messages starting with "[Tool result: TOOL_NAME]".',
    '4. When the task is finished or no tool is needed, reply normally with no tool_call block.',
    '5. Do not say you cannot access files, run commands or use tools: use the tools below instead.',
  ];
  if (choice.mode === 'required') lines.push('6. In this reply you MUST call at least one tool.');
  if (choice.mode === 'tool') lines.push(`6. In this reply you MUST call the tool "${choice.name}".`);
  lines.push('', 'Available tools:');
  for (const spec of specs) {
    const description = compact ? spec.description.slice(0, 400) : spec.description;
    const schema = compact ? compactSchema(spec.schema) : spec.schema;
    lines.push('', `### ${spec.name}`);
    if (description) lines.push(description);
    lines.push(`Parameters (JSON Schema): ${JSON.stringify(schema)}`);
  }
  return lines.join('\n');
}

/* ---------------- history rendering ---------------- */

function stableArgs(args) {
  if (typeof args === 'string') {
    try {
      return JSON.parse(args || '{}');
    } catch {
      return { _raw: args };
    }
  }
  return args && typeof args === 'object' ? args : {};
}

export function renderToolCall(name, args) {
  return `<tool_call>\n${JSON.stringify({ name, arguments: stableArgs(args) })}\n</tool_call>`;
}

export function renderAssistantTurn(text, calls = []) {
  const parts = [];
  const clean = String(text || '').trim();
  if (clean) parts.push(clean);
  for (const call of calls) parts.push(renderToolCall(call.name, call.arguments));
  return parts.join('\n\n');
}

export function renderToolResult(name, content, isError = false) {
  const body = String(content ?? '').trim() || '(no output)';
  return `[Tool result: ${name || 'tool'}${isError ? ' — ERROR' : ''}]\n${body}`;
}

/* ---------------- parsing ---------------- */

function repairJson(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json|tool_call)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = t.indexOf('{');
  if (start < 0) return null;
  // Take the first balanced JSON object.
  let depth = 0;
  let inString = false;
  let escape = false;
  let end = -1;
  for (let i = start; i < t.length; i += 1) {
    const ch = t[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const candidate = end > 0 ? t.slice(start, end + 1) : t.slice(start);
  for (const attempt of [candidate, candidate.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      return JSON.parse(attempt);
    } catch {
      // try next repair
    }
  }
  return null;
}

function callFromObject(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const name = obj.name || obj.tool || obj.tool_name || obj.function?.name;
  if (!name) return null;
  let args = obj.arguments ?? obj.input ?? obj.parameters ?? obj.args ?? obj.function?.arguments ?? {};
  if (typeof args === 'string') {
    const parsed = repairJson(args);
    args = parsed ?? { _raw: args };
  }
  return { name: String(name), arguments: args && typeof args === 'object' ? args : {} };
}

function parseParameterValue(raw) {
  const value = String(raw ?? '');
  const trimmed = value.trim();
  if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(trimmed) || /^[[{]/.test(trimmed)) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // keep as text
    }
  }
  return value.replace(/^\n/, '').replace(/\n$/, '');
}

/**
 * Split a finished reply into plain text and tool calls.
 * Unknown tool names are ignored (kept as text) when `known` is given.
 */
export function parseToolCalls(full, known = null) {
  const text = String(full || '');
  const index = firstOpener(text);
  if (index < 0) return { text, calls: [] };

  const head = text.slice(0, index);
  const tail = text.slice(index);
  const calls = [];

  for (const match of tail.matchAll(/<tool_call[^>]*>([\s\S]*?)(?:<\/tool_call>|(?=<tool_call)|$)/g)) {
    const obj = repairJson(match[1]);
    const call = callFromObject(obj);
    if (call) calls.push(call);
  }
  if (!calls.length) {
    for (const match of tail.matchAll(/```tool_call\s*([\s\S]*?)```/g)) {
      const call = callFromObject(repairJson(match[1]));
      if (call) calls.push(call);
    }
  }
  if (!calls.length) {
    for (const match of tail.matchAll(/<invoke\s+name="([^"]+)"\s*>([\s\S]*?)(?:<\/invoke>|$)/g)) {
      const args = {};
      for (const param of match[2].matchAll(/<parameter\s+name="([^"]+)"\s*>([\s\S]*?)<\/parameter>/g)) {
        args[param[1]] = parseParameterValue(param[2]);
      }
      calls.push({ name: match[1], arguments: args });
    }
  }

  const valid = known ? calls.filter((call) => known.has(call.name)) : calls;
  if (!valid.length) return { text, calls: [] };
  return {
    text: head.trim(),
    calls: valid.map((call) => ({ ...call, id: newCallId() })),
  };
}

function firstOpener(text) {
  let best = -1;
  for (const opener of OPENERS) {
    const at = text.indexOf(opener);
    if (at >= 0 && (best < 0 || at < best)) best = at;
  }
  return best;
}

export function newCallId(prefix = 'call') {
  return `${prefix}_${randomHex(12)}`;
}

/**
 * Streaming splitter: forwards plain text as it arrives and holds everything
 * from the first tool-call marker on, so no half tool syntax reaches the client.
 */
export class ToolCallStream {
  constructor(known) {
    this.known = known;
    this.pending = '';
    this.inTools = false;
    this.toolText = '';
    this.sentText = '';
  }

  push(chunk) {
    if (this.inTools) {
      this.toolText += chunk;
      return '';
    }
    this.pending += chunk;
    const at = firstOpener(this.pending);
    if (at >= 0) {
      const before = this.pending.slice(0, at);
      this.toolText = this.pending.slice(at);
      this.pending = '';
      this.inTools = true;
      this.sentText += before;
      return before;
    }
    // Keep back a possible partial marker at the end ("<too", "```tool").
    let keep = 0;
    for (const opener of OPENERS) {
      for (let n = Math.min(opener.length - 1, this.pending.length); n > 0; n -= 1) {
        if (this.pending.endsWith(opener.slice(0, n))) {
          keep = Math.max(keep, n);
          break;
        }
      }
    }
    const out = this.pending.slice(0, this.pending.length - keep);
    this.pending = this.pending.slice(this.pending.length - keep);
    this.sentText += out;
    return out;
  }

  // Returns { text: what still has to be sent, calls }.
  end() {
    if (!this.inTools) {
      const rest = this.pending;
      this.pending = '';
      this.sentText += rest;
      return { text: rest, calls: [] };
    }
    const parsed = parseToolCalls(this.toolText, this.known);
    if (!parsed.calls.length) {
      // It looked like a tool call but wasn't one: send it as text.
      this.sentText += this.toolText;
      return { text: this.toolText, calls: [] };
    }
    const extra = parsed.text; // text between marker detection and the first block (normally empty)
    this.sentText += extra;
    return { text: extra, calls: parsed.calls };
  }
}

/** Canonical form of an assistant reply, used for chat-reuse matching. */
export function canonicalReply(raw, known) {
  const parsed = parseToolCalls(raw, known);
  if (!parsed.calls.length) return String(raw || '');
  return renderAssistantTurn(parsed.text, parsed.calls);
}
