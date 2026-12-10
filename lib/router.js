import { addLog, save, state } from './store.js';
import { classifyForbidden, truncate } from './util.js';

const runtime = new Map();

function getRuntime(account) {
  let entry = runtime.get(account.id);
  if (!entry) {
    entry = { busy: 0 };
    runtime.set(account.id, entry);
  }
  return entry;
}

export function isCooling(account) {
  return Number(account.cooldownUntil || 0) > Date.now();
}

export function accountStatus(account) {
  if (!account.enabled) return { state: 'disabled', cooldownMs: 0 };
  const cooldownMs = Math.max(0, Number(account.cooldownUntil || 0) - Date.now());
  if (cooldownMs > 0) {
    let code = account.lastErrorCode;
    // Older versions recorded every non-challenge 403 as an authentication error.
    if (code === 'auth') {
      const legacy = /^(?:[^:]+: )?Claude returned HTTP 403(?: — (.*))?$/.exec(account.lastError || '');
      if (legacy) code = classifyForbidden(legacy[1]);
    }
    const status = code === 'auth' ? 'reauth' : code === 'access_denied' ? 'access_denied' : 'cooldown';
    return { state: status, cooldownMs };
  }
  if (!account.orgId && account.lastError) {
    return { state: 'unverified', cooldownMs: 0 };
  }
  return { state: 'healthy', cooldownMs: 0 };
}

export function isBusy(account) {
  return getRuntime(account).busy > 0;
}

export function candidateAccounts() {
  const db = state();
  const accounts = db.accounts.filter(
    (account) => account.enabled && !isCooling(account) && !isBusy(account),
  );

  const strategy = db.settings.strategy || 'round_robin';

  if (strategy === 'random') {
    for (let i = accounts.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [accounts[i], accounts[j]] = [accounts[j], accounts[i]];
    }
    return accounts;
  }

  if (strategy === 'least_used') {
    accounts.sort(
      (a, b) =>
        (a.stats?.requests || 0) - (b.stats?.requests || 0) ||
        (a.stats?.lastUsedAt || 0) - (b.stats?.lastUsedAt || 0),
    );
    return accounts;
  }

  accounts.sort(
    (a, b) => (a.stats?.lastUsedAt || 0) - (b.stats?.lastUsedAt || 0),
  );
  return accounts;
}

export function acquire(account) {
  const entry = getRuntime(account);
  if (entry.busy > 0) return false;
  entry.busy += 1;
  return true;
}

export function release(account) {
  const entry = getRuntime(account);
  entry.busy = Math.max(0, entry.busy - 1);
}

function cooldownMinutesFor(code) {
  const configured = Number(state().settings.cooldownMinutes) || 60;
  switch (code) {
    case 'auth':
    case 'access_denied':
      return 24 * 60;
    case 'rate_limit':
      return configured;
    case 'cloudflare':
      return Math.min(configured, 10);
    case 'network':
    case 'timeout':
    case 'upstream':
    case 'empty':
      return 1;
    default:
      return 1;
  }
}

export function markSuccess(account, info) {
  // A success after an auth error means the session was not really dead.
  if (account.sessionEndedAt) {
    const last = account.sessionLifetimes?.[account.sessionLifetimes.length - 1];
    if (last && last.end === account.sessionEndedAt) account.sessionLifetimes.pop();
    delete account.sessionEndedAt;
  }
  const db = state();
  const at = Date.now();
  const stats = account.stats || (account.stats = { requests: 0, success: 0, errors: 0 });
  const inputTokens = Math.max(0, Number(info.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(info.outputTokens) || 0);
  const cachedTokens = Math.max(0, Number(info.cachedTokens) || 0);
  // Tokens the router did not have to send again because it continued the
  // existing chat (only the new message went upstream).
  const savedTokens = Math.max(0, Number(info.savedTokens) || 0);

  stats.requests += 1;
  stats.success += 1;
  stats.lastUsedAt = at;
  stats.inputTokens = (stats.inputTokens || 0) + inputTokens;
  stats.outputTokens = (stats.outputTokens || 0) + outputTokens;
  stats.cachedTokens = (stats.cachedTokens || 0) + cachedTokens;
  stats.savedTokens = (stats.savedTokens || 0) + savedTokens;
  account.cooldownUntil = null;
  account.lastError = null;
  account.lastErrorCode = null;
  account.lastErrorAt = null;
  db.stats.totalSuccess += 1;
  db.stats.totalInputTokens = (db.stats.totalInputTokens || 0) + inputTokens;
  db.stats.totalOutputTokens = (db.stats.totalOutputTokens || 0) + outputTokens;
  db.stats.totalCachedTokens = (db.stats.totalCachedTokens || 0) + cachedTokens;
  db.stats.totalSavedTokens = (db.stats.totalSavedTokens || 0) + savedTokens;

  addLog({
    ok: true,
    source: info.source || 'api',
    account: account.name,
    accountId: account.id,
    model: info.model,
    effort: info.effort || null,
    reused: Boolean(info.reused),
    miss: info.reused ? null : (info.miss || null),
    ms: info.ms,
    chars: info.chars,
    inputTokens,
    outputTokens,
    cachedTokens,
    savedTokens,
    compacted: Boolean(info.compacted),
    route: info.route || null,
    status: 200,
    message: 'ok',
  });
  save();
}

export function markFailure(account, error, info = {}) {
  if ((error?.code === 'auth') && !account.sessionEndedAt) {
    const now = Date.now();
    account.sessionEndedAt = now;
    const raw = account.sessionStartedAt || account.createdAt || 0;
    const start = typeof raw === 'number' ? raw : Date.parse(String(raw)) || 0;
    if (start > 0) {
      account.sessionLifetimes = [...(account.sessionLifetimes || []), { start, end: now, ms: now - start, estimated: !account.sessionStartedAt }].slice(-10);
    }
  }
  const db = state();
  const at = Date.now();
  const stats = account.stats || (account.stats = { requests: 0, success: 0, errors: 0 });
  const inputTokens = Math.max(0, Number(info.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(info.outputTokens) || 0);

  stats.requests += 1;
  stats.errors += 1;
  stats.lastUsedAt = at;
  stats.inputTokens = (stats.inputTokens || 0) + inputTokens;
  stats.outputTokens = (stats.outputTokens || 0) + outputTokens;
  db.stats.totalInputTokens = (db.stats.totalInputTokens || 0) + inputTokens;
  db.stats.totalOutputTokens = (db.stats.totalOutputTokens || 0) + outputTokens;

  const code = error.code || 'upstream';
  const cooldownMinutes =
    Number(error.cooldownMinutes) >= 1
      ? Number(error.cooldownMinutes)
      : cooldownMinutesFor(code);
  if (!info.modelSpecific) {
    // The account itself failed: record it and cool it down.
    account.lastError = truncate(error.message || 'Unknown error', 400);
    account.lastErrorCode = code;
    account.lastErrorAt = at;
    account.cooldownUntil = at + cooldownMinutes * 60_000;
  }
  db.stats.totalErrors += 1;

  addLog({
    ok: false,
    source: info.source || 'api',
    account: account.name,
    accountId: account.id,
    model: info.model,
    effort: info.effort || null,
    reused: Boolean(info.reused),
    ms: info.ms,
    inputTokens,
    outputTokens,
    status: error.status || 502,
    code: info.modelSpecific ? 'model_unavailable' : code,
    route: info.route || null,
    message: truncate(error.message, 400),
  });
  save();
}

export function resetAccount(account) {
  account.cooldownUntil = null;
  account.lastError = null;
  account.lastErrorCode = null;
  account.lastErrorAt = null;
  save();
}
