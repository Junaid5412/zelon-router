import crypto from 'node:crypto';

export const VERSION = '1.12.0';

export function uuid() {
  return crypto.randomUUID();
}

export function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function nowIso() {
  return new Date().toISOString();
}

export function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

export function truncate(value, max = 300) {
  const text = String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

// A 403 can describe access to a model or organization even with a valid session.
export function classifyForbidden(reason) {
  const text = String(reason || '').replace(/sessionKey/gi, 'session key').replace(/[_-]/g, ' ');
  const rejected = /\b(?:invalid|expired|revoked|missing) (?:session|token|credentials?)\b/i;
  const expired = /\b(?:session(?: key| cookie)?|token|credentials?) (?:is |are |has |has been )?(?:invalid|expired|revoked|missing)\b/i;
  return rejected.test(text) || expired.test(text) || /\b(?:authentication required|not authenticated)\b/i.test(text)
    ? 'auth'
    : 'access_denied';
}

export function maskSecret(secret) {
  const text = String(secret || '');
  if (text.length <= 10) return '••••••';
  return `${text.slice(0, 5)}••••${text.slice(-4)}`;
}

export class RouterError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'RouterError';
    this.status = options.status || 500;
    this.code = options.code || 'router_error';
    this.detail = options.detail || null;
    this.retryable = options.retryable !== false;
    this.cooldownMinutes = options.cooldownMinutes || null;
    this.dailyLimit = Boolean(options.dailyLimit);
  }
}
