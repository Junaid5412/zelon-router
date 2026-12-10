// Anthropic Messages API (POST /v1/messages) so Claude Code and other
// Anthropic SDK clients can use the router. Tool use works through the same
// tool protocol as the OpenAI endpoint (see tools.js).
import { repairToolCalls, anthropicUserId, enforceKeyLimits, prepareAnthropicRequest, recordKeyUsage } from './agent.js';
import { checkApiKey, checkKeyRateLimit } from './api.js';
import { buildPrompt, completeReply, generateReply } from './chat.js';
import { logRequestLine, readJson, requestDeadline, sendJson } from './http.js';
import { cleanUserId, memoriesFor, memorySystemMessage, memoryWanted, rememberFromBody, userScope } from './memory.js';
import { friendlyModelName } from './models.js';
import { mapClientModel } from './routing.js';
import { recordSecurityEvent } from './security.js';
import { save, state } from './store.js';
import { ToolCallStream, newCallId, parseToolCalls } from './tools.js';
import { RouterError, estimateTokens, randomHex } from './util.js';

function errorType(status, code) {
  if (status === 401) return 'authentication_error';
  if (status === 403) return 'permission_error';
  if (status === 404) return 'not_found_error';
  if (status === 413) return 'request_too_large';
  if (status === 429 || code === 'rate_limit' || code === 'daily_limit') return 'rate_limit_error';
  if (status === 400) return 'invalid_request_error';
  if (status === 529 || code === 'overloaded') return 'overloaded_error';
  return 'api_error';
}

function anthropicError(error) {
  const status = Number(error?.status) || 500;
  return { type: 'error', error: { type: errorType(status, error?.code), message: String(error?.message || 'Request failed') } };
}

function sendAnthropicError(res, error) {
  const status = Number(error?.status) || 500;
  if (res.headersSent) return;
  sendJson(res, status >= 400 && status < 600 ? status : 500, anthropicError(error));
}

// Claude Code "thinking": { type: "enabled", budget_tokens } -> router effort.
function effortFrom(body) {
  if (body.thinking?.type === 'enabled') {
    const budget = Number(body.thinking.budget_tokens) || 0;
    return budget >= 16000 ? 'high' : 'medium';
  }
  return body.metadata?.effort ?? undefined;
}

function toolUseBlocks(calls) {
  return calls.map((call) => ({ type: 'tool_use', id: newCallId('toolu'), name: call.name, input: call.arguments ?? {} }));
}

export async function handleAnthropicMessages(req, res, url) {
  const auth = checkApiKey(req);
  if (!auth.ok) {
    recordSecurityEvent({ type: 'api_key_rejected', status: auth.status, key: String(req.headers['x-api-key'] || '').slice(0, 12), ip: req.zelonIp || '' });
    return sendJson(res, auth.status, anthropicError(new RouterError(auth.message, { status: auth.status })));
  }

  try {
    const body = await readJson(req, 128 * 1024 * 1024);

    // Token counting (Claude Code uses it to manage its context).
    if (url.pathname.endsWith('/count_tokens')) {
      const prepared = prepareAnthropicRequest(body);
      return sendJson(res, 200, { input_tokens: estimateTokens(buildPrompt(prepared.messages)) });
    }

    const rate = checkKeyRateLimit(auth.key?.id);
    if (!rate.allowed) {
      res.setHeader('retry-after', String(rate.retryAfter));
      throw new RouterError('Per-key rate limit exceeded. Slow down.', { status: 429, code: 'rate_limit' });
    }
    if (!Array.isArray(body.messages) || !body.messages.length) {
      throw new RouterError('"messages" must be a non-empty array.', { status: 400, code: 'bad_request' });
    }

    const db = state();
    const userId = cleanUserId(req.headers['x-user-id'] || anthropicUserId(body.metadata) || '');
    const scope = userScope(auth.key?.id, userId);
    const sessionId = String(req.headers['x-session-id'] || body.metadata?.session_id || '').slice(0, 200);
    const requested = mapClientModel(body.model, db.accounts);
    const limit = enforceKeyLimits(auth.key, requested, db.settings);

    const agent = prepareAnthropicRequest(body);
    rememberFromBody(auth.key?.id, userId, body);
    if (memoryWanted(auth.key, body, req.headers)) {
      const note = memorySystemMessage(memoriesFor(auth.key?.id, userId));
      if (note) {
        agent.messages.unshift(note);
        agent.altMessages?.deepseek?.unshift(note);
      }
    }

    db.stats.totalRequests += 1;
    if (auth.key) {
      auth.key.requests = (auth.key.requests || 0) + 1;
      auth.key.lastUsedAt = Date.now();
    }
    save();

    const controller = new AbortController();
    const deadline = requestDeadline(controller, db.settings.requestTimeoutSeconds);
    const logBase = { path: 'messages', key: auth.key?.name, model: body.model, stream: body.stream === true, tools: agent?.specs?.length || 0 };
    let finished = false;
    res.on('close', () => {
      if (!finished) {
        logRequestLine({ ...logBase, result: 'client_closed', after: `${((Date.now() - deadline.startedAt) / 1000).toFixed(1)}s` });
        controller.abort(new Error('Client disconnected.'));
      }
    });

    const options = {
      messages: agent.messages,
      altMessages: agent.altMessages,
      canonicalize: agent.toolsActive ? agent.canonicalize : null,
      allowedModels: limit.allowedModels,
      model: limit.model,
      effort: effortFrom(body),
      sessionId,
      source: 'api',
      clientId: auth.key?.id,
      scope,
      signal: controller.signal,
      onActivity: deadline.touch,
    };

    try {
      if (body.stream === true) await streamMessages(res, body, agent, options, auth.key);
      else await jsonMessages(res, body, agent, options, auth.key);
      logRequestLine({ ...logBase, result: 'ok', took: `${((Date.now() - deadline.startedAt) / 1000).toFixed(1)}s` });
    } catch (error) {
      logRequestLine({ ...logBase, result: 'error', code: error?.code, took: `${((Date.now() - deadline.startedAt) / 1000).toFixed(1)}s`, msg: String(controller.signal.reason?.message || error?.message || '') });
      throw error;
    } finally {
      finished = true;
      deadline.clear();
    }
  } catch (error) {
    sendAnthropicError(res, error);
  }
}

async function jsonMessages(res, body, agent, options, key) {
  const result = await completeReply(options);
  const parsed = agent.toolsActive ? parseToolCalls(result.output, agent.known) : { text: result.output, calls: [] };
  if (parsed.broken) {
    const fixed = await repairToolCalls({ rawOutput: result.output, reason: parsed.reason, head: parsed.head, agent, options, completeReply });
    if (fixed) {
      parsed.calls = fixed;
      parsed.text = parsed.head;
    }
  }
  const content = [];
  if (parsed.text) content.push({ type: 'text', text: parsed.text });
  content.push(...toolUseBlocks(parsed.calls));
  if (!content.length) content.push({ type: 'text', text: '' });
  recordKeyUsage(key, {
    inputTokens: result.usage.prompt_tokens,
    outputTokens: result.usage.completion_tokens,
    savedTokens: result.savedTokens || 0,
    toolCalls: parsed.calls.length,
  });
  sendJson(res, 200, {
    id: `msg_${randomHex(12)}`,
    type: 'message',
    role: 'assistant',
    model: body.model || result.model,
    content,
    stop_reason: parsed.calls.length ? 'tool_use' : 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: result.usage.prompt_tokens, output_tokens: result.usage.completion_tokens },
  });
}

async function streamMessages(res, body, agent, options, key) {
  // Headers go out at once and pings keep the connection alive while the
  // router picks an account (or compacts a long history).
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const send = (type, data) => {
    if (!res.writableEnded) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  };
  const id = `msg_${randomHex(12)}`;
  const inputEstimate = estimateTokens(buildPrompt(options.messages));
  send('message_start', {
    message: {
      id,
      type: 'message',
      role: 'assistant',
      model: body.model || 'auto',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: inputEstimate, output_tokens: 1 },
    },
  });
  const ping = setInterval(() => send('ping', {}), 10_000);

  let meta = null;
  let output = '';
  let textOpen = false;
  let index = 0;
  const parser = agent.toolsActive ? new ToolCallStream(agent.known) : null;
  const sendText = (text) => {
    if (!text) return;
    if (!textOpen) {
      send('content_block_start', { index, content_block: { type: 'text', text: '' } });
      textOpen = true;
    }
    send('content_block_delta', { index, delta: { type: 'text_delta', text } });
  };

  try {
    for await (const chunk of generateReply({ ...options, onStart: (info) => { meta = info; } })) {
      output += chunk;
      sendText(parser ? parser.push(chunk) : chunk);
    }
  } catch (error) {
    clearInterval(ping);
    send('error', anthropicError(error));
    res.end();
    logRequestLine({ path: 'messages', result: 'stream_error', code: error?.code, msg: String(options.signal?.reason?.message || error?.message || '') });
    return;
  }

  let calls = [];
  if (parser) {
    const tail = parser.end();
    calls = tail.calls;
    if (tail.broken) {
      const fixed = await repairToolCalls({ rawOutput: output, reason: tail.reason, head: tail.head, agent, options, completeReply });
      if (fixed) calls = fixed;
      else sendText(tail.text);
    } else sendText(tail.text);
  }
  clearInterval(ping);
  if (textOpen) {
    send('content_block_stop', { index });
    index += 1;
  }
  for (const block of toolUseBlocks(calls)) {
    send('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
    send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    send('content_block_stop', { index });
    index += 1;
  }
  if (index === 0) {
    // Always return at least one (empty) text block.
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_stop', { index: 0 });
  }
  const outputTokens = estimateTokens(output);
  send('message_delta', {
    delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: outputTokens },
  });
  send('message_stop', {});
  res.end();
  recordKeyUsage(key, {
    inputTokens: meta?.inputTokens || inputEstimate,
    outputTokens,
    savedTokens: meta?.savedTokens || 0,
    toolCalls: calls.length,
  });
  if (meta?.model) res.zelonModel = friendlyModelName(meta.model);
}
