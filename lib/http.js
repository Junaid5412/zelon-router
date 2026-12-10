import { RouterError } from './util.js';

export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, content-type, x-api-key, x-admin-token, x-session-id',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

export async function readJson(req, limit = 25 * 1024 * 1024) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      throw new RouterError('Request body is too large.', {
        status: 413,
        code: 'payload_too_large',
      });
    }
    chunks.push(chunk);
  }

  if (size === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Body must be a JSON object.');
    }
    return parsed;
  } catch {
    throw new RouterError('Request body must be valid JSON.', {
      status: 400,
      code: 'invalid_json',
    });
  }
}

export function sendJson(res, status, payload, headers = {}) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(body);
}

export function sendError(res, error) {
  const status = error?.status && Number.isInteger(error.status) ? error.status : 500;
  if (res.headersSent) {
    try {
      res.end();
    } catch {
      // Ignore.
    }
    return;
  }
  sendJson(res, status, {
    error: {
      message: error?.message || 'Unexpected router error',
      type: 'router_error',
      code: error?.code || 'router_error',
    },
  });
}

export function writeSse(res, payload) {
  if (res.writableEnded) return;
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  res.write(`data: ${body}\n\n`);
}

export const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
};


/**
 * Request time limit that only counts silence: the request is aborted when
 * no data has come from the model for `idleSeconds` (a long reply that keeps
 * streaming is never cut), with a generous hard cap as a safety net.
 */
export function requestDeadline(controller, idleSeconds, label = 'Router request') {
  const idleMs = Math.max(30, Number(idleSeconds) || 180) * 1000;
  const hardMs = Math.max(idleMs * 5, 20 * 60_000);
  const startedAt = Date.now();
  const abort = (why) => () => controller.abort(new Error(why));
  let idle = setTimeout(abort(`${label} timed out: no data from the model for ${Math.round(idleMs / 1000)}s.`), idleMs);
  const hard = setTimeout(abort(`${label} timed out after ${Math.round(hardMs / 60_000)} minutes.`), hardMs);
  return {
    startedAt,
    touch() {
      clearTimeout(idle);
      idle = setTimeout(abort(`${label} timed out: no data from the model for ${Math.round(idleMs / 1000)}s.`), idleMs);
    },
    clear() {
      clearTimeout(idle);
      clearTimeout(hard);
    },
  };
}

/** One line per API request on the server console (visible in container logs). */
export function logRequestLine(fields) {
  try {
    const parts = Object.entries(fields)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${typeof v === 'string' && /\s/.test(v) ? JSON.stringify(v.slice(0, 120)) : v}`);
    console.log(`[api] ${new Date().toISOString()} ${parts.join(' ')}`);
  } catch {
    // logging must never break a request
  }
}
