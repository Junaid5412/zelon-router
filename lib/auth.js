import crypto from 'node:crypto';

export const ADMIN_COOKIE = 'zr_admin';
const TTL_SECONDS = 7 * 24 * 60 * 60;
const sessions = new Map();

function pruneSessions(now = Date.now()) {
  for (const [token, expires] of sessions) {
    if (expires <= now) sessions.delete(token);
  }
  if (sessions.size > 1000) {
    const entries = [...sessions.entries()].sort((a, b) => a[1] - b[1]);
    for (const [token] of entries.slice(0, sessions.size - 1000)) {
      sessions.delete(token);
    }
  }
}

export function createSession() {
  pruneSessions();
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(token, Date.now() + TTL_SECONDS * 1000);
  return token;
}

export function verifySession(token) {
  if (!token) return false;
  const expires = sessions.get(token);
  if (!expires) return false;
  if (expires <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export function destroySession(token) {
  if (token) sessions.delete(token);
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left ?? ''));
  const b = Buffer.from(String(right ?? ''));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function sessionCookie(token, options = {}) {
  const secure = options.secure ? '; Secure' : '';
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL_SECONDS}${secure}`;
}

export function clearSessionCookie(options = {}) {
  const secure = options.secure ? '; Secure' : '';
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
