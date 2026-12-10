// Per-caller memory and history isolation.
//
// Every request belongs to a scope:  key:<api-key id>  or  key:<id>|user:<end user>
// (key:open when no API keys exist, playground for the dashboard chat).
// Conversation reuse and the saved "memory" notes never cross scopes, so two
// API keys — or two users of the same key — never see each other's history.
import { addMemory, clearConversationsForScope, clearMemories, deleteMemory, listMemories, memoryScopes, save, state } from './store.js';
import { readJson, sendJson } from './http.js';
import { RouterError } from './util.js';

const MEMORY_PROMPT_CHARS = 4000;

export function cleanUserId(value) {
  return String(value || '').trim().slice(0, 128).replace(/[^\w.@:+-]/g, '_');
}

export function keyScope(keyId) {
  return `key:${keyId || 'open'}`;
}

export function userScope(keyId, userId) {
  const base = keyScope(keyId);
  const user = cleanUserId(userId);
  return user ? `${base}|user:${user}` : base;
}

// Key-wide notes plus the end user's own notes, newest first, within a budget.
export function memoriesFor(keyId, userId) {
  const base = keyScope(keyId);
  const scopes = [base];
  const user = cleanUserId(userId);
  if (user) scopes.push(`${base}|user:${user}`);
  const items = scopes.flatMap((scope) => listMemories(scope));
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const picked = [];
  let used = 0;
  for (const item of items) {
    if (used + item.content.length > MEMORY_PROMPT_CHARS) break;
    picked.push(item);
    used += item.content.length;
  }
  return picked.reverse();
}

export function memorySystemMessage(items) {
  if (!items.length) return null;
  return {
    role: 'system',
    content: [
      '[Saved memory] Facts and preferences saved for this user. Use them when relevant; do not list them unless asked.',
      ...items.map((item) => `- ${item.content}`),
    ].join('\n'),
  };
}

// Whether to inject memory for this request: on unless the key or request turns it off.
export function memoryWanted(key, body, headers) {
  const header = String(headers?.['x-memory'] || '').toLowerCase();
  if (['off', 'false', '0', 'no'].includes(header)) return false;
  if (body?.memory === false) return false;
  if (['on', 'true', '1', 'yes'].includes(header) || body?.memory === true) return true;
  return key?.memory !== false;
}

// "remember": "text" or ["a", "b"] in a chat request saves notes first.
export function rememberFromBody(keyId, userId, body) {
  const raw = body?.remember;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const scope = userScope(keyId, userId);
  return list.slice(0, 10).map((text) => addMemory(scope, text, 'chat'));
}

function publicItem(item) {
  return { id: item.id, content: item.content, source: item.source || null, created_at: item.createdAt };
}

// ---- /v1/memory and /v1/history (client API, scoped to the caller's key) ----
export async function handleMemoryApi(req, res, url, auth) {
  const method = (req.method || 'GET').toUpperCase();
  const keyId = auth?.key?.id || null;
  const user = url.searchParams.get('user') || req.headers['x-user-id'] || '';
  const scope = userScope(keyId, user);

  if (url.pathname === '/v1/history' && method === 'DELETE') {
    const removed = clearConversationsForScope(scope);
    return sendJson(res, 200, { object: 'history.cleared', scope_user: cleanUserId(user) || null, removed });
  }

  if (url.pathname === '/v1/memory') {
    if (method === 'GET') {
      return sendJson(res, 200, { object: 'list', data: listMemories(scope).map(publicItem) });
    }
    if (method === 'POST') {
      const body = await readJson(req, 256 * 1024);
      const target = userScope(keyId, body.user || user);
      const texts = Array.isArray(body.memories) ? body.memories : [body.content];
      const saved = texts.slice(0, 20).filter(Boolean).map((text) => publicItem(addMemory(target, text, 'api')));
      if (!saved.length) throw new RouterError('Send "content" (text) or "memories" (list of texts).', { status: 400, code: 'bad_request' });
      return sendJson(res, 200, { object: 'list', data: saved });
    }
    if (method === 'DELETE') {
      // ?user=U clears that user's notes; no user clears the key-wide notes;
      // ?all=1 (no user) clears the key and every user of it.
      let removed = 0;
      if (!cleanUserId(user) && url.searchParams.get('all') === '1') {
        removed = clearMemories(keyScope(keyId));
      } else {
        const items = [...listMemories(scope)];
        for (const item of items) deleteMemory(scope, item.id);
        removed = items.length;
      }
      return sendJson(res, 200, { object: 'memory.cleared', removed });
    }
  }

  const one = url.pathname.match(/^\/v1\/memory\/([^/]+)$/);
  if (one && method === 'DELETE') {
    const ok = deleteMemory(scope, decodeURIComponent(one[1]));
    if (!ok) throw new RouterError('Memory not found.', { status: 404, code: 'not_found' });
    return sendJson(res, 200, { object: 'memory.deleted', id: decodeURIComponent(one[1]) });
  }

  throw new RouterError('Unknown memory endpoint.', { status: 404, code: 'not_found' });
}

// ---- admin (dashboard) view of one key's memory ----
export function keyMemoryOverview(keyId) {
  const base = keyScope(keyId);
  return memoryScopes(base).map((scope) => ({
    scope,
    user: scope === base ? null : scope.slice(base.length + '|user:'.length),
    items: listMemories(scope).map(publicItem),
  }));
}

export async function handleKeyMemoryAdmin(req, res, keyId, rest) {
  const method = (req.method || 'GET').toUpperCase();
  const key = state().keys.find((item) => item.id === keyId);
  if (!key) throw new RouterError('API key not found.', { status: 404, code: 'not_found' });
  const base = keyScope(keyId);

  if (rest === 'memory' && method === 'GET') {
    return sendJson(res, 200, { memory: key.memory !== false, scopes: keyMemoryOverview(keyId) });
  }
  if (rest === 'memory' && method === 'POST') {
    const body = await readJson(req, 64 * 1024);
    const item = addMemory(userScope(keyId, body.user), body.content, 'dashboard');
    return sendJson(res, 200, { item: publicItem(item) });
  }
  if (rest === 'memory' && method === 'DELETE') {
    return sendJson(res, 200, { removed: clearMemories(base) });
  }
  if (rest === 'memory' && method === 'PATCH') {
    const body = await readJson(req, 4 * 1024);
    if (typeof body.memory === 'boolean') key.memory = body.memory;
    save();
    return sendJson(res, 200, { memory: key.memory !== false });
  }
  const one = rest.match(/^memory\/([^/]+)$/);
  if (one && method === 'DELETE') {
    const id = decodeURIComponent(one[1]);
    for (const scope of memoryScopes(base)) {
      if (deleteMemory(scope, id)) return sendJson(res, 200, { ok: true });
    }
    throw new RouterError('Memory not found.', { status: 404, code: 'not_found' });
  }
  if (rest === 'history' && method === 'DELETE') {
    return sendJson(res, 200, { removed: clearConversationsForScope(base) });
  }
  throw new RouterError('Unknown key endpoint.', { status: 404, code: 'not_found' });
}
