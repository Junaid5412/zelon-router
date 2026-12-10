import { RouterError, classifyForbidden, truncate, uuid } from './util.js';
import { save, state } from './store.js';
import { attachmentFilename } from './attachments.js';
import { availableAccountModels, resolveModelForAccount } from './models.js';

const CLAUDE_BASE = 'https://claude.ai';
let cloudflareRefresher = null;

export function setCloudflareRefresher(handler) {
  cloudflareRefresher = handler;
}

export async function refreshCloudflareCookiesForAccount(account) {
  if (!cloudflareRefresher) return false;
  try {
    await cloudflareRefresher(account);
    return true;
  } catch {
    return false;
  }
}
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export function normalizeSessionKey(raw) {
  let value = String(raw || '').trim();
  if (!value) return '';
  if (value.toLowerCase().startsWith('sessionkey=')) {
    value = value.slice('sessionkey='.length);
  }
  value = value.split(';')[0].replace(/[\r\n\t]/g, '').trim();
  return value;
}

function ensureDeviceId(account) {
  if (!account.deviceId) {
    account.deviceId = uuid();
    save();
  }
  return account.deviceId;
}

function cookieHeader(account) {
  const parts = [`sessionKey=${normalizeSessionKey(account.sessionKey)}`];
  const jar =
    account.cookies && typeof account.cookies === 'object' ? account.cookies : {};

  for (const [name, value] of Object.entries(jar)) {
    if (!name || name === 'sessionKey' || typeof value !== 'string' || !value) continue;
    parts.push(`${name}=${value}`);
  }

  return parts.join('; ');
}

// Expiry time (ms) from a Set-Cookie line, or null for a session cookie.
function cookieExpiry(line) {
  const text = String(line);
  const maxAge = /;\s*max-age=(-?\d+)/i.exec(text);
  if (maxAge) return Date.now() + Number(maxAge[1]) * 1000;
  const expires = /;\s*expires=([^;]+)/i.exec(text);
  const at = expires ? Date.parse(expires[1]) : NaN;
  return Number.isFinite(at) ? at : null;
}

function captureCookies(account, response) {
  let received = [];
  try {
    if (typeof response.headers.getSetCookie === 'function') {
      received = response.headers.getSetCookie();
    } else {
      const combined = response.headers.get('set-cookie');
      if (combined) received = combined.split(/,(?=\s*[^;,=\s]+=)/);
    }
  } catch {
    return;
  }

  if (!received.length) return;

  if (!account.cookies || typeof account.cookies !== 'object') account.cookies = {};
  let changed = false;

  for (const line of received) {
    const pair = String(line).split(';')[0];
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;

    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (name === 'sessionKey') {
      const expiresAt = cookieExpiry(line);
      if (expiresAt && account.sessionExpiresAt !== expiresAt) {
        account.sessionExpiresAt = expiresAt;
        changed = true;
      }
      continue;
    }
    if (!name || value.length > 4096) continue;
    if (account.cookies[name] === value) continue;

    account.cookies[name] = value;
    changed = true;
  }

  if (changed) {
    const names = Object.keys(account.cookies);
    if (names.length > 30) {
      for (const name of names.slice(0, names.length - 30)) {
        delete account.cookies[name];
      }
    }
    save();
  }
}

function baseHeaders(account, accept = 'application/json') {
  const userAgent = account.userAgent || USER_AGENT;
  const chromeVersion = /Chrome\/(\d+)/.exec(userAgent)?.[1] || '136';

  return {
    accept,
    'accept-language': 'en-US,en;q=0.9',
    cookie: cookieHeader(account),
    'user-agent': userAgent,
    origin: CLAUDE_BASE,
    referer: `${CLAUDE_BASE}/new`,
    'anthropic-client-platform': 'web_claude_ai',
    'anthropic-client-version': '1.0.0',
    'anthropic-device-id': ensureDeviceId(account),
    'sec-ch-ua': `"Chromium";v="${chromeVersion}", "Google Chrome";v="${chromeVersion}", "Not.A/Brand";v="99"`,
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
  };
}

function timeoutSignal(ms, parent) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${Math.round(ms / 1000)}s`));
  }, ms);
  const signals = [controller.signal];
  if (parent) signals.push(parent);
  const signal =
    typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : controller.signal;
  return {
    signal,
    clear: () => clearTimeout(timer),
  };
}

async function request(account, pathname, options = {}) {
  const { method = 'GET', body, signal, accept = 'application/json' } = options;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const headers = { ...baseHeaders(account, accept), ...(options.headers || {}) };
  if (isForm) delete headers['content-type'];
  else if (body !== undefined) headers['content-type'] = 'application/json';

  let response;
  try {
    response = await fetch(pathname.startsWith('http') ? pathname : `${CLAUDE_BASE}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal,
      redirect: 'follow',
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      const reason = signal?.reason instanceof Error ? signal.reason.message : 'Request cancelled';
      throw new RouterError(reason, { status: 504, code: 'timeout' });
    }
    throw new RouterError(`Network error talking to Claude: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  }
  captureCookies(account, response);
  return response;
}

function httpError(context, status, text) {
  let message = truncate(text || '', 500);
  try {
    const parsed = JSON.parse(text);
    message = parsed?.error?.message || parsed?.message || parsed?.error || message;
    if (typeof message !== 'string') message = JSON.stringify(message);
  } catch {
    // Keep raw text.
  }

  const looksLikeCloudflare = /just a moment|cf-challenge|cloudflare/i.test(text || '');
  let code = 'upstream';
  if (status === 401) code = 'auth';
  else if (status === 403) code = looksLikeCloudflare ? 'cloudflare' : classifyForbidden(message);
  else if (status === 429) code = 'rate_limit';
  else if (/limit|quota|too many|usage/i.test(String(message))) code = 'rate_limit';

  let cooldownMinutes = null;
  if (code === 'rate_limit') {
    const messageLimit = /message_limit|message limit|exceeded_limit|five_hour|seven_day|resets_at/i.test(
      `${text || ''} ${message || ''}`,
    );
    cooldownMinutes = messageLimit ? null : 1;
  }

  if (looksLikeCloudflare) {
    return new RouterError(
      'Cloudflare blocked this server. Try again, switch networks, or run the router on a residential connection.',
      { status: 502, code: 'cloudflare', detail: truncate(text, 800) },
    );
  }

  const reason = String(message || '').replace(/\s+/g, ' ').trim();
  return new RouterError(
    `${context ? `${context}: ` : ''}Claude returned HTTP ${status}${reason ? ` — ${truncate(reason, 280)}` : ''}`,
    { status: 502, code, detail: truncate(text, 1200), cooldownMinutes },
  );
}

export async function listOrganizations(account, options = {}) {
  const timer = timeoutSignal(30000, options.signal);
  try {
    const response = await request(account, '/api/organizations', { signal: timer.signal });
    const text = await response.text();
    if (!response.ok) throw httpError('Session check failed', response.status, text);

    let organizations;
    try {
      organizations = JSON.parse(text);
    } catch {
      throw new RouterError(
        'Claude returned a non-JSON response. The session may be expired or blocked.',
        { status: 502, code: 'upstream', detail: truncate(text, 500) },
      );
    }

    if (!Array.isArray(organizations) || organizations.length === 0) {
      throw new RouterError(
        'This session has no Claude organization. Open claude.ai once with this account.',
        { status: 400, code: 'no_org' },
      );
    }

    return organizations
      .filter((org) => org && typeof org === 'object')
      .map((org) => ({
        uuid: org.uuid,
        name: org.name || 'Claude',
        capabilities: Array.isArray(org.capabilities) ? org.capabilities : [],
      }))
      .filter((org) => org.uuid);
  } finally {
    timer.clear();
  }
}

export function pickOrganization(organizations) {
  if (!Array.isArray(organizations) || organizations.length === 0) return null;
  return (
    organizations.find((org) => org.capabilities.includes('chat')) || organizations[0]
  );
}

export async function resolveOrgId(account, signal) {
  if (account.orgId) return account.orgId;

  const organizations = await listOrganizations(account, { signal });
  const org = pickOrganization(organizations);
  if (!org) {
    throw new RouterError('No usable Claude organization was found for this account.', {
      status: 400,
      code: 'no_org',
    });
  }

  account.orgId = org.uuid;
  account.orgName = org.name;
  save();
  return account.orgId;
}

function updateAccountUsage(account, limit) {
  if (!limit || typeof limit !== 'object') return;

  const windows = {};
  for (const [key, value] of Object.entries(limit.windows || {})) {
    if (!value || typeof value !== 'object') continue;
    windows[key] = {
      status: value.status || null,
      utilization: Number(value.utilization) || 0,
      resetsAt: Number(value.resets_at) || null,
    };
  }

  if (Object.keys(windows).length === 0) return;

  account.usage = {
    type: limit.type || null,
    representativeClaim: limit.representativeClaim || null,
    perModelLimit: limit.perModelLimit === true,
    overageInUse: Boolean(limit.overageInUse),
    overageDisabledReason: limit.overageDisabledReason || null,
    windows,
    updatedAt: Date.now(),
  };
  save();
}

function sanitizeCachePerformance(value) {
  if (!value || typeof value !== 'object') return null;

  const output = {};
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === 'number' || typeof child === 'string' || typeof child === 'boolean') {
      output[key] = child;
    }
    if (Object.keys(output).length >= 24) break;
  }

  return Object.keys(output).length
    ? { ...output, updatedAt: Date.now() }
    : null;
}

function sanitizeThinking(thinking) {
  if (!thinking || typeof thinking !== 'object') return null;
  return {
    type: thinking.type || null,
    description: thinking.description || '',
    effort: thinking.effort || null,
    mode: thinking.mode || null,
    always_on: Boolean(thinking.always_on),
    effort_options: Array.isArray(thinking.effort_options)
      ? thinking.effort_options.map((option) => ({
          id: option.id,
          name: option.name || option.id,
          recommended: Boolean(option.recommended),
          badge: option.badge || null,
        }))
      : [],
  };
}

function sanitizeModelSelectorModel(model) {
  return {
    id: String(model.id || ''),
    name: model.name || model.id,
    short_name: model.short_name || model.name || model.id,
    description: model.description || '',
    section: model.section || 'main',
    disabled_reason: model.disabled_reason || null,
    thinking: sanitizeThinking(model.thinking),
    fast_mode: model.fast_mode || null,
  };
}

export async function fetchModelSelector(account, surface = 'chat', options = {}) {
  const orgId = await resolveOrgId(account, options.signal);
  const timer = timeoutSignal(30000, options.signal);

  try {
    const response = await request(
      account,
      `/api/organizations/${orgId}/model_selector/${encodeURIComponent(surface)}`,
      { signal: timer.signal },
    );
    const text = await response.text();
    if (!response.ok) {
      throw httpError('Could not load Claude models', response.status, text);
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new RouterError('Claude returned an invalid model catalog.', {
        status: 502,
        code: 'upstream',
        detail: truncate(text, 500),
      });
    }

    const configs = Array.isArray(payload.model_selector_config)
      ? payload.model_selector_config
      : [];
    const states = Array.isArray(payload.model_selector_state)
      ? payload.model_selector_state
      : [];
    const config = configs.find((entry) => entry.id === surface) || configs[0];
    if (!config || !Array.isArray(config.models)) {
      throw new RouterError('Claude returned an empty model catalog.', {
        status: 502,
        code: 'upstream',
      });
    }

    const state = states.find((entry) => entry.id === surface) || states[0] || null;

    return {
      surface,
      fetchedAt: Date.now(),
      models: config.models
        .filter((model) => model && typeof model.id === 'string')
        .map(sanitizeModelSelectorModel),
      state: state
        ? {
            model: state.model || null,
            thinking: sanitizeThinking(state.thinking),
            thinking_by_model: Array.isArray(state.thinking_by_model)
              ? state.thinking_by_model.map((entry) => ({
                  id: entry.id,
                  thinking: sanitizeThinking(entry.thinking),
                }))
              : [],
          }
        : null,
    };
  } finally {
    timer.clear();
  }
}

async function createConversation(account, orgId, conversationId, signal) {
  const response = await request(account, `/api/organizations/${orgId}/chat_conversations`, {
    method: 'POST',
    signal,
    body: {
      name: '',
      uuid: conversationId,
      include_conversation_preferences: true,
    },
  });

  if (!response.ok) {
    throw httpError('Could not open a conversation', response.status, await response.text());
  }
  return response.json().catch(() => ({}));
}

async function deleteConversation(account, orgId, conversationId) {
  const timer = timeoutSignal(15000);
  try {
    await request(account, `/api/organizations/${orgId}/chat_conversations/${conversationId}`, {
      method: 'DELETE',
      signal: timer.signal,
    });
  } finally {
    timer.clear();
  }
}

async function* parseSSE(body) {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let index;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const event = parseSSEBlock(block);
      if (event) yield event;
    }
  }

  buffer += decoder.decode();
  const tail = parseSSEBlock(buffer);
  if (tail) yield tail;
}

function parseSSEBlock(block) {
  if (!block || !block.trim()) return null;

  let eventName = null;
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return null;

  const data = dataLines.join('\n');
  if (data === '[DONE]') return { type: 'done' };

  try {
    const parsed = JSON.parse(data);
    if (parsed && typeof parsed === 'object' && eventName && !parsed.type) {
      parsed.type = eventName;
    }
    return parsed;
  } catch {
    return { type: eventName || 'raw', text: data };
  }
}

function streamError(message) {
  const text = String(message || 'Claude stream error');
  const rateLimited = /limit|quota|too many|usage/i.test(text);
  const expired = /unauthor|expired|authentication|session/i.test(text);
  const messageLimit = /message_limit|message limit|exceeded_limit|five_hour|seven_day/i.test(
    text,
  );
  return new RouterError(truncate(text, 400), {
    status: 502,
    code: rateLimited ? 'rate_limit' : expired ? 'auth' : 'upstream',
    cooldownMinutes: rateLimited && !messageLimit ? 1 : null,
  });
}

function textFromMessage(message) {
  if (!message || typeof message !== 'object') return '';
  if (typeof message.completion === 'string') return message.completion;
  if (Array.isArray(message.content)) {
    return message.content
      .map((block) => (block && block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
      .join('');
  }
  return '';
}

const FILE_CACHE_TTL_MS = 60 * 60 * 1000;
const FILE_CACHE_MAX = 500;
const fileCache = new Map();

function readFileCache(account, attachment) {
  const key = `${account.id || 'account'}:${attachment.sha || attachment.name}:${attachment.bytes?.length || 0}`;
  const hit = fileCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > FILE_CACHE_TTL_MS) {
    fileCache.delete(key);
    return null;
  }
  fileCache.delete(key);
  fileCache.set(key, hit);
  return hit.id;
}

function writeFileCache(account, attachment, id) {
  const key = `${account.id || 'account'}:${attachment.sha || attachment.name}:${attachment.bytes?.length || 0}`;
  fileCache.delete(key);
  fileCache.set(key, { id, at: Date.now() });
  if (fileCache.size > FILE_CACHE_MAX) {
    const oldest = fileCache.keys().next().value;
    if (oldest !== undefined) fileCache.delete(oldest);
  }
}

async function uploadAttachment(account, orgId, attachment, signal) {
  const cached = readFileCache(account, attachment);
  if (cached) return cached;

  const form = new FormData();
  form.append(
    'file',
    new Blob([attachment.bytes], { type: attachment.mime || 'application/octet-stream' }),
    attachmentFilename(attachment),
  );

  const response = await request(account, `/api/${orgId}/upload`, {
    method: 'POST',
    signal,
    accept: '*/*',
    headers: { referer: `${CLAUDE_BASE}/new` },
    body: form,
  });

  const text = await response.text();
  if (!response.ok) throw httpError('Upload failed', response.status, text);

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new RouterError('Claude upload returned a non-JSON response.', {
      status: 502,
      code: 'upstream',
      detail: truncate(text, 500),
    });
  }

  const id = payload?.file_uuid || payload?.uuid || payload?.file?.uuid || payload?.file?.id;
  if (!id) {
    throw new RouterError('Claude upload did not return a file UUID.', {
      status: 502,
      code: 'upstream',
      detail: truncate(text, 500),
    });
  }

  writeFileCache(account, attachment, id);
  return id;
}

export async function uploadAttachments(account, orgId, attachments, signal) {
  const ids = [];
  for (const attachment of attachments || []) {
    ids.push(await uploadAttachment(account, orgId, attachment, signal));
  }
  return ids;
}

export async function* streamCompletion(account, options) {
  const {
    prompt,
    model,
    effort,
    thinkingMode,
    signal,
    timezone,
    parentMessageUuid,
    keepConversation,
    attachments = [],
  } = options;
  // Chats that carried uploaded files are always removed afterwards, so the
  // files do not stay in the account, whatever the delete setting says.
  const purge = options.purge === true;
  const conversationId = options.conversationId || uuid();
  const orgId = await resolveOrgId(account, signal);
  const fileIds =
    attachments.length > 0
      ? await uploadAttachments(account, orgId, attachments, signal)
      : [];

  if (options.createConversation !== false) {
    await createConversation(account, orgId, conversationId, signal);
  }

  try {
    const response = await request(
      account,
      `/api/organizations/${orgId}/chat_conversations/${conversationId}/completion`,
      {
        method: 'POST',
        signal,
        accept: 'text/event-stream',
        headers: { referer: `${CLAUDE_BASE}/chat/${conversationId}` },
        body: {
          prompt,
          timezone: timezone || 'Asia/Kolkata',
          locale: 'en-US',
          attachments: [],
          files: fileIds,
          model,
          ...(parentMessageUuid ? { parent_message_uuid: parentMessageUuid } : {}),
          ...(effort ? { effort } : {}),
          ...(thinkingMode ? { thinking_mode: thinkingMode } : {}),
        },
      },
    );

    if (!response.ok) {
      throw httpError('Completion failed', response.status, await response.text());
    }
    if (!response.body) {
      throw new RouterError('Claude returned an empty stream.', { status: 502, code: 'empty' });
    }

    let emitted = false;
    let legacyPartial = '';
    let fallbackText = '';

    for await (const event of parseSSE(response.body)) {
      const type = event?.type;
      if (!type) continue;

      if (type === 'error') {
        const message =
          typeof event.error === 'string'
            ? event.error
            : event.error?.message || event.text || 'Claude reported a stream error';
        throw streamError(message);
      }

      if (type === 'message_limit' && event.message_limit) {
        updateAccountUsage(account, event.message_limit);
      } else if (event.messageLimit) {
        updateAccountUsage(account, event.messageLimit);
      }

      if (type === 'cache_performance' && event.cache_performance) {
        const cache = sanitizeCachePerformance(event.cache_performance);
        if (cache) {
          // Field names vary; take the first number that means "read from cache".
          const readKey = Object.keys(cache).find(
            (key) => typeof cache[key] === 'number' && /(cache.*read|read.*cache|cached|cache_hit)/i.test(key) && !/creat|write/i.test(key),
          );
          const readTokens = Math.max(0, Number(readKey ? cache[readKey] : 0) || 0);
          account.cacheReports = (account.cacheReports || 0) + 1;
          if (readTokens > 0) {
            if (options.usage && typeof options.usage === 'object') {
              // The caller records it with the request (log + stats) once.
              options.usage.cachedTokens = (options.usage.cachedTokens || 0) + readTokens;
            } else {
              const stats =
                account.stats ||
                (account.stats = { requests: 0, success: 0, errors: 0 });
              stats.cachedTokens = (stats.cachedTokens || 0) + readTokens;
              state().stats.totalCachedTokens =
                (state().stats.totalCachedTokens || 0) + readTokens;
            }
          }
          account.cachePerformance = cache;
          save();
        }
      }

      if (type === 'done' || type === 'message_stop' || type === 'ping') continue;

      if (typeof event.completion === 'string' && event.completion) {
        const next = event.completion;
        if (next.startsWith(legacyPartial)) {
          const addition = next.slice(legacyPartial.length);
          if (addition) {
            emitted = true;
            yield addition;
          }
        } else {
          emitted = true;
          yield next;
        }
        legacyPartial = next;
      }

      const deltaText =
        typeof event.delta?.text === 'string'
          ? event.delta.text
          : typeof event.content_block?.text === 'string'
            ? event.content_block.text
            : '';
      if (deltaText) {
        emitted = true;
        yield deltaText;
      }

      const messageText = textFromMessage(event.message);
      if (messageText) fallbackText = messageText;
    }

    if (!emitted && fallbackText) {
      emitted = true;
      yield fallbackText;
    }
    if (!emitted) {
      throw new RouterError('Claude returned an empty response.', { status: 502, code: 'empty' });
    }
  } finally {
    if ((state().settings.deleteConversations || purge) && !keepConversation) {
      deleteConversation(account, orgId, conversationId).catch(() => {});
    }
  }
}

export async function getLastAssistantUuid(account, conversationId, signal) {
  const orgId = await resolveOrgId(account, signal);
  const timer = timeoutSignal(20000, signal);

  try {
    const response = await request(
      account,
      `/api/organizations/${orgId}/chat_conversations/${conversationId}?tree=True&rendering_mode=messages&render_all_tools=true`,
      { signal: timer.signal },
    );
    const text = await response.text();
    if (!response.ok) {
      throw httpError('Could not read the conversation', response.status, text);
    }

    const data = JSON.parse(text);
    const messages = Array.isArray(data.chat_messages) ? data.chat_messages : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.sender === 'assistant' && message.uuid) return message.uuid;
    }
    return null;
  } finally {
    timer.clear();
  }
}

export async function refreshAccountUsage(account, options = {}) {
  const { signal, timeoutMs = 45000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Usage ping timed out.'));
  }, timeoutMs);
  const signals = [controller.signal];
  if (signal) signals.push(signal);
  const combined =
    typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : controller.signal;

  const orgId = await resolveOrgId(account, combined);
  const settings = state().settings;
  // Turn 'auto' / aliases into a real Claude model id this account can use.
  const preferred = resolveModelForAccount(account.model || settings.defaultModel || 'auto', account, settings);

  // Try the account's normal model first; if Claude says that model is not
  // available for this account right now, fall back to others it can use.
  const candidates = [preferred];
  for (const id of availableAccountModels(account)) {
    if (!candidates.includes(id)) candidates.push(id);
  }

  let lastError = null;
  try {
    for (const model of candidates.slice(0, 4)) {
      const conversationId = uuid();
      try {
        const stream = streamCompletion(account, {
          prompt: 'ok',
          conversationId,
          model,
          signal: combined,
          keepConversation: false,
        });
        const first = await stream.next();
        if (!first.done) {
          for await (const _ of stream) {
            // Drain the stream so message_limit events are captured.
          }
        }
        return;
      } catch (error) {
        lastError = error;
        const text = String(error?.message || '');
        const modelProblem = /model/i.test(text) && /(not available|isn.?t available|unavailable|not allowed|invalid model|403)/i.test(text);
        if (!modelProblem || combined.aborted) throw error;
      } finally {
        try {
          await deleteConversation(account, orgId, conversationId);
        } catch {
          // Best-effort cleanup.
        }
      }
    }
    if (lastError) throw lastError;
  } finally {
    clearTimeout(timer);
  }
}
