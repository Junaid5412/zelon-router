import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowIso, randomHex, RouterError } from './util.js';
import { decryptSecret, encryptSecret, encryptionInfo, isEncryptedSecret } from './security.js';
import { normalizeProvider } from './provider-specs.js';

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
  compactChats: true,
  compactThreshold: 24000,
  compactKeep: 6,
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
  if (out.loginPassword) out.loginPassword = encryptSecret(out.loginPassword);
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
  if (out.loginPassword) out.loginPassword = decryptSecret(out.loginPassword);
  if (out.cookies && typeof out.cookies === 'object') {
    out.cookies = Object.fromEntries(
      Object.entries(out.cookies).map(([k, v]) => [k, decryptSecret(v)]),
    );
  }
  return out;
}

function mapObject(obj, fn) {
  if (!obj || typeof obj !== 'object') return {};
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v)]));
}

// Conversation text and memories are personal data: kept encrypted on disk.
function encryptConversation(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const out = { ...entry };
  if (typeof out.lastOutput === 'string' && out.lastOutput) out.lastOutput = encryptSecret(out.lastOutput);
  if (Array.isArray(out.userHistory)) out.userHistory = encryptSecret(JSON.stringify(out.userHistory));
  return out;
}

function decryptConversation(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const out = { ...entry };
  try {
    if (typeof out.lastOutput === 'string' && isEncryptedSecret(out.lastOutput)) out.lastOutput = decryptSecret(out.lastOutput);
    if (typeof out.userHistory === 'string') out.userHistory = JSON.parse(decryptSecret(out.userHistory));
  } catch {
    out.lastOutput = '';
    out.userHistory = [];
  }
  return out;
}

function encryptMemory(item) {
  if (!item || typeof item !== 'object') return item;
  return { ...item, content: encryptSecret(String(item.content || '')) };
}

function decryptMemory(item) {
  if (!item || typeof item !== 'object') return null;
  try {
    const content = isEncryptedSecret(item.content) ? decryptSecret(item.content) : String(item.content || '');
    if (isEncryptedSecret(content)) return null; // key changed: unreadable
    return { ...item, content };
  } catch {
    return null;
  }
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
    memories: {},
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
    memories: raw.memories && typeof raw.memories === 'object' ? raw.memories : {},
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
      conversations: mapObject(db.conversations, encryptConversation),
      memories: mapObject(db.memories, (list) => (Array.isArray(list) ? list.map(encryptMemory) : [])),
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
    db.conversations = mapObject(db.conversations, decryptConversation);
    db.memories = mapObject(db.memories, (list) => (Array.isArray(list) ? list.map(decryptMemory).filter(Boolean) : []));
    // Restore plaintext secrets from the encrypted on-disk form.
    db.accounts = db.accounts.map(decryptFromDisk);
    db.accounts = db.accounts.map((account) => {
      const provider = normalizeProvider(account.provider);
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

// Remove every remembered conversation that belongs to one caller scope
// (an API key, optionally one end user of it). Returns how many were removed.
export function clearConversationsForScope(prefix) {
  let removed = 0;
  for (const [key, entry] of Object.entries(db.conversations || {})) {
    if (typeof entry?.scope === 'string' && (entry.scope === prefix || entry.scope.startsWith(`${prefix}|`))) {
      delete db.conversations[key];
      removed += 1;
    }
  }
  for (const account of db.accounts) {
    for (const [key, entry] of Object.entries(account.chatSessions || {})) {
      if (typeof entry?.scope === 'string' && (entry.scope === prefix || entry.scope.startsWith(`${prefix}|`))) {
        delete account.chatSessions[key];
        removed += 1;
      }
    }
  }
  save();
  return removed;
}

// ---- memories: long-lived notes per API key (and per end user of a key) ----

const MEMORY_MAX_PER_SCOPE = 200;
const MEMORY_MAX_CHARS = 1000;
const MEMORY_MAX_SCOPES = 2000;

export function listMemories(scope) {
  return Array.isArray(db.memories?.[scope]) ? db.memories[scope] : [];
}

export function memoryScopes(prefix) {
  return Object.keys(db.memories || {}).filter((scope) => scope === prefix || scope.startsWith(`${prefix}|`));
}

export function addMemory(scope, content, source = 'api') {
  const text = String(content || '').replace(/\s+/g, ' ').trim().slice(0, MEMORY_MAX_CHARS);
  if (!text) throw new RouterError('Memory text is empty.', { status: 400, code: 'bad_request' });
  db.memories = db.memories || {};
  if (!db.memories[scope] && Object.keys(db.memories).length >= MEMORY_MAX_SCOPES) {
    throw new RouterError('Too many memory spaces. Clear some first.', { status: 400, code: 'memory_full' });
  }
  const list = db.memories[scope] || (db.memories[scope] = []);
  const existing = list.find((item) => item.content.toLowerCase() === text.toLowerCase());
  if (existing) return existing;
  if (list.length >= MEMORY_MAX_PER_SCOPE) list.shift();
  const item = { id: `mem_${randomHex(6)}`, content: text, source, createdAt: nowIso() };
  list.push(item);
  save();
  return item;
}

export function deleteMemory(scope, id) {
  const list = listMemories(scope);
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return false;
  list.splice(index, 1);
  if (!list.length) delete db.memories[scope];
  save();
  return true;
}

export function clearMemories(prefix) {
  let removed = 0;
  for (const scope of memoryScopes(prefix)) {
    removed += listMemories(scope).length;
    delete db.memories[scope];
  }
  save();
  return removed;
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
