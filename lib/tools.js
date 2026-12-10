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
//   DeepSeek native DSML: <｜DSML｜function_calls><｜DSML｜invoke name="..."><｜DSML｜parameter name="p" string="true">…
//   DeepSeek native tokens: <｜tool▁call▁begin｜>function<｜tool▁sep｜>name ```json {...}``` <｜tool▁call▁end｜>
import { randomHex } from './util.js';

const OPENERS = ['<tool_call', '<function_calls', '<invoke', '```tool_call', '<｜DSML', '<|DSML', '<｜tool▁call', '<|tool▁call', '<｜tool_call', '<|tool_call'];
// Bars DeepSeek uses around its special tokens (fullwidth ｜ or ASCII |), maybe spaced.
const BAR = '[|｜]';
const DSML_TAG = new RegExp(`<\\s*(\\/?)\\s*(?:${BAR}\\s*)+DSML\\s*(?:${BAR}\\s*)+`, 'g');
const OPENER_RE = new RegExp(`<tool_call|<function_calls|<invoke[\\s>]|\`\`\`tool_call|<\\s*(?:${BAR}\\s*)+(?:DSML|tool[▁_ ]calls?[▁_ ]begin)`, 'i');
// Common names of the "run a shell command" tool, so a model that calls its
// habitual shell tool still reaches the client's equivalent.
const SHELL_NAMES = ['bash', 'shell', 'run_command', 'execute_command', 'run_shell_command', 'terminal', 'run_terminal_cmd', 'run_in_terminal', 'powershell', 'exec', 'execute', 'cmd', 'command'];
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
    '6. Write all your normal text in the language the user writes in (their own messages, not tool results). Never switch to Chinese or another language on your own.',
    '7. Use ONLY the <tool_call> JSON format above and ONLY the exact tool names listed below. Never use DSML, <function_calls>, <invoke> or any built-in tool of your own.',
  ];
  if (choice.mode === 'required') lines.push('8. In this reply you MUST call at least one tool.');
  if (choice.mode === 'tool') lines.push(`8. In this reply you MUST call the tool "${choice.name}".`);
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

// JSON that a model wrote by hand: retry with raw newlines/tabs inside strings escaped.
function parseJsonLoose(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    // try a repair below
  }
  let out = '';
  let inString = false;
  let escape = false;
  for (const ch of text) {
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      else if (ch === '\n') { out += '\\n'; continue; }
      else if (ch === '\r') { out += '\\r'; continue; }
      else if (ch === '\t') { out += '\\t'; continue; }
    } else if (ch === '"') inString = true;
    out += ch;
  }
  for (const attempt of [out, out.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      return { ok: true, value: JSON.parse(attempt) };
    } catch {
      // next
    }
  }
  return { ok: false };
}

function parseParameterValue(raw, attrs = '') {
  const value = String(raw ?? '');
  if (/string\s*=\s*"true"/i.test(attrs)) return value.replace(/^\n/, '').replace(/\n$/, '');
  if (/string\s*=\s*"false"/i.test(attrs)) {
    const parsed = parseJsonLoose(value.trim());
    if (parsed.ok) return parsed.value;
  }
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

/** Rewrite DeepSeek's native tool syntax into the plain <invoke>/<tool_call> forms. */
export function normalizeToolMarkup(text) {
  let t = String(text || '').replace(DSML_TAG, (_m, slash) => `<${slash}`);
  // <｜tool▁call▁begin｜>function<｜tool▁sep｜>NAME\n```json\n{...}\n```<｜tool▁call▁end｜>
  const tok = (word) => `<\\s*${BAR}\\s*${word}\\s*${BAR}\\s*>`;
  const callRe = new RegExp(`${tok('tool[▁_ ]call[▁_ ]begin')}\\s*(?:function)?\\s*${tok('tool[▁_ ]sep')}\\s*([\\w.:-]+)\\s*([\\s\\S]*?)(?:${tok('tool[▁_ ]call[▁_ ]end')}|(?=${tok('tool[▁_ ]call[▁_ ]begin')})|$)`, 'gi');
  t = t.replace(callRe, (_m, name, body) => {
    const args = repairJson(body) || {};
    return `<tool_call>${JSON.stringify({ name, arguments: args })}</tool_call>`;
  });
  t = t.replace(new RegExp(`${tok('tool[▁_ ]calls[▁_ ](?:begin|end)')}`, 'gi'), '');
  return t;
}

// A call whose tool name went missing (parameters without <invoke name>):
// pick the one tool whose parameters fit the ones given.
function inferToolName(args, known) {
  const specs = known?.specs;
  if (!Array.isArray(specs) || !specs.length) return null;
  const keys = Object.keys(args);
  if (!keys.length) return null;
  let best = [];
  let bestScore = -1;
  for (const spec of specs) {
    const props = Object.keys(spec.schema?.properties || {});
    if (!keys.every((key) => props.includes(key))) continue;
    const required = Array.isArray(spec.schema?.required) ? spec.schema.required : [];
    const missing = required.filter((key) => !keys.includes(key)).length;
    const score = 100 - missing * 10 - (props.length - keys.length);
    if (score > bestScore) {
      bestScore = score;
      best = [spec.name];
    } else if (score === bestScore) best.push(spec.name);
  }
  return best.length === 1 ? best[0] : null;
}

function resolveName(name, known) {
  if (!known || known.has(name)) return name;
  const lower = String(name).toLowerCase();
  for (const k of known) if (k.toLowerCase() === lower) return k;
  if (SHELL_NAMES.includes(lower)) {
    const shells = [...known].filter((k) => SHELL_NAMES.includes(k.toLowerCase()));
    if (shells.length === 1) return shells[0];
  }
  return name;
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
  const tail = normalizeToolMarkup(text.slice(index));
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
    for (const match of tail.matchAll(/<invoke\s+name\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)(?=<\/invoke>|<invoke[\s>]|<\/function_calls>|$)/g)) {
      const args = {};
      for (const param of match[2].matchAll(/<parameter\s+name\s*=\s*"([^"]+)"([^>]*)>([\s\S]*?)(?=<\/parameter>|<parameter[\s>]|$)/g)) {
        args[param[1]] = parseParameterValue(param[3], param[2]);
      }
      calls.push({ name: match[1], arguments: args });
    }
  }
  if (!calls.length) {
    // Parameters with no <invoke name="..."> around them (DeepSeek sometimes drops it).
    const args = {};
    for (const param of tail.matchAll(/<parameter\s+name\s*=\s*"([^"]+)"([^>]*)>([\s\S]*?)(?=<\/parameter>|<parameter[\s>]|<\/function_calls>|$)/g)) {
      args[param[1]] = parseParameterValue(param[3], param[2]);
    }
    const name = inferToolName(args, known);
    if (name) calls.push({ name, arguments: args });
  }

  for (const call of calls) call.name = resolveName(call.name, known);
  const valid = known ? calls.filter((call) => known.has(call.name)) : calls;
  if (!valid.length) {
    // Tool syntax that could not become a call: never hand raw markup to the
    // client. `broken` lets the caller ask the model to send it again.
    if (calls.length) {
      const names = calls.map((call) => call.name).join(', ');
      const note = `\n\n(The model tried to use a tool this client does not provide: ${names}${known ? `. Available: ${[...known].slice(0, 12).join(', ')}` : ''})`;
      return { text: head.trim() + note, calls: [], broken: true, reason: `the tool "${names}" does not exist`, head: head.trim() };
    }
    if (!/<tool_call|<invoke|<parameter|<function_calls|```tool_call/.test(tail)) return { text, calls: [] };
    const note = '\n\n(The model sent a tool call the router could not read.)';
    return { text: head.trim() + note, calls: [], broken: true, reason: 'it was malformed (missing tool name or bad JSON)', head: head.trim() };
  }
  return {
    text: head.trim(),
    calls: valid.map((call) => ({ ...call, id: newCallId() })),
  };
}

function firstOpener(text) {
  const match = OPENER_RE.exec(String(text || ''));
  return match ? match.index : -1;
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
      // Blank lines right before a tool call are not worth a text bubble.
      const before = this.pending.slice(0, at).replace(/\s+$/, '');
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
    const lt = this.pending.lastIndexOf('<');
    if (lt >= 0) {
      const rest = this.pending.slice(lt);
      if (rest.length <= 24 && !rest.includes('>') && /^<[\s\/|｜A-Za-z_▁]*$/.test(rest)) keep = Math.max(keep, rest.length);
    }
    let out = this.pending.slice(0, this.pending.length - keep);
    // Hold trailing whitespace until something follows it: if a tool call
    // comes next it is dropped, otherwise it is sent with the next text.
    out = out.replace(/\s+$/, '');
    this.pending = this.pending.slice(out.length);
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
      // Not a usable tool call. Broken markup is not sent as text: the caller
      // may repair it (see repairToolCalls) or send `text` as a readable note.
      if (parsed.broken) return { text: parsed.text, calls: [], broken: true, reason: parsed.reason, head: parsed.head };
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
