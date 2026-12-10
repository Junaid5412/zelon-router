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
import { getCaptchaParam, invalidateCaptcha } from './zai-captcha.js';

const BASE = 'https://chat.z.ai';
const FE_VERSION = 'prod-fe-1.1.98';
const QUERY_VERSION = '0.0.1';
const FALLBACK_MODELS = ['glm-5.4', 'glm-5.3', 'glm-5.2', 'x-preview-l'];

export function normalizeCredential(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^authorization\s*:/i.test(value)) value = value.replace(/^authorization\s*:/i, '').trim();
  if (/^bearer\s+/i.test(value)) value = value.replace(/^bearer\s+/i, '').trim();
  if (/^token\s*=/i.test(value)) value = value.replace(/^token\s*=/i, '').trim();
  if (value.startsWith('{') || value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === 'string') value = parsed;
      else if (parsed && typeof parsed === 'object') value = parsed.token || parsed.access_token || '';
    } catch {
      // Keep the raw value.
    }
  }
  return String(value || '')
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\r\n\t]/g, '')
    .trim();
}

function baseHeaders(account, accept = 'application/json') {
  const headers = {
    authorization: `Bearer ${normalizeCredential(account.sessionKey)}`,
    'content-type': 'application/json',
    accept,
    'accept-language': 'en-US',
    'user-agent': account.userAgent || DEFAULT_USER_AGENT,
    origin: BASE,
    referer: `${BASE}/`,
    'x-fe-version': FE_VERSION,
    'x-region': 'overseas',
    'x-device-id': account.deviceId || `uid_${crypto.randomBytes(8).toString('hex')}`,
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
  };
  const cookie = cookieHeader(account);
  if (cookie) headers.cookie = cookie;
  return headers;
}

async function request(account, pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method: options.method || 'GET',
    headers: { ...baseHeaders(account, options.accept), ...(options.headers || {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    redirect: 'follow',
  }).catch((error) => {
    throw new RouterError(`Network error talking to Z.ai: ${error.message}`, {
      status: 502,
      code: 'network',
    });
  });
  mergeCookies(account, response);
  return response;
}

async function loadAuth(account, signal) {
  let response = await request(account, '/api/v1/auths/', { signal });
  if (response.status === 401 || response.status === 403) {
    response = await request(account, '/api/v1/auths/', {
      signal,
      headers: { authorization: '' },
    });
  }
  let payload = await readJson('Z.ai', response);
  if (
    String(payload?.role || '').toLowerCase() === 'guest' &&
    account.cookies &&
    Object.keys(account.cookies).length > 0
  ) {
    const cookieResponse = await request(account, '/api/v1/auths/', {
      signal,
      headers: { authorization: '' },
    });
    const cookiePayload = await readJson('Z.ai', cookieResponse);
    if (String(cookiePayload?.role || '').toLowerCase() !== 'guest') {
      payload = cookiePayload;
    }
  }
  if (payload?.token) account.sessionKey = normalizeCredential(payload.token);
  return payload;
}

export async function verify(account, options = {}) {
  const payload = await loadAuth(account, options.signal);
  const role = String(payload?.role || '').toLowerCase();
  if (role === 'guest') {
    throw new RouterError(
      'Z.ai returned a guest session. Sign in to chat.z.ai with a free account first.',
      { status: 401, code: 'auth' },
    );
  }
  account.zaiUserId = payload?.id ? String(payload.id) : null;
  account.orgId = `zai_${payload?.id || payload?.email || 'account'}`;
  account.orgName = payload?.email || payload?.name || 'Z.ai account';
  return {
    id: String(payload?.id || payload?.email || 'zai'),
    email: String(payload?.email || ''),
    name: String(payload?.name || payload?.email || 'Z.ai account'),
  };
}

export async function modelConfig(account, options = {}) {
  let models = [];
  try {
    const response = await request(account, '/api/models', { signal: options.signal });
    const payload = await readJson('Z.ai', response);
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
    provider: 'zai',
    defaultModel: account.model || models[0].id,
  });
}

export function resolveRequest(requested, effort, account, options = {}) {
  const raw = String(requested || '').trim().toLowerCase();
  const known = new Set(
    (account?.modelConfig?.models || []).map((model) => String(model.id).toLowerCase()),
  );
  if (!known.size) for (const model of FALLBACK_MODELS) known.add(model);

  let id = null;
  if (!raw || raw === 'auto' || raw === 'default') {
    const preferred = String(account?.model || '').toLowerCase();
    id = known.has(preferred)
      ? preferred
      : account?.modelConfig?.state?.model || FALLBACK_MODELS[0];
  } else if (raw.startsWith('zai/')) {
    id = raw.slice(4);
  } else if (known.has(raw)) {
    id = raw;
  } else if (/^(claude|deepseek|qwen|gpt|chatgpt)/.test(raw)) {
    return null;
  } else {
    return null;
  }

  const thinking = ['high', 'xhigh', 'extra', 'max'].includes(
    String(effort || '').trim().toLowerCase(),
  );
  return { id, thinkingEnabled: thinking };
}

function urlParams(account, chatId) {
  const timestamp = String(Date.now());
  const requestId = crypto.randomUUID();
  const now = new Date();
  const params = {
    timestamp,
    requestId,
    user_id: String(account.zaiUserId || ''),
    version: QUERY_VERSION,
    platform: 'web',
    token: normalizeCredential(account.sessionKey),
    user_agent: account.userAgent || DEFAULT_USER_AGENT,
    language: 'en-US',
    languages: 'en-US,en',
    timezone: 'UTC',
    cookie_enabled: 'true',
    screen_width: '1920',
    screen_height: '1080',
    screen_resolution: '1920x1080',
    viewport_height: '947',
    viewport_width: '1920',
    viewport_size: '1920x1080',
    color_depth: '30',
    pixel_ratio: '1',
    current_url: chatId ? `${BASE}/c/${chatId}` : `${BASE}/`,
    pathname: chatId ? `/c/${chatId}` : '/',
    host: 'chat.z.ai',
    hostname: 'chat.z.ai',
    protocol: 'https:',
    search: '',
    hash: '',
    referrer: '',
    title: 'Z.ai',
    timezone_offset: String(-now.getTimezoneOffset()),
    local_time: now.toISOString(),
    utc_time: now.toUTCString(),
    is_mobile: 'false',
    is_touch: 'false',
    max_touch_points: '0',
    browser_name: 'Chrome',
    os_name: 'Windows',
    signature_timestamp: timestamp,
  };
  const signature = crypto
    .createHmac('sha256', '')
    .update(
      ['requestId', 'timestamp', 'user_id']
        .sort()
        .map((key) => `${key}=${params[key]}`)
        .join(','),
    )
    .digest('hex');
  return { params, signature, requestId, timestamp };
}

async function createChat(account, model, prompt, signal) {
  const messageId = crypto.randomUUID();
  const body = {
    chat: {
      id: '',
      title: 'New Chat',
      models: [model],
      params: {},
      history: {
        messages: {
          [messageId]: {
            id: messageId,
            parentId: null,
            childrenIds: [],
            role: 'user',
            content: prompt,
            timestamp: Math.floor(Date.now() / 1000),
            models: [model],
          },
        },
        currentId: messageId,
      },
      tags: [],
      flags: [],
      features: [],
      mcp_servers: [],
      enable_thinking: false,
      reasoning_effort: '',
      auto_web_search: false,
      message_version: 1,
      extra: {},
      timestamp: Date.now(),
      type: 'default',
    },
  };
  const response = await request(account, '/api/v1/chats/new', {
    method: 'POST',
    body,
    signal,
  });
  const payload = await readJson('Z.ai', response);
  const chatId = payload?.id || payload?.chat?.id;
  if (!chatId) throw new RouterError('Z.ai did not return a chat id.', { status: 502, code: 'upstream' });
  return { chatId: String(chatId), messageId };
}

async function deleteChat(account, chatId) {
  try {
    await request(account, `/api/v1/chats/${encodeURIComponent(chatId)}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // Best-effort cleanup.
  }
}

export async function* stream(account, options) {
  const { prompt, model, thinkingEnabled = false, signal, usage } = options;
  const { chatId, messageId } = await createChat(account, model, prompt, signal);

  try {
    let emitted = false;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      let captcha = '';
      try {
        captcha = await getCaptchaParam();
      } catch (error) {
        throw new RouterError(`Z.ai captcha failed: ${error.message}`, {
          status: 502,
          code: 'captcha',
        });
      }

      const { params, signature } = urlParams(account, chatId);
      const body = {
        stream: true,
        model,
        messages: [{ role: 'user', content: prompt }],
        signature_prompt: prompt.slice(0, 500),
        params: {},
        extra: {},
        features: {
          image_generation: false,
          web_search: false,
          auto_web_search: false,
          preview_mode: true,
          flags: [],
          vlm_tools_enable: false,
          vlm_web_search_enable: false,
          vlm_website_mode: false,
          enable_thinking: Boolean(thinkingEnabled),
          reasoning_effort: thinkingEnabled ? 'max' : '',
        },
        variables: {},
        chat_id: chatId,
        id: crypto.randomUUID(),
        current_user_message_id: messageId,
        current_user_message_parent_id: null,
        background_tasks: { title_generation: false, tags_generation: false },
        captcha_verify_param: captcha,
      };

      try {
        const response = await request(
          account,
          `/api/v2/chat/completions?${new URLSearchParams(params).toString()}`,
          {
            method: 'POST',
            body,
            signal,
            accept: '*/*',
            headers: {
              'x-signature': signature,
              accept: 'text/event-stream',
              'content-type': 'application/json',
            },
          },
        );

        if (!response.ok) throw httpError('Z.ai', response.status, await response.text());
        if (!response.body) {
          throw new RouterError('Z.ai returned an empty stream.', { status: 502, code: 'empty' });
        }

        for await (const event of parseSse(response.body)) {
          const payload = event.data;
          if (!payload || typeof payload !== 'object') continue;
          if (payload.type !== 'chat:completion') continue;
          const data = payload.data || {};
          const phase = String(data.phase || '');

          if (data.error) {
            const detail = data.error.detail || data.error.code || 'completion failed';
            if (/captcha|verify|validation/i.test(String(detail))) {
              throw new RouterError(`Z.ai requires browser verification / captcha: ${detail}`, {
                status: 502,
                code: 'captcha',
              });
            }
            throw apiError('Z.ai', data.error.code, detail);
          }
          if (data.usage && usage) usage.cachedTokens = 0;
          if (phase === 'thinking') continue;
          if (phase === 'answer') {
            const text = data.edit_content
              ? String(data.edit_content).split('\n</details>\n').pop()
              : data.delta_content;
            if (typeof text === 'string' && text) {
              emitted = true;
              yield text;
            }
          } else if (phase === 'done') {
            break;
          } else if (typeof data.delta_content === 'string' && data.delta_content) {
            emitted = true;
            yield data.delta_content;
          }
        }

        if (!emitted) {
          throw new RouterError('Z.ai returned an empty response.', { status: 502, code: 'empty' });
        }
        return;
      } catch (error) {
        if (!emitted && error.code === 'captcha' && attempt < 2) {
          invalidateCaptcha();
          continue;
        }
        throw error;
      }
    }
  } finally {
    deleteChat(account, chatId);
  }
}

export const reader = {
  async read(cdp, utils) {
    const result = await utils.evaluate(
      cdp,
      "fetch('/api/v1/auths/', { credentials: 'include' }).then(r => r.json()).then(d => ({ token: d.token || null, role: d.role || '', email: d.email || '', name: d.name || '' })).catch(() => null)",
    );
    if (!result || String(result.role || '').toLowerCase() === 'guest' || (!result.email && !result.name)) return '';
    return normalizeCredential(result.token);
  },
};
