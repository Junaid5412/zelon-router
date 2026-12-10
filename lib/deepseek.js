import { RouterError, sleep, truncate, uuid } from './util.js';
import { save, state } from './store.js';
import { solvePowHash } from './deepseek-pow.js';
import { attachmentFilename, hasImageAttachments } from './attachments.js';

const DEEPSEEK_BASE = 'https://chat.deepseek.com';
const COMPLETION_PATH = '/api/v0/chat/completion';
const FILE_UPLOAD_PATH = '/api/v0/file/upload_file';
const FILE_FETCH_PATH = '/api/v0/file/fetch_files';
const FILE_FAILURE_STATUSES = new Set([
  'FAILED',
  'ERROR',
  'CONTENT_FILTER',
  'CONTENT_TOO_LONG',
  'CANCELLED',
  'CONTENT_EMPTY',
  '_CUSTOM_SYSTEM_ERROR_FAIL',
  '_CUSTOM_FROM_SHARE',
]);
const FILE_CACHE_TTL_MS = 60 * 60 * 1000;
const FILE_CACHE_MAX = 500;
const fileCache = new Map();
const CLIENT_VERSION = '2.4.0';
const CLIENT_BUNDLE_ID = 'com.deepseek.chat';
const APP_VERSION = '20250120.1';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

const EFFORT_OPTIONS = [
  { id: 'low', name: 'Low' },
  { id: 'medium', name: 'Medium' },
  { id: 'high', name: 'High' },
  { id: 'xhigh', name: 'Extra' },
  { id: 'max', name: 'Max' },
];

const MODEL_DEFINITIONS = [
  {
    id: 'deepseek-chat',
    name: 'DeepSeek Chat',
    short: 'DeepSeek',
    description: 'DeepSeek V3 web chat without deep thinking.',
    thinking: false,
    modelType: 'default',
    aliases: ['deepseek', 'deepseek-v3'],
  },
  {
    id: 'deepseek-reasoner',
    name: 'DeepSeek Reasoner',
    short: 'Reasoner',
    description: 'DeepSeek web reasoning mode with visible deep thinking.',
    thinking: true,
    modelType: 'default',
    aliases: ['deepseek-r1', 'deepseek-reasoning'],
  },
  {
    id: 'deepseek-expert',
    name: 'DeepSeek Expert',
    short: 'Expert',
    description: 'DeepSeek expert web model.',
    thinking: true,
    modelType: 'expert',
    aliases: [],
  },
  {
    id: 'deepseek-vision',
    name: 'DeepSeek Vision',
    short: 'Vision',
    description: 'DeepSeek web vision model for images, PDFs, and uploaded files.',
    thinking: false,
    modelType: 'vision',
    vision: true,
    aliases: ['deepseek-vl'],
  },
];

export const DEEPSEEK_MODEL_IDS = MODEL_DEFINITIONS.map((model) => model.id);
const MODEL_BY_ID = new Map(MODEL_DEFINITIONS.map((model) => [model.id, model]));
const MODEL_ALIASES = new Map();
for (const definition of MODEL_DEFINITIONS) {
  MODEL_ALIASES.set(definition.id, definition.id);
  for (const alias of definition.aliases || []) MODEL_ALIASES.set(alias, definition.id);
}
const DEFAULT_VISION_MODEL =
  MODEL_DEFINITIONS.find((model) => model.vision)?.id || 'deepseek-vision';

export function normalizeDeepSeekToken(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';

  if (/^authorization\s*:/i.test(value)) {
    value = value.replace(/^authorization\s*:/i, '').trim();
  }
  if (/^bearer\s+/i.test(value)) {
    value = value.replace(/^bearer\s+/i, '').trim();
  }
  if (/^usertoken\s*=/i.test(value)) {
    value = value.replace(/^usertoken\s*=/i, '').trim();
  }
  if (value.startsWith('{') || value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') value = parsed;
      else if (parsed && typeof parsed === 'object') {
        value = parsed.value || parsed.token || parsed.userToken || '';
      }
    } catch {
      // Keep the raw value.
    }
  }
  return String(value || '')
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\r\n\t]/g, '')
    .trim();
}

function ensureDeviceId(account) {
  if (!account.deviceId) {
    account.deviceId = uuid();
    save();
  }
  return account.deviceId;
}

function cookieHeader(account) {
  const jar = account.cookies && typeof account.cookies === 'object' ? account.cookies : {};
  return Object.entries(jar)
    .filter(([name, value]) => name && typeof value === 'string' && value)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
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
    if (!name || value.length > 4096 || account.cookies[name] === value) continue;
    account.cookies[name] = value;
    changed = true;
  }

  if (changed) {
    const names = Object.keys(account.cookies);
    if (names.length > 40) {
      for (const name of names.slice(0, names.length - 40)) delete account.cookies[name];
    }
    save();
  }
}

function baseHeaders(account, accept = 'application/json') {
  return {
    accept,
    'accept-language': 'en-US,en;q=0.9',
    authorization: `Bearer ${normalizeDeepSeekToken(account.sessionKey)}`,
    'content-type': 'application/json',
    'user-agent': account.userAgent || DEFAULT_USER_AGENT,
    origin: DEEPSEEK_BASE,
    referer: `${DEEPSEEK_BASE}/a/chat/`,
    'x-app-version': APP_VERSION,
    'x-client-bundle-id': CLIENT_BUNDLE_ID,
    'x-client-locale': 'en_US',
    'x-client-platform': 'web',
    'x-client-version': CLIENT_VERSION,
    'x-client-timezone-offset': String(-new Date().getTimezoneOffset() * 60),
    'sec-ch-ua': '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
  };
}

let hifCache = { at: 0, headers: {} };
async function hifHeaders() {
  if (Date.now() - hifCache.at < 10 * 60_000) return hifCache.headers;

  const urls = [
    ['x-hif-leim', 'https://hif-leim.deepseek.com/query'],
    ['x-hif-dliq', 'https://hif-dliq.deepseek.com/query'],
  ];
  const entries = await Promise.all(
    urls.map(async ([name, url]) => {
      try {
        const response = await fetch(url, {
          headers: { origin: DEEPSEEK_BASE, referer: `${DEEPSEEK_BASE}/` },
          signal: AbortSignal.timeout(2500),
        });
        const payload = await response.json();
        const value = payload?.data?.biz_data?.value;
        return value ? [name, String(value)] : null;
      } catch {
        return null;
      }
    }),
  );

  const headers = {};
  for (const entry of entries) {
    if (entry) headers[entry[0]] = entry[1];
  }
  hifCache = { at: Date.now(), headers };
  return headers;
}

async function request(account, pathname, options = {}) {
  const { method = 'GET', body, signal, accept = 'application/json', headers = {} } = options;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const merged = {
    ...baseHeaders(account, accept),
    ...(await hifHeaders()),
    ...headers,
  };
  if (isForm) delete merged['content-type'];
  const cookie = cookieHeader(account);
  if (cookie) merged.cookie = cookie;

  let response;
  try {
    response = await fetch(`${DEEPSEEK_BASE}${pathname}`, {
      method,
      headers: merged,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal,
      redirect: 'follow',
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      const reason = signal?.reason instanceof Error ? signal.reason.message : 'Request cancelled';
      throw new RouterError(reason, { status: 504, code: 'timeout' });
    }
    throw new RouterError(`Network error talking to DeepSeek: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  }

  captureCookies(account, response);
  return response;
}

function httpError(status, text) {
  if (isDailyLimitMessage(text)) return dailyLimitError(String(text || ''), truncate(String(text || ''), 1000));
  const body = truncate(text || '', 800);
  const looksLikeChallenge = /just a moment|cf-challenge|cloudflare|waf|challenge/i.test(body);
  let message = body;
  try {
    const parsed = JSON.parse(text);
    message = parsed?.msg || parsed?.message || parsed?.error?.message || body;
  } catch {
    // Keep raw text.
  }

  let code = 'upstream';
  if (status === 401) code = 'auth';
  else if (status === 403) code = looksLikeChallenge ? 'cloudflare' : 'access_denied';
  else if (status === 429) code = 'rate_limit';
  else if (/rate|limit|too many|busy/i.test(String(message))) code = 'rate_limit';

  const reason = String(message || '').replace(/\s+/g, ' ').trim();
  return new RouterError(
    `DeepSeek returned HTTP ${status}${reason ? ` — ${truncate(reason, 280)}` : ''}`,
    { status: 502, code, detail: body, cooldownMinutes: code === 'rate_limit' ? null : undefined },
  );
}

// DeepSeek's free chat has a daily quota (since Nov 2026). Its message reads
// like "Due to server overload, the use limit has been reached." Such an
// account is rested until the quota resets (next midnight, China time).
const DAILY_LIMIT_RE = /use limit|limit has been reached|daily (limit|quota)|quota (exceeded|reached)|usage limit|用量|上限/i;

export function isDailyLimitMessage(text) {
  return DAILY_LIMIT_RE.test(String(text || ''));
}

export function minutesUntilDeepSeekReset(now = Date.now()) {
  const chinaOffset = 8 * 60 * 60_000;
  const local = new Date(now + chinaOffset);
  const next = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - chinaOffset;
  return Math.max(30, Math.ceil((next - now) / 60_000) + 5);
}

function dailyLimitError(message, detail) {
  const minutes = minutesUntilDeepSeekReset();
  return new RouterError(
    `DeepSeek daily limit reached for this account — resting it until the quota resets (~${Math.round(minutes / 60)}h). ${truncate(message, 200)}`.trim(),
    { status: 429, code: 'rate_limit', detail, cooldownMinutes: minutes, dailyLimit: true },
  );
}

function apiCodeError(payload) {
  const code = Number(payload?.code);
  const message =
    String(payload?.msg || payload?.message || payload?.toast?.content || '').trim() ||
    'DeepSeek request failed';

  if (isDailyLimitMessage(message)) return dailyLimitError(message, truncate(JSON.stringify(payload), 1000));

  let errorCode = 'upstream';
  if ([40001, 40002, 40003].includes(code) || /token|auth|sign in|login/i.test(message)) {
    errorCode = 'auth';
  } else if (code === 429 || /rate|limit|too many|busy/i.test(message)) {
    errorCode = 'rate_limit';
  } else if (/challenge|cloudflare|waf/i.test(message)) {
    errorCode = 'cloudflare';
  }

  return new RouterError(
    `DeepSeek API error ${Number.isFinite(code) ? code : ''}${message ? ` — ${truncate(message, 280)}` : ''}`.trim(),
    {
      status: 502,
      code: errorCode,
      detail: truncate(JSON.stringify(payload), 1000),
      cooldownMinutes: errorCode === 'rate_limit' ? null : undefined,
    },
  );
}

async function readJsonResponse(account, pathname, options = {}) {
  const response = await request(account, pathname, options);
  const text = await response.text();
  if (!response.ok) throw httpError(response.status, text);

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new RouterError('DeepSeek returned a non-JSON response.', {
      status: 502,
      code: 'upstream',
      detail: truncate(text, 500),
    });
  }

  if (!payload || typeof payload !== 'object') {
    throw new RouterError('DeepSeek returned an invalid response.', {
      status: 502,
      code: 'upstream',
      detail: truncate(text, 500),
    });
  }
  if (payload.code !== undefined && Number(payload.code) !== 0) throw apiCodeError(payload);
  return payload;
}

export async function verifyDeepSeekAccount(account, options = {}) {
  const payload = await readJsonResponse(account, '/api/v0/users/current', {
    signal: options.signal,
  });
  const biz = payload?.data?.biz_data || payload?.data || {};
  const user = biz?.user && typeof biz.user === 'object' ? biz.user : biz;
  const id =
    user?.id || user?.user_id || biz?.user_id || biz?.id || payload?.data?.id || '';
  const email =
    user?.email || user?.mobile_number || user?.phone || user?.name || biz?.email || '';
  const name = user?.name || user?.nickname || email || 'DeepSeek account';

  if (!id && !email) {
    throw new RouterError('DeepSeek did not return a usable account profile.', {
      status: 502,
      code: 'upstream',
    });
  }

  account.deepseekUser = id ? String(id) : null;
  save();

  return {
    id: String(id || email),
    email: String(email || ''),
    name: String(name || 'DeepSeek account'),
  };
}

async function createSession(account, signal) {
  const payload = await readJsonResponse(account, '/api/v0/chat_session/create', {
    method: 'POST',
    body: { character_id: null },
    signal,
  });
  const id = payload?.data?.biz_data?.chat_session?.id;
  if (!id) {
    throw new RouterError('DeepSeek did not return a chat session id.', {
      status: 502,
      code: 'upstream',
    });
  }
  return String(id);
}

async function deleteSession(account, sessionId) {
  const timer = AbortSignal.timeout(15000);
  try {
    await request(account, '/api/v0/chat_session/delete', {
      method: 'POST',
      body: { chat_session_id: sessionId },
      signal: timer,
    });
  } catch {
    // Best-effort cleanup.
  }
}

function fileCacheKey(account, attachment) {
  return `${account.id || 'account'}:${attachment.sha || attachment.name}:${attachment.bytes?.length || 0}`;
}

function readFileCache(account, attachment) {
  const key = fileCacheKey(account, attachment);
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
  const key = fileCacheKey(account, attachment);
  fileCache.delete(key);
  fileCache.set(key, { id, at: Date.now() });
  if (fileCache.size > FILE_CACHE_MAX) {
    const oldest = fileCache.keys().next().value;
    if (oldest !== undefined) fileCache.delete(oldest);
  }
}

function unwrapBizData(payload) {
  return payload?.data?.biz_data ?? payload?.data ?? payload ?? {};
}

async function waitForFileParsed(account, fileId, signal) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const payload = await readJsonResponse(
      account,
      `${FILE_FETCH_PATH}?file_ids=${encodeURIComponent(fileId)}`,
      { signal },
    );
    const biz = unwrapBizData(payload);
    const files = Array.isArray(biz?.files) ? biz.files : Array.isArray(biz) ? biz : [];
    const info = files.find((file) => String(file?.id) === String(fileId)) || files[0] || {};
    const status = String(info?.status || '').toUpperCase();
    if (status === 'SUCCESS') return;
    if (status && FILE_FAILURE_STATUSES.has(status)) {
      throw new RouterError(
        `DeepSeek could not read the attachment (${info?.error_code || status}).`,
        { status: 400, code: 'attachment_failed' },
      );
    }
    await sleep(1000);
  }
  throw new RouterError('DeepSeek file parsing timed out.', {
    status: 504,
    code: 'attachment_timeout',
  });
}

async function uploadAttachment(account, attachment, options = {}) {
  const cached = readFileCache(account, attachment);
  if (cached) return cached;

  const { modelType = 'default', thinkingEnabled = false, signal } = options;
  const challenge = await createPowChallenge(account, signal, FILE_UPLOAD_PATH);
  const answer = await solvePow(challenge);
  if (answer < 0) {
    throw new RouterError('Could not solve the DeepSeek upload proof-of-work challenge.', {
      status: 502,
      code: 'upstream',
    });
  }

  const form = new FormData();
  form.append(
    'file',
    new Blob([attachment.bytes], { type: attachment.mime || 'application/octet-stream' }),
    attachmentFilename(attachment),
  );

  const response = await request(account, FILE_UPLOAD_PATH, {
    method: 'POST',
    signal,
    accept: '*/*',
    headers: {
      'x-ds-pow-response': powResponse(challenge, answer, FILE_UPLOAD_PATH),
      'x-file-size': String(attachment.bytes.length),
      'x-model-type': modelType,
      'x-thinking-enabled': thinkingEnabled ? '1' : '0',
    },
    body: form,
  });

  const text = await response.text();
  if (!response.ok) throw httpError(response.status, text);

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new RouterError('DeepSeek upload returned a non-JSON response.', {
      status: 502,
      code: 'upstream',
    });
  }
  if (payload?.code !== undefined && Number(payload.code) !== 0) throw apiCodeError(payload);

  const biz = unwrapBizData(payload);
  const id = biz?.id || biz?.file?.id || payload?.data?.id || payload?.file_id;
  if (!id) {
    throw new RouterError('DeepSeek upload did not return a file id.', {
      status: 502,
      code: 'upstream',
    });
  }

  await waitForFileParsed(account, id, signal);
  writeFileCache(account, attachment, id);
  return id;
}

export async function uploadAttachments(account, attachments, options = {}) {
  const ids = [];
  for (const attachment of attachments || []) {
    ids.push(await uploadAttachment(account, attachment, options));
  }
  return ids;
}

async function createPowChallenge(account, signal, targetPath = COMPLETION_PATH) {
  const payload = await readJsonResponse(account, '/api/v0/chat/create_pow_challenge', {
    method: 'POST',
    body: { target_path: targetPath },
    signal,
  });
  let challenge = payload?.data?.biz_data?.challenge;
  if (typeof challenge === 'string') {
    try {
      challenge = JSON.parse(challenge);
    } catch {
      challenge = null;
    }
  }
  if (!challenge || !challenge.challenge || !challenge.salt) {
    throw new RouterError('DeepSeek did not return a proof-of-work challenge.', {
      status: 502,
      code: 'upstream',
    });
  }
  if (!challenge.target_path) challenge.target_path = targetPath;
  return challenge;
}

export function solvePowSync(challenge, maxNonce) {
  const prefix = `${challenge?.salt}_${challenge?.expire_at}_`;
  const limit = Math.min(
    Math.max(1, Number(maxNonce ?? challenge?.difficulty) || 100_000),
    5_000_000,
  );
  return solvePowHash(prefix, challenge?.challenge, limit);
}

export async function solvePow(challenge) {
  const prefix = `${challenge?.salt}_${challenge?.expire_at}_`;
  const limit = Math.min(
    Math.max(1, Number(challenge?.difficulty) || 100_000),
    5_000_000,
  );
  const chunk = 4000;
  for (let start = 0; start <= limit; start += chunk) {
    const found = solvePowHash(prefix, challenge?.challenge, Math.min(limit, start + chunk - 1), start);
    if (found >= 0) return found;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return -1;
}

function powResponse(challenge, answer) {
  return Buffer.from(
    JSON.stringify({
      algorithm: challenge.algorithm,
      challenge: challenge.challenge,
      salt: challenge.salt,
      answer,
      signature: challenge.signature,
      target_path: challenge.target_path || COMPLETION_PATH,
    }),
  ).toString('base64');
}

async function* parseSse(body) {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let index;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const event = parseSseBlock(block);
      if (event) yield event;
    }
  }

  buffer += decoder.decode();
  const tail = parseSseBlock(buffer);
  if (tail) yield tail;
}

function parseSseBlock(block) {
  if (!block || !block.trim()) return null;
  let event = '';
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;

  const text = dataLines.join('\n');
  if (text === '[DONE]') return { event: 'close', data: null };
  try {
    return { event, data: JSON.parse(text) };
  } catch {
    return { event, data: text };
  }
}

function handlePayload(event, sse) {
  const out = [];
  if (!event) return out;
  if (event.event === 'close') {
    sse.finished = true;
    return out;
  }
  if (event.event === 'ready' && event.data?.response_message_id) {
    sse.messageId = event.data.response_message_id;
  }

  const pushFragment = (fragment) => {
    if (!fragment || typeof fragment !== 'object') return;
    if (fragment.type === 'RESPONSE') sse.responseSeen = true;
    if (fragment.type === 'THINK') return;
    if (typeof fragment.content === 'string' && fragment.content) out.push(fragment.content);
  };

  const handlePatch = (path, value, operation) => {
    if (!path) return;

    if (path === 'response/status' && value === 'FINISHED') {
      sse.finished = true;
      return;
    }
    if (path === 'response' && Array.isArray(value)) {
      for (const entry of value) {
        if (entry?.p) handlePatch(entry.p, entry.v, entry.o);
        else if (entry?.v) handlePayload({ data: entry.v }, sse);
      }
      return;
    }
    if (path === 'response/fragments' && value) {
      const fragments = Array.isArray(value) ? value : [value];
      for (const fragment of fragments) pushFragment(fragment);
      return;
    }

    let match = /^response\/fragments\/(\d+)\/content$/.exec(path);
    if (match) {
      const index = Number(match[1]);
      if (index === 0 && sse.thinkingEnabled && !sse.responseSeen) return;
      if (operation !== 'SET' && typeof value === 'string' && value) out.push(value);
      return;
    }

    match = /^response\/fragments\/(\d+)$/.exec(path);
    if (match) {
      const index = Number(match[1]);
      const fragments = Array.isArray(value) ? value : [value];
      for (const fragment of fragments) {
        if (!fragment || typeof fragment !== 'object') continue;
        if (fragment.type === 'RESPONSE') sse.responseSeen = true;
        if (index === 0 && sse.thinkingEnabled && fragment.type !== 'RESPONSE' && !sse.responseSeen) {
          continue;
        }
        pushFragment(fragment);
      }
      return;
    }

    if (path === 'response/fragments/-1/content') {
      if (sse.currentActiveIndex === 0 && sse.thinkingEnabled && !sse.responseSeen) return;
      if (operation !== 'SET' && typeof value === 'string' && value) out.push(value);
    }
  };

  const payload = event.data;
  if (!payload || typeof payload !== 'object') return out;

  if (payload.v !== undefined) {
    if (typeof payload.v === 'string') {
      if (payload.v === 'FINISHED') {
        sse.finished = true;
      } else if (payload.p) {
        handlePatch(payload.p, payload.v, payload.o);
      } else if (!sse.thinkingEnabled || sse.responseSeen) {
        out.push(payload.v);
      }
    } else if (payload.p) {
      handlePatch(payload.p, payload.v, payload.o);
    } else if (payload.v?.response) {
      const response = payload.v.response;
      if (response.status === 'FINISHED') sse.finished = true;
      if (response.message_id) sse.messageId = response.message_id;
      for (const fragment of response.fragments || []) pushFragment(fragment);
    } else {
      handlePayload({ data: payload.v }, sse);
    }
  } else if (payload.p) {
    handlePatch(payload.p, payload.v, payload.o);
  }

  if (Array.isArray(payload.fragments)) {
    for (const fragment of payload.fragments) pushFragment(fragment);
  }
  if (payload.response) {
    if (payload.response.status === 'FINISHED') sse.finished = true;
    if (payload.response.message_id) sse.messageId = payload.response.message_id;
    for (const fragment of payload.response.fragments || []) pushFragment(fragment);
  }

  return out;
}

export async function* streamCompletion(account, options) {
  const {
    prompt,
    modelType = 'default',
    thinkingEnabled = false,
    searchEnabled = false,
    attachments = [],
    signal,
    keepConversation = false,
    purge = false,
    conversationId = null,
    parentMessageId = null,
    usage = null,
  } = options;

  // Continue an existing chat (only the new message is sent) or start one.
  const sessionId = conversationId || (await createSession(account, signal));
  const createdHere = !conversationId;
  let succeeded = false;
  if (usage && typeof usage === 'object') usage.deepseek = { sessionId, messageId: null };

  try {
    const effectiveModelType = hasImageAttachments(attachments) ? 'vision' : modelType;
    const refFileIds =
      attachments.length > 0
        ? await uploadAttachments(account, attachments, {
            modelType: effectiveModelType,
            thinkingEnabled,
            signal,
          })
        : [];

    const challenge = await createPowChallenge(account, signal);
    const answer = await solvePow(challenge);
    if (answer < 0) {
      throw new RouterError('Could not solve the DeepSeek proof-of-work challenge.', {
        status: 502,
        code: 'upstream',
      });
    }

    const response = await request(account, COMPLETION_PATH, {
      method: 'POST',
      signal,
      accept: 'text/event-stream',
      headers: { 'x-ds-pow-response': powResponse(challenge, answer) },
      body: {
        chat_session_id: sessionId,
        parent_message_id: parentMessageId ? Number(parentMessageId) || parentMessageId : null,
        model_type: effectiveModelType,
        prompt,
        ref_file_ids: refFileIds,
        thinking_enabled: Boolean(thinkingEnabled),
        search_enabled: Boolean(searchEnabled),
        character_id: null,
        action: null,
        preempt: false,
        device_id: ensureDeviceId(account),
      },
    });

    if (!response.ok) throw httpError(response.status, await response.text());
    // Errors (quota, bad parent, etc.) can come back as plain JSON.
    if (/application\/json/i.test(response.headers.get('content-type') || '')) {
      const payload = await response.json().catch(() => null);
      throw apiCodeError(payload || { msg: 'DeepSeek returned an unexpected reply.' });
    }
    if (!response.body) {
      throw new RouterError('DeepSeek returned an empty stream.', {
        status: 502,
        code: 'empty',
      });
    }

    const sse = {
      thinkingEnabled: Boolean(thinkingEnabled),
      responseSeen: false,
      currentActiveIndex: 0,
      finished: false,
      messageId: null,
    };
    let emitted = false;

    for await (const event of parseSse(response.body)) {
      // An error inside the stream (no text yet) becomes a real error.
      const data = event?.data;
      if (!emitted && data && typeof data === 'object' && (event.event === 'error' || (data.code && data.code !== 0 && (data.msg || data.message)) || data.toast?.content)) {
        throw apiCodeError(data);
      }
      const chunks = handlePayload(event, sse);
      for (const chunk of chunks) {
        emitted = true;
        yield chunk;
      }
      if (sse.finished) break;
    }

    if (!emitted) {
      throw new RouterError('DeepSeek returned an empty response.', {
        status: 502,
        code: 'empty',
      });
    }
    if (usage && typeof usage === 'object') usage.deepseek = { sessionId, messageId: sse.messageId };
    succeeded = true;
  } finally {
    // A chat we just created that failed is useless: always remove it.
    if (createdHere && !succeeded) {
      deleteSession(account, sessionId).catch(() => {});
    } else if ((state().settings.deleteConversations || purge) && !keepConversation) {
      deleteSession(account, sessionId).catch(() => {});
    }
  }
}

export function deepSeekModelConfig() {
  const options = EFFORT_OPTIONS.map((option) => ({
    ...option,
    recommended: option.id === 'medium',
  }));
  const thinkingTemplate = {
    type: 'effort_and_mode',
    description: 'DeepSeek deep thinking',
    effort: 'medium',
    mode: 'auto',
    always_on: false,
    effort_options: options,
  };

  return {
    surface: 'chat',
    fetchedAt: Date.now(),
    models: MODEL_DEFINITIONS.map((model) => ({
      id: model.id,
      name: model.name,
      short_name: model.short,
      description: model.description,
      section: 'main',
      disabled_reason: null,
      vision: Boolean(model.vision),
      thinking: model.thinking ? thinkingTemplate : null,
      fast_mode: null,
    })),
    state: {
      model: 'deepseek-chat',
      thinking: thinkingTemplate,
      thinking_by_model: [],
    },
  };
}

export function resolveDeepSeekRequest(requested, effort, account, options = {}) {
  const raw = String(requested || '').trim().toLowerCase();
  const normalizedEffort = String(effort || '').trim().toLowerCase();
  const highEffort = ['high', 'xhigh', 'extra', 'max', 'ultracode'].includes(normalizedEffort);
  const hasImage = options.hasImage === true;

  let id = null;
  if (hasImage) {
    id = DEFAULT_VISION_MODEL;
  } else {
    const requestedId = MODEL_ALIASES.get(raw);
    if (requestedId) {
      id = requestedId;
    } else if (!raw || raw === 'auto' || raw === 'default') {
      const preferred = String(account?.model || '').trim().toLowerCase();
      id = MODEL_ALIASES.get(preferred) || (highEffort ? 'deepseek-reasoner' : 'deepseek-chat');
    } else {
      return null;
    }
  }

  const definition = MODEL_BY_ID.get(id);
  if (!definition) return null;

  return {
    id,
    modelType: definition.modelType || 'default',
    thinkingEnabled: definition.thinking,
  };
}
