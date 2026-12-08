// lib/security.js
// High-end hardening: at-rest secret encryption, real-IP extraction,
// IP allow-listing, and a persistent security audit trail.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY_FILE = path.join(ROOT, 'data', '.enc-key');
const AUDIT_FILE = path.join(ROOT, 'data', 'security-audit.jsonl');

const ENC_TAG = 'zelon-enc:v1:';

// ---------------------------------------------------------------------------
// At-rest secret encryption (AES-256-GCM)
// ---------------------------------------------------------------------------

let masterKey = null;
let keySource = null;
let decryptFailureReported = false;

// Returns true when a usable 32-byte key is available.
function initEncryptionKey() {
  if (masterKey) return true;

  const envKey = (process.env.DATA_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    const hex = Buffer.from(envKey, 'hex');
    if (hex.length === 32) {
      masterKey = hex;
      keySource = 'env';
      return true;
    }
    const b64 = Buffer.from(envKey, 'base64');
    if (b64.length === 32) {
      masterKey = b64;
      keySource = 'env';
      return true;
    }
    console.warn(
      '[security] DATA_ENCRYPTION_KEY must be 32 bytes (64 hex or 32-char base64); ignoring it.',
    );
  }

  // Fallback: a random machine key persisted next to the data, owner-only.
  try {
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    if (fs.existsSync(KEY_FILE)) {
      const raw = fs.readFileSync(KEY_FILE);
      masterKey =
        raw.length === 32 ? raw : crypto.scryptSync(raw.toString(), 'zelon-salt', 32);
    } else {
      masterKey = crypto.randomBytes(32);
      fs.writeFileSync(KEY_FILE, masterKey, { mode: 0o600 });
      console.warn(
        '[security] DATA_ENCRYPTION_KEY not set — generated a machine key at data/.enc-key. ' +
          'Set DATA_ENCRYPTION_KEY (32-byte hex) for a stable, environment-provided key.',
      );
    }
    keySource = 'file';
    return true;
  } catch (error) {
    console.error('[security] Could not initialize encryption key:', error.message);
    return false;
  }
}

// Encrypt a secret string (or return it unchanged when crypto is unavailable).
export function encryptSecret(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return plaintext;
  if (typeof plaintext !== 'string' || !initEncryptionKey()) return plaintext;
  if (plaintext.startsWith(ENC_TAG)) return plaintext; // already encrypted
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ENC_TAG + Buffer.concat([iv, tag, enc]).toString('base64');
}

// Decrypt a previously encrypted value; pass through anything not ours.
export function decryptSecret(value) {
  if (typeof value !== 'string' || !value.startsWith(ENC_TAG)) return value;
  if (!initEncryptionKey()) return value;
  try {
    const raw = Buffer.from(value.slice(ENC_TAG.length), 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const body = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
    decipher.setAuthTag(tag);
    return decipher.update(body, 'utf8') + decipher.final('utf8');
  } catch {
    if (!decryptFailureReported) {
      decryptFailureReported = true;
      console.error(
        '[security] Failed to decrypt stored secrets. The DATA_ENCRYPTION_KEY or data/.enc-key ' +
          'does not match the key used to write data/db.json. Restore the original key or re-add the accounts.',
      );
    }
    return value;
  }
}

export function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(ENC_TAG);
}

export function encryptionInfo() {
  initEncryptionKey();
  return {
    enabled: masterKey !== null,
    source: keySource,
    algorithm: masterKey ? 'aes-256-gcm' : null,
  };
}

// ---------------------------------------------------------------------------
// Client IP extraction + allow-listing
// ---------------------------------------------------------------------------

// Resolve the real client IP, honouring an upstream proxy header when trusted.
export function clientIp(req, { trustProxy, clientIpHeader } = {}) {
  if (trustProxy && clientIpHeader) {
    const raw = String(req.headers[clientIpHeader] || '');
    const first = raw.split(',')[0].trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress || '';
}

function ip4ToLong(ip) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

// rules: array of IP / CIDR strings (or {ip} objects); empty means "allow all".
export function isIpAllowed(ip, rules) {
  if (!ip) return false;
  if (!Array.isArray(rules) || rules.length === 0) return true;
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  for (const rule of rules) {
    const r = String(rule).trim();
    if (!r) continue;
    if (r === '0.0.0.0/0') return true;
    if (r.includes('/')) {
      const [net, bitsStr] = r.split('/');
      const bits = parseInt(bitsStr, 10);
      const netLong = ip4ToLong(net);
      const ipLong = ip4ToLong(normalized);
      if (netLong === null || ipLong === null || Number.isNaN(bits)) continue;
      const mask = bits === 0 ? 0 : (~0 << bits) >>> 0;
      if ((ipLong & mask) === (netLong & mask)) return true;
    } else if (ip === r || normalized === r) {
      return true;
    }
  }
  return false;
}

export function parseAllowlist(envValue) {
  const list = String(envValue || '')
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return list;
}

// True when the IP matches any entry in a block list (strings or {ip} objects).
export function ipIsBlocked(ip, blocked) {
  if (!ip || !Array.isArray(blocked) || blocked.length === 0) return false;
  const rules = blocked.map((entry) => (typeof entry === 'string' ? entry : entry?.ip)).filter(Boolean);
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  // Reuse the allow-list matcher: an IP is "blocked" when it is allowed by the block rules.
  return isIpAllowed(normalized, rules);
}

// ---------------------------------------------------------------------------
// Security audit trail (in-memory ring + append-only JSONL)
// ---------------------------------------------------------------------------

const auditRing = [];
const AUDIT_MAX = 500;

export function recordSecurityEvent(event) {
  const entry = { at: new Date().toISOString(), ...event };
  auditRing.push(entry);
  if (auditRing.length > AUDIT_MAX) auditRing.shift();
  try {
    fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
    fs.appendFileSync(AUDIT_FILE, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch (error) {
    console.error('[security] Could not write audit log:', error.message);
  }
}

export function getSecurityEvents(limit = 100) {
  return auditRing.slice(-Math.max(1, limit)).reverse();
}
