// Shared request preparation for agent clients (OpenAI tools + Anthropic
// Messages / Claude Code) and per-API-key limits and usage.
import { parseToolCalls } from './tools.js';
import { parsePublicModel } from './models.js';
import { findCombo } from './routing.js';
import { save } from './store.js';
import {
  canonicalReply,
  normalizeToolSpecs,
  renderAssistantTurn,
  renderToolResult,
  toolChoiceMode,
  toolInstructions,
} from './tools.js';
import { RouterError } from './util.js';

/* ---------------- content helpers ---------------- */

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : String(content);
  return content
    .map((part) => (typeof part === 'string' ? part : part?.type === 'text' || part?.type === 'input_text' ? part.text || '' : ''))
    .filter(Boolean)
    .join('\n');
}

function mediaParts(content) {
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'image_url' || part.type === 'input_image') out.push(part);
    else if (part.type === 'image' && part.source?.type === 'base64') out.push(part);
    else if (part.type === 'document' && part.source?.type === 'base64') {
      out.push({
        type: 'file',
        file: {
          file_data: `data:${part.source.media_type || 'application/pdf'};base64,${part.source.data}`,
          filename: part.title || part.name || 'document.pdf',
          mime_type: part.source.media_type || 'application/pdf',
        },
      });
    } else if (part.type === 'document' && part.source?.type === 'text') {
      out.push({ type: 'text', text: `[Document${part.title ? `: ${part.title}` : ''}]\n${part.source.data || ''}` });
    } else if (part.type === 'file' || part.type === 'input_file') out.push(part);
  }
  return out;
}

// A user message made of text plus images/files (or plain text if no media).
function userMessage(text, media = []) {
  if (!media.length) return { role: 'user', content: text };
  return { role: 'user', content: [{ type: 'text', text }, ...media] };
}

function withToolSystem(messages, instructions) {
  if (!instructions) return messages;
  let index = 0;
  while (index < messages.length && (messages[index].role === 'system' || messages[index].role === 'developer')) index += 1;
  return [...messages.slice(0, index), { role: 'system', content: instructions }, ...messages.slice(index)];
}

function finish(messages, specs, choice) {
  const known = new Set(specs.map((spec) => spec.name));
  known.specs = specs;
  const active = specs.length > 0 && choice.mode !== 'none';
  const full = active ? toolInstructions(specs, choice) : '';
  const compact = active ? toolInstructions(specs, choice, { compact: true }) : '';
  const fullMessages = withToolSystem(messages, full);
  return {
    messages: fullMessages,
    altMessages: compact && compact !== full ? { deepseek: withToolSystem(messages, compact) } : null,
    specs,
    known,
    choice,
    toolsActive: active,
    canonicalize: (raw) => canonicalReply(raw, known),
  };
}

/* ---------------- OpenAI chat completions ---------------- */

export function prepareOpenAiRequest(body, rawMessages) {
  const specs = normalizeToolSpecs(body.tools || (Array.isArray(body.functions) ? body.functions.map((f) => ({ type: 'function', function: f })) : []));
  const choice = toolChoiceMode(body.tool_choice ?? body.function_call);
  const names = new Map();
  const out = [];

  for (const message of rawMessages) {
    if (!message || typeof message !== 'object') continue;
    const role = message.role;
    const calls = [];
    if (role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        const name = call?.function?.name || call?.name;
        if (!name) continue;
        if (call.id) names.set(call.id, name);
        calls.push({ name, arguments: call.function?.arguments ?? call.arguments ?? {} });
      }
    }
    if (role === 'assistant' && message.function_call?.name) {
      calls.push({ name: message.function_call.name, arguments: message.function_call.arguments ?? {} });
    }
    if (role === 'assistant' && calls.length) {
      out.push({ role: 'assistant', content: renderAssistantTurn(textOf(message.content), calls) });
    } else if (role === 'tool' || role === 'function') {
      const name = names.get(message.tool_call_id) || message.name || 'tool';
      out.push(userMessage(renderToolResult(name, textOf(message.content)), mediaParts(message.content)));
    } else {
      out.push(message);
    }
  }
  return finish(out, specs, choice);
}

/* ---------------- Anthropic Messages ---------------- */

export function prepareAnthropicRequest(body) {
  const specs = normalizeToolSpecs(
    (Array.isArray(body.tools) ? body.tools : []).filter((tool) => tool && (tool.input_schema || tool.type === 'custom' || !tool.type)),
  );
  const choice = toolChoiceMode(body.tool_choice, 'anthropic');
  const out = [];
  const system = Array.isArray(body.system) ? textOf(body.system) : String(body.system || '');
  if (system.trim()) out.push({ role: 'system', content: system });

  const names = new Map();
  for (const message of Array.isArray(body.messages) ? body.messages : []) {
    if (!message || typeof message !== 'object') continue;
    const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : Array.isArray(message.content) ? message.content : [];
    if (message.role === 'assistant') {
      const texts = [];
      const calls = [];
      for (const block of blocks) {
        if (block?.type === 'text') texts.push(block.text || '');
        else if (block?.type === 'tool_use' || block?.type === 'server_tool_use') {
          if (block.id) names.set(block.id, block.name);
          calls.push({ name: block.name, arguments: block.input ?? {} });
        }
      }
      out.push({ role: 'assistant', content: renderAssistantTurn(texts.join('\n'), calls) });
      continue;
    }
    // user turn: tool results first (in order), then the user's own text/media
    const texts = [];
    const media = [];
    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_result') {
        const name = names.get(block.tool_use_id) || 'tool';
        const content = typeof block.content === 'string' ? block.content : textOf(block.content);
        texts.push(renderToolResult(name, content, Boolean(block.is_error)));
        media.push(...mediaParts(Array.isArray(block.content) ? block.content : []));
      } else if (block.type === 'text') {
        texts.push(block.text || '');
      } else {
        media.push(...mediaParts([block]));
      }
    }
    const text = texts.filter((t) => t.trim()).join('\n\n');
    if (text || media.length) out.push(userMessage(text || '[attachment]', media));
  }
  return finish(out, specs, choice);
}

/* ---------------- per-key limits & usage ---------------- */

const today = () => new Date().toISOString().slice(0, 10);

function keyUsage(key) {
  const usage = key.usage && typeof key.usage === 'object' ? key.usage : (key.usage = {});
  if (usage.day !== today()) {
    usage.day = today();
    usage.dayRequests = 0;
    usage.dayInputTokens = 0;
    usage.dayOutputTokens = 0;
  }
  return usage;
}

export function keyLimits(key) {
  const limits = key?.limits && typeof key.limits === 'object' ? key.limits : {};
  return {
    daily: Math.max(0, Number(limits.daily) || 0),
    models: Array.isArray(limits.models) ? limits.models.map(String).filter(Boolean) : [],
  };
}

export function sanitizeKeyLimits(input) {
  const daily = Math.max(0, Math.min(1_000_000, Math.round(Number(input?.daily) || 0)));
  const models = (Array.isArray(input?.models) ? input.models : [])
    .map((m) => String(m).trim())
    .filter((m) => /^[a-z0-9._:/-]{1,80}$/i.test(m))
    .slice(0, 50);
  return { daily, models: [...new Set(models)] };
}

/**
 * Check a key's daily limit and model allow-list before a request.
 * Returns the model to use and the full list of allowed model ids
 * (combos expanded), or throws a RouterError.
 */
export function enforceKeyLimits(key, requestedModel, settings) {
  if (!key) return { model: requestedModel, allowedModels: null };
  const limits = keyLimits(key);
  const usage = keyUsage(key);
  if (limits.daily && usage.dayRequests >= limits.daily) {
    throw new RouterError(
      `This API key reached its daily limit of ${limits.daily} requests. It resets at 00:00 UTC.`,
      { status: 429, code: 'daily_limit' },
    );
  }
  let model = requestedModel;
  let allowedModels = null;
  if (limits.models.length) {
    const expanded = new Set();
    for (const id of limits.models) {
      const combo = findCombo(settings, id);
      if (combo) combo.models.forEach((m) => expanded.add(parsePublicModel(m)?.web || m));
      expanded.add(id);
      expanded.add(parsePublicModel(id)?.web || id);
    }
    allowedModels = [...expanded];
    const raw = String(requestedModel || '').trim();
    if (!raw || ['auto', 'default'].includes(raw.toLowerCase())) {
      model = limits.models[0];
    } else {
      const canonical = parsePublicModel(raw)?.web || raw;
      const comboOk = findCombo(settings, raw) && limits.models.some((id) => findCombo(settings, id)?.id === findCombo(settings, raw)?.id);
      if (!comboOk && !expanded.has(raw) && !expanded.has(canonical)) {
        throw new RouterError(
          `This API key may only use: ${limits.models.join(', ')}.`,
          { status: 403, code: 'model_not_allowed' },
        );
      }
    }
  }
  usage.dayRequests += 1;
  save();
  return { model, allowedModels };
}

export function recordKeyUsage(key, { inputTokens = 0, outputTokens = 0, savedTokens = 0, toolCalls = 0 } = {}) {
  if (!key) return;
  const usage = keyUsage(key);
  usage.inputTokens = (usage.inputTokens || 0) + Math.max(0, inputTokens);
  usage.outputTokens = (usage.outputTokens || 0) + Math.max(0, outputTokens);
  usage.savedTokens = (usage.savedTokens || 0) + Math.max(0, savedTokens);
  usage.toolCalls = (usage.toolCalls || 0) + Math.max(0, toolCalls);
  usage.dayInputTokens = (usage.dayInputTokens || 0) + Math.max(0, inputTokens);
  usage.dayOutputTokens = (usage.dayOutputTokens || 0) + Math.max(0, outputTokens);
  save();
}

export function publicKeyUsage(key) {
  const usage = keyUsage(key);
  return {
    day: usage.day,
    dayRequests: usage.dayRequests || 0,
    dayInputTokens: usage.dayInputTokens || 0,
    dayOutputTokens: usage.dayOutputTokens || 0,
    inputTokens: usage.inputTokens || 0,
    outputTokens: usage.outputTokens || 0,
    savedTokens: usage.savedTokens || 0,
    toolCalls: usage.toolCalls || 0,
  };
}

// Claude Code sends ids like "user_<hash>_account__session_<uuid>": keep the
// person part as the user id (memory follows the person, chats stay apart by
// their own history).
export function anthropicUserId(metadata) {
  const raw = String(metadata?.user_id || '');
  return raw.split('_session_')[0].replace(/_account_*$/, '') || raw;
}


/* ---------------- tool-call repair ---------------- */

const REPAIR_NO_TOOL = 'NO_TOOL';

/**
 * The model wrote tool-call markup that could not be read (DeepSeek sometimes
 * drops the tool name or writes broken JSON). Ask it once, in the same chat,
 * to send the call again in the strict format. Returns calls or null.
 */
export async function repairToolCalls({ rawOutput, reason, head = '', agent, options, completeReply }) {
  const names = [...agent.known].slice(0, 40).join(', ');
  const note = [
    `[Router] Your last tool call could not be used because ${reason || 'it was malformed'}.`,
    'Send the SAME tool call(s) again now, using ONLY this exact format and nothing else:',
    '<tool_call>',
    '{"name": "TOOL_NAME", "arguments": {"param": "value"}}',
    '</tool_call>',
    `Tool names you can use: ${names}.`,
    `If you did not mean to call a tool, reply with only: ${REPAIR_NO_TOOL}`,
  ].join('\n');
  const extend = (list) => [...list, { role: 'assistant', content: rawOutput }, { role: 'user', content: note }];
  const altMessages = options.altMessages
    ? Object.fromEntries(Object.entries(options.altMessages).map(([key, list]) => [key, extend(list)]))
    : null;
  try {
    // The client will store this turn as: the text it already got + the
    // repaired calls. Fingerprint it the same way so the next step reuses the chat.
    const canonicalize = (raw) => {
      const parsed = parseToolCalls(raw, agent.known);
      return parsed.calls.length ? renderAssistantTurn(head, parsed.calls) : String(raw || '');
    };
    const result = await completeReply({ ...options, onStart: undefined, messages: extend(options.messages), altMessages, canonicalize });
    const parsed = parseToolCalls(result.output, agent.known);
    return parsed.calls.length ? parsed.calls : null;
  } catch {
    return null;
  }
}
