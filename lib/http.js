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
    ...CORS_HEADERS,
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
