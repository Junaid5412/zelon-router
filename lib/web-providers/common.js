import { RouterError, truncate } from '../util.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export function cookieHeader(account) {
  const jar = account?.cookies && typeof account.cookies === 'object' ? account.cookies : {};
  return Object.entries(jar)
    .filter(([name, value]) => name && typeof value === 'string' && value)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

export function mergeCookies(account, response) {
  let values = [];
  try {
    if (typeof response.headers.getSetCookie === 'function') {
      values = response.headers.getSetCookie();
    } else {
      const combined = response.headers.get('set-cookie');
      if (combined) values = combined.split(/,(?=\s*[^;,=\s]+=)/);
    }
  } catch {
    return;
  }
  if (!values.length) return;
  if (!account.cookies || typeof account.cookies !== 'object') account.cookies = {};
  for (const line of values) {
    const pair = String(line).split(';')[0];
    const index = pair.indexOf('=');
    if (index <= 0) continue;
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (!name || value.length > 4096) continue;
    account.cookies[name] = value;
  }
}

export function providerError(provider, message, options = {}) {
  return new RouterError(`${provider} ${message}`.trim(), options);
}

function stringifyMessage(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function httpError(provider, status, text) {
  const body = truncate(text || '', 800);
  const lower = body.toLowerCase();
  let code = 'upstream';
  if (status === 401) code = 'auth';
  else if (status === 403) {
    code = /captcha|verify|validation|challenge|waf/.test(lower) ? 'captcha' : 'auth';
  } else if (status === 418 || status === 429) code = 'rate_limit';
  else if (/captcha|verify|validation|waf|punish/.test(lower)) code = 'cloudflare';

  let message = body;
  try {
    const parsed = JSON.parse(text);
    message =
      stringifyMessage(parsed?.error?.message) ||
      stringifyMessage(parsed?.error?.detail) ||
      stringifyMessage(parsed?.detail) ||
      stringifyMessage(parsed?.message) ||
      stringifyMessage(parsed?.msg) ||
      stringifyMessage(parsed?.error) ||
      body;
  } catch {
    // Keep the raw text.
  }

  return new RouterError(
    `${provider} returned HTTP ${status}${message ? ` — ${truncate(String(message), 300)}` : ''}`,
    {
      status: 502,
      code,
      detail: body,
      cooldownMinutes: code === 'rate_limit' ? null : undefined,
    },
  );
}

export function apiError(provider, code, message) {
  const text = stringifyMessage(message) || stringifyMessage(code) || 'request failed';
  const lower = text.toLowerCase();
  let kind = 'upstream';
  if (['401', '403', 'unauthorized', 'invalid token', 'auth'].some((item) => lower.includes(item))) {
    kind = 'auth';
  } else if (['429', 'rate', 'limited', 'quota', 'busy', 'parallel'].some((item) => lower.includes(item))) {
    kind = 'rate_limit';
  } else if (['captcha', 'verify', 'validation', 'waf', 'punish', 'rgv587'].some((item) => lower.includes(item))) {
    kind = 'captcha';
  }
  return new RouterError(`${provider} API error${code ? ` ${stringifyMessage(code)}` : ''} — ${truncate(text, 300)}`, {
    status: 502,
    code: kind,
    cooldownMinutes: kind === 'rate_limit' ? null : undefined,
  });
}

export async function readJson(provider, response) {
  const text = await response.text();
  if (!response.ok) throw httpError(provider, response.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new RouterError(`${provider} returned a non-JSON response.`, {
      status: 502,
      code: 'upstream',
      detail: truncate(text, 500),
    });
  }
}

export async function* parseSse(body) {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let index;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const event = parseBlock(block);
      if (event) yield event;
    }
  }

  buffer += decoder.decode();
  const tail = parseBlock(buffer);
  if (tail) yield tail;
}

function parseBlock(block) {
  if (!block || !block.trim()) return null;
  let event = '';
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;
  const text = dataLines.join('\n');
  if (text === '[DONE]') return { event: 'done', data: null };
  try {
    return { event, data: JSON.parse(text) };
  } catch {
    return { event, data: text };
  }
}

export function webModelConfig(models, options = {}) {
  const entries = (models || []).map((model) => {
    const id = typeof model === 'string' ? model : model.id;
    const name = typeof model === 'string' ? model : model.name || model.id;
    return {
      id,
      name,
      short_name: typeof model === 'string' ? model : model.short_name || model.name || model.id,
      description: typeof model === 'string' ? '' : model.description || '',
      section: 'main',
      disabled_reason: typeof model === 'string' ? null : model.disabled_reason || null,
      thinking: null,
      fast_mode: null,
    };
  });
  return {
    surface: 'chat',
    provider: options.provider || null,
    fetchedAt: Date.now(),
    models: entries,
    state: {
      model: options.defaultModel || entries[0]?.id || 'auto',
      thinking: null,
      thinking_by_model: [],
    },
  };
}

export function fallbackModels(ids, names = {}) {
  return ids.map((id) => ({ id, name: names[id] || id }));
}
