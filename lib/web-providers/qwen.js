import crypto from 'node:crypto';
import { RouterError } from '../util.js';
import {
  DEFAULT_USER_AGENT,
  apiError,
  cookieHeader,
  fallbackModels,
  httpError,
  mergeCookies,
  parseSse,
  readJson,
  webModelConfig,
} from './common.js';

const BASE = 'https://chat.qwen.ai';
const AUTH_BASE = 'https://auth.qwen.ai';
const FALLBACK_MODELS = ['qwen3.7-plus', 'qwen3.6-plus', 'qwen3.5-plus', 'qwen3-max'];
const tokenCache = new Map();
let midToken = { value: null, at: 0 };

export function normalizeCredential(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^authorization\s*:/i.test(value)) value = value.replace(/^authorization\s*:/i, '').trim();
  if (/^bearer\s+/i.test(value)) value = value.replace(/^bearer\s+/i, '').trim();
  if (/^refresh_token\s*=/i.test(value)) value = value.replace(/^refresh_token\s*=/i, '').trim();
  if (value.startsWith('{') || value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') value = parsed;
      else if (parsed && typeof parsed === 'object') {
        value = parsed.refresh_token || parsed.access_token || parsed.token || '';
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

function jwtExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return Number(payload.exp) ? Number(payload.exp) * 1000 : null;
  } catch {
    return null;
  }
}

async function getMidToken() {
  if (midToken.value && Date.now() - midToken.at < 10 * 60_000) return midToken.value;
  try {
    const response = await fetch('https://sg-wum.alibaba.com/w/wu.json', {
      signal: AbortSignal.timeout(5000),
      headers: { 'user-agent': DEFAULT_USER_AGENT },
    });
    const text = await response.text();
    const match = /(?:umx\.wu|__fycb)\('([^']+)'\)/.exec(text);
    if (match) midToken = { value: match[1], at: Date.now() };
  } catch {
    // Best effort.
  }
  return midToken.value;
}

function randomHash() {
  return crypto.randomInt(0, 0xffffffff);
}

function deviceIdFor(account) {
  const stable = crypto.createHash('sha256').update(String(account.id || account.sessionKey || 'qwen')).digest('hex');
  return stable.slice(0, 20);
}

function bxUa(account) {
  const timestamp = Date.now();
  const fields = [
    deviceIdFor(account),
    'websdk-2.3.15d',
    String(timestamp),
    '91',
    '1|15',
    'en-US',
    String(-new Date().getTimezoneOffset()),
    '16705151|12791',
    '1920|947|283|797|158|0|1920|947|1920|798|0|0',
    '5',
    'Win32',
    '10',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)|Google Inc. (Google)',
    '30|30',
    '0',
    '28',
    `5|${randomHash()}`,
    randomHash(),
    randomHash(),
    '1',
    '0',
    '1',
    '0',
    'P',
    '0',
    '0',
    '0',
    '416',
    'Google Inc.',
    '8',
    '-1|0|0|0|0',
    randomHash(),
    '11',
    timestamp,
    randomHash(),
    '0',
    `${Math.floor(Math.random() * 90) + 10}`,
  ];
  const fingerprint = fields.join('^');
  const payload = {
    v: '231',
    ts: timestamp,
    fp: fingerprint,
    d: {
      deviceId: fields[0],
      sdkVer: fields[1],
      lang: fields[5],
      tz: fields[6],
      platform: fields[10],
      renderer: fields[12],
      mode: fields[23],
      vendor: fields[28],
    },
    rnd: Math.floor(Math.random() * 9000) + 1000,
    seq: 1,
  };
  payload.cs = crypto
    .createHash('md5')
    .update(`${fingerprint}${timestamp}${payload.rnd}`)
    .digest('hex')
    .slice(0, 8);
  const json = JSON.stringify(payload);
  const seed = crypto.createHash('sha256').update(fingerprint).digest();
  const cipher = crypto.createCipheriv('aes-128-cbc', seed.subarray(0, 16), seed.subarray(16, 32));
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  return `231!${encrypted.toString('base64')}`;
}

async function chatHeaders(account, accessToken, accept = 'application/json') {
  const headers = {
    accept,
    'accept-language': 'en-US,en;q=0.9',
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
    'user-agent': account.userAgent || DEFAULT_USER_AGENT,
    origin: BASE,
    referer: `${BASE}/`,
    'x-request-origin': BASE,
    'x-request-id': crypto.randomUUID(),
    'bx-v': '2.5.37',
    'bx-ua': bxUa(account),
    version: '0.3.12',
    source: 'web',
    timezone: new Date().toString(),
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
  };
  const mid = await getMidToken();
  if (mid) headers['bx-umidtoken'] = mid;
  const credential = normalizeCredential(account.sessionKey);
  const jarCookie = cookieHeader(account);
  const cookie = [credential ? `refresh_token=${credential}` : '', jarCookie].filter(Boolean).join('; ');
  if (cookie) headers.cookie = cookie;
  return headers;
}

async function refreshAccessToken(account, signal) {
  const credential = normalizeCredential(account.sessionKey);
  if (!credential) throw new RouterError('Qwen refresh token is missing.', { status: 401, code: 'auth' });

  if (credential.split('.').length === 3) {
    const expiresAt = jwtExpiry(credential);
    if (!expiresAt || expiresAt > Date.now() + 30_000) {
      return { token: credential, expiresAt };
    }
  }

  const cookie = [`refresh_token=${credential}`, cookieHeader(account)].filter(Boolean).join('; ');
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    'user-agent': account.userAgent || DEFAULT_USER_AGENT,
    origin: BASE,
    referer: `${BASE}/`,
    'x-request-origin': BASE,
    'x-request-id': crypto.randomUUID(),
    version: '0.3.12',
    source: 'web',
    timezone: new Date().toString(),
    cookie,
  };
  const mid = await getMidToken();
  if (mid) headers['bx-umidtoken'] = mid;

  const response = await fetch(`${AUTH_BASE}/api/v2/auths/refresh`, {
    method: 'GET',
    headers,
    signal,
    redirect: 'follow',
  }).catch((error) => {
    throw new RouterError(`Network error talking to Qwen auth: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  });
  mergeCookies(account, response);
  const text = await response.text();
  if (!response.ok) throw httpError('Qwen', response.status, text);

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new RouterError('Qwen auth returned a non-JSON response.', { status: 502, code: 'upstream' });
  }
  const data = payload?.data || payload;
  const token = data?.access_token;
  if (!token) {
    if (String(data?.code || '').toLowerCase() === 'unauthorized') {
      throw new RouterError('Qwen refresh token expired. Sign in again.', { status: 401, code: 'auth' });
    }
    throw apiError('Qwen', data?.code, data?.details || data?.message || 'no access token');
  }
  if (data?.refresh_token) account.sessionKey = normalizeCredential(data.refresh_token);
  const expiresAt = Number(data?.expires_at) ? Number(data.expires_at) * 1000 : jwtExpiry(token);
  return { token, expiresAt };
}

async function accessToken(account, signal) {
  const cached = tokenCache.get(account.id);
  if (cached && (!cached.expiresAt || cached.expiresAt > Date.now() + 60_000)) {
    return cached.token;
  }
  const refreshed = await refreshAccessToken(account, signal);
  tokenCache.set(account.id, refreshed);
  return refreshed.token;
}

async function request(account, access, pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method: options.method || 'GET',
    headers: { ...(await chatHeaders(account, access, options.accept)), ...(options.headers || {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    redirect: 'follow',
  }).catch((error) => {
    throw new RouterError(`Network error talking to Qwen: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  });
  mergeCookies(account, response);
  return response;
}

export async function verify(account, options = {}) {
  const access = await accessToken(account, options.signal);
  const response = await request(account, access, '/api/v1/auths/', { signal: options.signal });
  const payload = await readJson('Qwen', response);
  if (payload?.success === false) throw apiError('Qwen', payload?.code, payload?.error || payload?.message);
  const user = payload?.user || payload?.data || payload || {};
  const id = user.id || user.user_id || user.uid;
  if (!id) throw new RouterError('Qwen did not return a user profile.', { status: 401, code: 'auth' });
  account.qwenUserId = String(id);
  account.orgId = `qwen_${id}`;
  account.orgName = user.email || user.name || user.username || 'Qwen account';
  return {
    id: String(id),
    email: String(user.email || ''),
    name: String(user.name || user.username || user.email || 'Qwen account'),
  };
}

export async function modelConfig(account, options = {}) {
  let models = [];
  try {
    const response = await fetch(`${BASE}/api/models`, {
      headers: {
        accept: 'application/json',
        'user-agent': account.userAgent || DEFAULT_USER_AGENT,
        origin: BASE,
        referer: `${BASE}/`,
      },
      signal: options.signal,
    });
    const payload = await readJson('Qwen', response);
    models = (payload?.data || [])
      .map((model) => ({
        id: String(model?.id || '').trim(),
        name: String(model?.name || model?.id || '').trim(),
      }))
      .filter((model) => model.id);
  } catch {
    models = fallbackModels(FALLBACK_MODELS);
  }
  if (!models.length) models = fallbackModels(FALLBACK_MODELS);
  return webModelConfig(models, {
    provider: 'qwen',
    defaultModel: account.model || models[0].id,
  });
}

export function resolveRequest(requested, effort, account) {
  const raw = String(requested || '').trim().toLowerCase();
  const known = new Set(
    (account?.modelConfig?.models || []).map((model) => String(model.id).toLowerCase()),
  );
  if (!known.size) for (const model of FALLBACK_MODELS) known.add(model);

  let id = null;
  if (!raw || raw === 'auto' || raw === 'default') {
    const preferred = String(account?.model || '').toLowerCase();
    id = known.has(preferred) ? preferred : account?.modelConfig?.state?.model || FALLBACK_MODELS[0];
  } else if (raw.startsWith('qwen/')) {
    id = raw.slice(5);
  } else if (known.has(raw)) {
    id = raw;
  } else if (/^(claude|deepseek|glm|zai|gpt|chatgpt)/.test(raw)) {
    return null;
  } else {
    return null;
  }
  return {
    id,
    thinkingEnabled: ['high', 'xhigh', 'extra', 'max'].includes(
      String(effort || '').trim().toLowerCase(),
    ),
  };
}

async function createChat(account, access, model, signal) {
  const response = await request(account, access, '/api/v2/chats/new', {
    method: 'POST',
    signal,
    body: {
      chatId: '',
      models: [model],
      project_id: '',
      chat_type: 't2t',
      chat_mode: 'normal',
      timestamp: Date.now(),
    },
  });
  const payload = await readJson('Qwen', response);
  const id = payload?.data?.id;
  if (!id) throw apiError('Qwen', payload?.code, payload?.error || payload?.message || 'chat create failed');
  return String(id);
}

export async function* stream(account, options) {
  const { prompt, model, thinkingEnabled = false, signal } = options;
  const access = await accessToken(account, signal);
  const chatId = await createChat(account, access, model, signal);
  const messageId = crypto.randomUUID();
  const now = Date.now();
  const payload = {
    stream: true,
    version: '2.1',
    incremental_output: true,
    chatId,
    parentId: null,
    chat_id: chatId,
    chat_mode: 'normal',
    model,
    parent_id: null,
    messages: [
      {
        id: null,
        fid: messageId,
        parentId: null,
        childrenIds: [messageId],
        role: 'user',
        content: prompt,
        user_action: 'chat',
        files: [],
        timestamp: now,
        models: [model],
        model: '',
        chat_type: 't2t',
        feature_config: {
          thinking_enabled: Boolean(thinkingEnabled),
          output_schema: 'phase',
          thinking_budget: 81920,
        },
        extra: { meta: { subChatType: 't2t' } },
        sub_chat_type: 't2t',
        parent_id: null,
      },
    ],
    timestamp: now,
  };

  const response = await request(
    account,
    access,
    `/api/v2/chat/completions?chat_id=${encodeURIComponent(chatId)}`,
    {
      method: 'POST',
      signal,
      accept: 'text/event-stream',
      body: payload,
      headers: { accept: 'text/event-stream' },
    },
  );

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || contentType.includes('text/html')) {
    throw httpError('Qwen', response.status, await response.text());
  }

  let emitted = false;
  if (contentType.includes('application/json')) {
    const data = await readJson('Qwen', response);
    const delta = data?.choices?.[0]?.delta || data?.choices?.[0]?.message || data;
    const text = typeof delta?.content === 'string' ? delta.content : '';
    if (text) {
      emitted = true;
      yield text;
    }
  } else {
    for await (const event of parseSse(response.body)) {
      const chunk = event.data;
      if (!chunk || typeof chunk !== 'object') continue;
      if (chunk.error) throw apiError('Qwen', chunk.error.code, chunk.error.details || chunk.error.message);
      const inner = chunk.data && typeof chunk.data === 'object' ? chunk.data : chunk;
      if (inner.error) throw apiError('Qwen', inner.error.code, inner.error.details || inner.error.message);
      if (inner.done === true) break;
      const choice = (inner.choices || [])[0] || {};
      const delta = choice.delta || choice.message || inner;
      const phase = String(delta.phase || '');
      const status = String(delta.status || '');
      const content = delta.content;
      if (status === 'error') {
        throw apiError('Qwen', phase, delta.extra?.error || content || 'Qwen stream error');
      }
      if (phase === 'KeepAlive' || phase === 'thinking_summary') continue;
      if (phase === 'think' || phase === 'DeepThinking' || phase === 'image_gen_think') continue;
      if (typeof content === 'string' && content) {
        emitted = true;
        yield content;
      }
      if (choice.finish_reason) break;
    }
  }

  if (!emitted) throw new RouterError('Qwen returned an empty response.', { status: 502, code: 'empty' });
}

export const reader = {
  async read(cdp, utils) {
    const cookie = await utils.cookie(cdp, 'refresh_token');
    return normalizeCredential(cookie);
  },
};
