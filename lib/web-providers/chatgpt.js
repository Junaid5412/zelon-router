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

const BASE = 'https://chatgpt.com';
const SESSION_COOKIE = '__Secure-next-auth.session-token';
const FALLBACK_MODELS = [
  'auto',
  'gpt-5-2',
  'gpt-5-1',
  'gpt-5',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.5',
  'gpt-4o',
  'gpt-4o-mini',
];
const sessionCache = new Map();

const NAV_KEYS = [
  'webdriver-false',
  'vendor-Google Inc.',
  'cookieEnabled-true',
  'product-Gecko',
  'language-en-US',
  'hardwareConcurrency-32',
  'pdfViewerEnabled-true',
  'platform-Win32',
];
const WINDOW_KEYS = [
  'window',
  'self',
  'document',
  'location',
  'customElements',
  'history',
  'navigation',
  'localStorage',
  'sessionStorage',
  'crypto',
  'performance',
  'fetch',
  'setTimeout',
];

export function normalizeCredential(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^cookie\s*:/i.test(value)) value = value.replace(/^cookie\s*:/i, '').trim();
  if (value.includes(`${SESSION_COOKIE}=`)) {
    const match = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(value);
    if (match) value = match[1];
  }
  if (/^authorization\s*:/i.test(value)) value = value.replace(/^authorization\s*:/i, '').trim();
  if (/^bearer\s+/i.test(value)) value = value.replace(/^bearer\s+/i, '').trim();
  if (value.startsWith('{') || value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') value = parsed;
      else if (parsed && typeof parsed === 'object') {
        value = parsed.session_token || parsed.sessionToken || parsed.token || '';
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

function cookieFor(account) {
  const token = normalizeCredential(account.sessionKey);
  const jar = { ...(account.cookies || {}) };
  if (token) {
    const chunked = Object.keys(jar).some((name) => name.startsWith(`${SESSION_COOKIE}.`));
    if (!chunked) jar[SESSION_COOKIE] = token;
  }
  return Object.entries(jar)
    .filter(([name, value]) => name && typeof value === 'string' && value)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

function headers(account, accessToken, accept = 'application/json') {
  const result = {
    accept,
    'accept-language': 'en-US,en;q=0.9',
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
    'user-agent': account.userAgent || DEFAULT_USER_AGENT,
    origin: BASE,
    referer: `${BASE}/`,
    'oai-language': 'en-US',
    'oai-device-id': account.deviceId || crypto.randomUUID(),
    'sec-ch-ua': '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    'sec-gpc': '1',
  };
  const cookie = cookieFor(account);
  if (cookie) result.cookie = cookie;
  return result;
}

async function getSession(account, signal) {
  const cached = sessionCache.get(account.id);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached;

  const response = await fetch(`${BASE}/api/auth/session`, {
    headers: {
      accept: 'application/json',
      'user-agent': account.userAgent || DEFAULT_USER_AGENT,
      referer: `${BASE}/`,
      cookie: cookieFor(account),
    },
    signal,
    redirect: 'follow',
  }).catch((error) => {
    throw new RouterError(`Network error talking to ChatGPT: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  });
  mergeCookies(account, response);
  const payload = await readJson('ChatGPT', response);
  const accessToken = payload?.accessToken;
  if (!accessToken) {
    throw new RouterError('ChatGPT session cookie is invalid or expired. Sign in again.', {
      status: 401,
      code: 'auth',
    });
  }
  const expiresAt = Number(payload?.expires) ? new Date(payload.expires).getTime() : Date.now() + 5 * 60_000;
  const result = { accessToken, user: payload?.user || {}, expiresAt };
  sessionCache.set(account.id, result);
  return result;
}

export async function verify(account, options = {}) {
  const session = await getSession(account, options.signal);
  const user = session.user || {};
  const id = user.id || user.email || 'chatgpt';
  account.chatgptUserId = user.id ? String(user.id) : null;
  account.orgId = `chatgpt_${id}`;
  account.orgName = user.email || user.name || 'ChatGPT account';
  return {
    id: String(id),
    email: String(user.email || ''),
    name: String(user.name || user.email || 'ChatGPT account'),
  };
}

export async function modelConfig(account, options = {}) {
  let models = [];
  try {
    const session = await getSession(account, options.signal);
    const response = await fetch(`${BASE}/backend-api/models`, {
      headers: headers(account, session.accessToken),
      signal: options.signal,
    });
    const payload = await readJson('ChatGPT', response);
    models = (payload?.models || payload?.data || [])
      .map((model) => {
        const id = String(model?.slug || model?.id || '');
        if (
          !id ||
          /^(chatgpt_alpha_|chatgpt_.*reserved_gate|research$|deep-research|.*_reserved_gate_)/i.test(id)
        ) {
          return null;
        }
        const tags = Array.isArray(model?.tags) ? model.tags.map((tag) => String(tag).toLowerCase()) : [];
        const workOnly = /-wm$/i.test(id) || tags.includes('work');
        const disabled =
          model?.disabled_reason ||
          (model?.is_available === false ? 'unavailable on this account' : null) ||
          (workOnly ? 'Work subscription required' : null);
        return { id, name: model?.title || model?.name || id, disabled_reason: disabled };
      })
      .filter((model) => model && model.id);
  } catch {
    models = [];
  }
  if (!models.length) models = fallbackModels(FALLBACK_MODELS);
  return webModelConfig(models, {
    provider: 'chatgpt',
    defaultModel: account.model || models[0].id,
  });
}

export function resolveRequest(requested, effort, account) {
  const raw = String(requested || '').trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'default') {
    return { id: account?.model || 'auto', effort: effort || 'auto' };
  }
  const id = raw.startsWith('chatgpt/') ? raw.slice(8) : raw;
  if (/^(claude|deepseek|glm|zai|qwen)/.test(id)) return null;
  if (id === 'gpt' || id.startsWith('gpt-') || /^o\d/.test(id) || id === 'auto') {
    return { id, effort: effort || 'auto' };
  }
  return null;
}

function parseTime() {
  const date = new Date(
    Date.now() - 5 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000,
  );
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (value) => String(value).padStart(2, '0');
  return `${days[date.getUTCDay()]} ${months[date.getUTCMonth()]} ${pad(date.getUTCDate())} ${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} GMT+0200 (Central European Summer Time)`;
}

function proofToken(seed, difficulty, userAgent) {
  const screen = [3008, 4010, 6000][Math.floor(Math.random() * 3)];
  const token = [
    screen,
    new Date().toUTCString(),
    null,
    0,
    userAgent || DEFAULT_USER_AGENT,
    'https://tcr9i.chat.openai.com/v2/35536E1E-65B4-4D96-9D97-6ADB7EFF8147/api.js',
    'dpl=1440a687921de39ff5ee56b92807faaadce73f13',
    'en',
    'en-US',
    null,
    'plugins−[object PluginArray]',
    '_reactListeningcfilawjnerp',
    'ontransitionend',
  ];
  const length = String(difficulty || '').length;
  for (let index = 0; index < 200_000; index += 1) {
    token[3] = index;
    const base = Buffer.from(JSON.stringify(token)).toString('base64');
    const digest = crypto.createHash('sha3-512').update(seed + base).digest('hex');
    if (digest.slice(0, length) <= difficulty) return `gAAAAAB${base}`;
  }
  return null;
}

async function chatRequirements(account, accessToken, signal) {
  const response = await fetch(`${BASE}/backend-api/sentinel/chat-requirements`, {
    method: 'POST',
    headers: headers(account, accessToken),
    body: JSON.stringify({ p: null }),
    signal,
    redirect: 'follow',
  }).catch((error) => {
    throw new RouterError(`Network error talking to ChatGPT sentinel: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  });
  if (response.status === 401 || response.status === 403) {
    throw httpError('ChatGPT sentinel', response.status, await response.text());
  }
  const payload = await readJson('ChatGPT', response);
  const proofRequired = payload?.proofofwork?.required === true;
  const proof = proofRequired
    ? proofToken(
        payload.proofofwork.seed,
        payload.proofofwork.difficulty,
        account.userAgent || DEFAULT_USER_AGENT,
      )
    : null;
  if (proofRequired && !proof) {
    throw new RouterError('Could not solve the ChatGPT proof-of-work challenge.', {
      status: 502,
      code: 'upstream',
    });
  }
  return {
    token: payload?.token || null,
    proof,
    turnstile: Boolean(payload?.turnstile?.required),
  };
}

async function* conversation(account, prompt, model, signal) {
  const session = await getSession(account, signal);
  const sentinel = await chatRequirements(account, session.accessToken, signal);
  const requestHeaders = {
    ...headers(account, session.accessToken, 'text/event-stream'),
    accept: 'text/event-stream',
    'openai-sentinel-chat-requirements-token': sentinel.token || '',
  };
  if (sentinel.proof) requestHeaders['openai-sentinel-proof-token'] = sentinel.proof;
  if (sentinel.turnstile) requestHeaders['openai-sentinel-turnstile-token'] = '';

  const messageId = crypto.randomUUID();
  const body = {
    action: 'next',
    parent_message_id: crypto.randomUUID(),
    model: model === 'auto' ? 'auto' : model,
    timezone_offset_min: -new Date().getTimezoneOffset(),
    timezone: 'UTC',
    conversation_mode: { kind: 'primary_assistant' },
    enable_message_followups: true,
    system_hints: [],
    supports_buffering: true,
    supported_encodings: ['v1'],
    history_and_training_disabled: false,
    paragen_cot_summary_display_override: 'allow',
    force_paragen: false,
    force_rate_limit: false,
    messages: [
      {
        id: messageId,
        author: { role: 'user' },
        content: { content_type: 'text', parts: [prompt] },
        metadata: { serialization_metadata: { custom_symbol_offsets: [] } },
        create_time: Date.now() / 1000,
      },
    ],
    client_contextual_info: {
      is_dark_mode: false,
      time_since_loaded: 120,
      page_height: 900,
      page_width: 1500,
      pixel_ratio: 1,
      screen_height: 1080,
      screen_width: 1920,
    },
  };

  const response = await fetch(`${BASE}/backend-api/conversation`, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(body),
    signal,
    redirect: 'follow',
  }).catch((error) => {
    throw new RouterError(`Network error talking to ChatGPT: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  });
  if (!response.ok) throw httpError('ChatGPT conversation', response.status, await response.text());
  if (!response.body) throw new RouterError('ChatGPT returned an empty stream.', { status: 502, code: 'empty' });

  let emitted = false;
  let last = '';
  const seen = [];
  for await (const event of parseSse(response.body)) {
    const data = event.data;
    if (!data || typeof data !== 'object') continue;
    if (seen.length < 4) seen.push(data);
    if (data.error) {
      throw apiError('ChatGPT', data.error.code, data.error.message || data.error.type || data.error);
    }
    const done =
      data.type === 'message_stream_complete' ||
      (data.p === '/message/status' && data.v === 'finished_successfully');

    const parts = [];
    if (data.p === '/message/content/parts/0' && typeof data.v === 'string') parts.push(data.v);
    if (Array.isArray(data.v)) {
      for (const item of data.v) {
        if (item?.p === '/message/content/parts/0' && typeof item.v === 'string') {
          parts.push(item.v);
        }
      }
    }
    const messages = [];
    if (data.message && typeof data.message === 'object') messages.push(data.message);
    if (data.v?.message && typeof data.v.message === 'object') messages.push(data.v.message);
    for (const message of messages) {
      if (message.author?.role !== 'assistant') continue;
      const content = message.content || message;
      const values = Array.isArray(content.parts) ? content.parts : [content.text];
      for (const value of values) {
        if (typeof value === 'string') parts.push(value);
      }
    }

    for (const part of parts) {
      const next = part;
      let delta = next;
      if (last && next.startsWith(last)) delta = next.slice(last.length);
      last = next;
      if (delta) {
        emitted = true;
        yield delta;
      }
    }
    if (done && emitted) break;
  }

  if (!emitted) {
    const sample = seen.map((item) => JSON.stringify(item).slice(0, 240)).join(' | ');
    throw new RouterError(
      `ChatGPT returned an empty response${sample ? ` — ${sample}` : ''}`,
      { status: 502, code: 'empty' },
    );
  }
}

export async function* stream(account, options) {
  yield* conversation(account, options.prompt, options.model, options.signal);
}

export const reader = {
  async read(cdp, utils) {
    const direct = await utils.cookie(cdp, SESSION_COOKIE);
    if (direct) return normalizeCredential(direct);
    const parts = [];
    for (let index = 0; index < 6; index += 1) {
      const part = await utils.cookie(cdp, `${SESSION_COOKIE}.${index}`);
      if (!part) break;
      parts.push(part);
    }
    return normalizeCredential(parts.join(''));
  },
};
