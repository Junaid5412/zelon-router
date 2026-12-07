import crypto from 'node:crypto';

export const VERSION = '1.10.0';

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
  }
}
