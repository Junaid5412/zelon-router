import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowIso, randomHex } from './util.js';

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
});

export const paths = {
  root: ROOT,
  dataDir: DATA_DIR,
  dbFile: DB_FILE,
  publicDir: path.join(ROOT, 'public'),
};

function freshDb() {
  return {
    version: 1,
    createdAt: nowIso(),
    settings: { ...DEFAULT_SETTINGS },
    accounts: [],
    keys: [],
    logs: [],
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
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { encoding: 'utf8', mode: 0o600 });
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

export function newKeyId() {
  return `key_${randomHex(6)}`;
}
