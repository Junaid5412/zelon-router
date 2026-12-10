import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowIso, randomHex, RouterError } from './util.js';
import { decryptSecret, encryptSecret, encryptionInfo, isEncryptedSecret } from './security.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

export const DEFAULT_SETTINGS = Object.freeze({
  strategy: 'round_robin',
  cooldownMinutes: 60,
  defaultModel: 'auto',
  defaultEffort: 'auto',
  reuseConversations: true,
  deleteConversations: true,
  requestTimeoutSeconds: 180,
  smartFallback: true,
  combos: [],
});

export const paths = {
  root: ROOT,
  dataDir: DATA_DIR,
  dbFile: DB_FILE,
  publicDir: path.join(ROOT, 'public'),
};

function encryptForPersistence(account) {
  if (!account) return account;
  const out = { ...account };
  if (out.sessionKey) out.sessionKey = encryptSecret(out.sessionKey);
  if (out.cookies && typeof out.cookies === 'object') {
    out.cookies = Object.fromEntries(
      Object.entries(out.cookies).map(([k, v]) => [k, encryptSecret(v)]),
    );
  }
  return out;
}

function decryptFromDisk(account) {
  if (!account) return account;
  const out = { ...account };
  if (out.sessionKey) out.sessionKey = decryptSecret(out.sessionKey);
  if (out.cookies && typeof out.cookies === 'object') {
    out.cookies = Object.fromEntries(
      Object.entries(out.cookies).map(([k, v]) => [k, decryptSecret(v)]),
    );
  }
  return out;
}

const DECRYPT_ERROR =
  'Stored session could not be decrypted. Restore DATA_ENCRYPTION_KEY / data/.enc-key, or remove and re-add this account.';

function freshDb() {
  return {
    version: 1,
    createdAt: nowIso(),
    settings: { ...DEFAULT_SETTINGS },
    accounts: [],
    keys: [],
    logs: [],
    conversations: {},
    blockedIps: [],
    stats: {
      totalRequests: 0,
      totalSuccess: 0,
      totalErrors: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCachedTokens: 0,
    },
  };
}

function normalize(raw) {
  const base = freshDb();
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings || {}) },
    accounts: Array.isArray(raw.accounts) ? raw.accounts : [],
    keys: Array.isArray(raw.keys) ? raw.keys : [],
    logs: Array.isArray(raw.logs) ? raw.logs.slice(0, 400) : [],
    conversations: raw.conversations && typeof raw.conversations === 'object' ? raw.conversations : {},
    blockedIps: Array.isArray(raw.blockedIps) ? raw.blockedIps.filter((ip) => typeof ip === 'string') : [],
    stats: { ...base.stats, ...(raw.stats || {}) },
  };
}

let db = freshDb();
let saveTimer = null;
let exiting = false;

function saveNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = path.join(DATA_DIR, `db.${process.pid}.tmp`);
    // Persist secrets encrypted; the in-memory copy stays plaintext for live use.
    const encryptedDb = {
      ...db,
      accounts: db.accounts.map(encryptForPersistence),
    };
    fs.writeFileSync(tmp, JSON.stringify(encryptedDb, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, DB_FILE);
  } catch (error) {
    console.error('[store] Could not persist database:', error.message);
  }
}

export function save() {
  if (exiting) return;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveNow();
  }, 250);
}

export function flush() {
  exiting = true;
  saveNow();
}

export function initStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db = normalize(raw);
    // Restore plaintext secrets from the encrypted on-disk form.
    db.accounts = db.accounts.map(decryptFromDisk);
    db.accounts = db.accounts.map((account) => {
      const provider = account.provider === 'deepseek' ? 'deepseek' : 'claude';
      if (isEncryptedSecret(account.sessionKey)) {
        account.lastError = DECRYPT_ERROR;
        account.lastErrorCode = 'auth';
        account.lastErrorAt = Date.now();
        account.cooldownUntil = Math.max(
          Number(account.cooldownUntil) || 0,
          Date.now() + 365 * 24 * 60 * 60 * 1000,
        );
      } else if (account.lastError === DECRYPT_ERROR) {
        account.lastError = null;
        account.lastErrorCode = null;
        account.lastErrorAt = null;
        account.cooldownUntil = null;
      }
      return { ...account, provider };
    });
    if (db.settings.defaultModel === 'claude-sonnet-4-5-20250929') {
      db.settings.defaultModel = 'auto';
      saveNow();
    }
    if (!db.settings.defaultEffort) {
      db.settings.defaultEffort = 'auto';
      saveNow();
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('[store] Ignoring unreadable db.json:', error.message);
    }
    db = freshDb();
    saveNow();
  }
  return db;
}

export function state() {
  return db;
}

export function addLog(entry) {
  db.logs.unshift({
    id: randomHex(5),
    at: nowIso(),
    ...entry,
  });
  if (db.logs.length > 400) db.logs.length = 400;
  save();
}

export function clearLogs() {
  db.logs = [];
  save();
}

export function newAccountId() {
  return `acc_${randomHex(6)}`;
}

// ---- global conversation store (per sessionKey, shared across all accounts) ----

const CONVERSATION_MAX_TURNS = 12; // max user/assistant pairs kept per session
const CONVERSATION_MAX_TOTAL = 200; // max distinct sessionKeys persisted
const CONVERSATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function getConversation(sessionKey) {
  const entry = db.conversations?.[sessionKey];
  if (!entry) return null;
  if (Date.now() - (entry.updatedAt || 0) > CONVERSATION_TTL_MS) {
    delete db.conversations[sessionKey];
    save();
    return null;
  }
  return entry;
}

export function saveConversation(sessionKey, data) {
  if (!sessionKey || !data) return;
  db.conversations = db.conversations || {};
  const existing = db.conversations[sessionKey];
  const merged = {
    ...(existing || {}),
    ...data,
    updatedAt: Date.now(),
  };
  if (Array.isArray(merged.userHistory) && merged.userHistory.length > CONVERSATION_MAX_TURNS) {
    merged.userHistory = merged.userHistory.slice(-CONVERSATION_MAX_TURNS);
  }
  db.conversations[sessionKey] = merged;
  const keys = Object.keys(db.conversations);
  if (keys.length > CONVERSATION_MAX_TOTAL) {
    keys.sort((a, b) => (db.conversations[a]?.updatedAt || 0) - (db.conversations[b]?.updatedAt || 0));
    for (const key of keys.slice(0, keys.length - CONVERSATION_MAX_TOTAL)) {
      delete db.conversations[key];
    }
  }
  save();
}

export function clearConversations() {
  db.conversations = {};
  save();
}

// ---- IP / device block list (persistent; matched against the real client IP) ----

export function getBlockedIps() {
  return Array.isArray(db.blockedIps) ? db.blockedIps : [];
}

export function addBlockedIp(ip, note = '') {
  const clean = String(ip || '').trim();
  if (!clean || !/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]+$/.test(clean)) {
    throw new RouterError('Enter a valid IP address or CIDR to block.', { status: 400, code: 'bad_ip' });
  }
  db.blockedIps = Array.isArray(db.blockedIps) ? db.blockedIps : [];
  const idx = db.blockedIps.findIndex((entry) => (entry.ip || entry) === clean);
  if (idx === -1) {
    db.blockedIps.push(note ? { ip: clean, note, at: nowIso() } : clean);
    save();
  }
  return getBlockedIps();
}

export function removeBlockedIp(ip) {
  const clean = String(ip || '').trim();
  db.blockedIps = (Array.isArray(db.blockedIps) ? db.blockedIps : []).filter(
    (entry) => (entry.ip || entry) !== clean,
  );
  save();
  return getBlockedIps();
}

export function newKeyId() {
  return `key_${randomHex(6)}`;
}
