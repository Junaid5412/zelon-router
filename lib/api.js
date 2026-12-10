import crypto from 'node:crypto';
import {
  RouterError,
  VERSION,
  estimateTokens,
  maskSecret,
  nowIso,
  randomHex,
  sha256,
  truncate,
} from './util.js';
import {
  addLog,
  clearConversationsForScope,
  clearLogs,
  clearMemories,
  listMemories,
  memoryScopes,
  newAccountId,
  newKeyId,
  paths,
  save,
  state,
} from './store.js';
import {
  fetchModelSelector,
  listOrganizations,
  normalizeSessionKey,
  pickOrganization,
  setCloudflareRefresher,
} from './claude.js';
import {
  deepSeekModelConfig,
  normalizeDeepSeekToken,
  verifyDeepSeekAccount,
} from './deepseek.js';
import { accountStatus, markFailure, resetAccount } from './router.js';
import {
  isWebProvider,
  normalizeProvider,
  providerLabel as specProviderLabel,
  providerSpec,
} from './provider-specs.js';
import { getWebProvider } from './web-providers/index.js';
import { recordSecurityEvent } from './security.js';
import { requireDangerConfirm } from './confirm.js';
import { repairToolCalls, enforceKeyLimits, prepareOpenAiRequest, publicKeyUsage, keyLimits, recordKeyUsage, sanitizeKeyLimits } from './agent.js';
import { ToolCallStream, parseToolCalls } from './tools.js';
import {
  cancelBrowserLogin,
  getBrowserLogin,
  refreshAccountCookies,
  startBrowserLogin,
} from './browser-login.js';
import { refreshAccountUsage } from './claude.js';
import {
  EFFORT_OPTIONS,
  aggregateModels,
  friendlyModelName,
  listModelIds,
} from './models.js';
import { buildPrompt, completeReply, generateReply } from './chat.js';
import { sanitizeCombos } from './routing.js';
import { cleanUserId, handleKeyMemoryAdmin, keyScope, memoriesFor, memorySystemMessage, memoryWanted, rememberFromBody, userScope } from './memory.js';
import {
  SSE_HEADERS,
  logRequestLine,
  requestDeadline,
  readJson,
  sendError,
  sendJson,
  writeSse,
} from './http.js';

const STARTED_AT = new Date().toISOString();

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function accountProvider(account) {
  return normalizeProvider(account?.provider);
}

function providerLabel(provider) {
  return specProviderLabel(provider);
}

function accountSecret(account) {
  const provider = accountProvider(account);
  if (provider === 'deepseek') return normalizeDeepSeekToken(account.sessionKey);
  if (provider === 'claude') return normalizeSessionKey(account.sessionKey);
  const adapter = getWebProvider(provider);
  return adapter ? adapter.normalizeCredential(account.sessionKey) : String(account.sessionKey || '');
}

// Admin audit trail: records who did what on the dashboard so operators can
// trace account/key/import changes.
function audit(action, detail = '') {
  addLog({
    source: 'admin',
    action,
    detail: detail ? String(detail).slice(0, 300) : undefined,
  });
}

// Expiry of a token that is a JWT (exp claim), else null.
function tokenExpiry(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return Number(payload?.exp) > 0 ? Number(payload.exp) * 1000 : null;
  } catch {
    return null;
  }
}

// A fresh session began (sign-in, re-login, new token pasted).
function startSessionRecord(account, expiresAt = null) {
  account.sessionStartedAt = Date.now();
  account.sessionExpiresAt = expiresAt || tokenExpiry(account.sessionKey) || null;
  delete account.sessionEndedAt;
}

// Timestamps may be stored as ms numbers or ISO strings (older records).
function toMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : null;
}

// A session that died before session tracking existed: find when it died
// from the request log (first auth failure after its last success) and
// record it once, so the dashboard shows how long it lasted.
function backfillSessionEnd(account) {
  if (account.sessionEndedAt || accountStatus(account).state !== 'reauth') return;
  const start = toMs(account.sessionStartedAt) || toMs(account.createdAt) || 0;
  const logs = (state().logs || [])
    .filter((log) => log.accountId === account.id)
    .map((log) => ({ at: toMs(log.at), ok: log.ok, code: log.code }))
    .filter((log) => log.at && log.at >= start)
    .sort((a, b) => a.at - b.at);
  let end = null;
  for (const log of logs) {
    if (log.ok) end = null;
    else if (log.code === 'auth' && !end) end = log.at;
  }
  end = end || toMs(account.lastErrorAt);
  if (!end || end < start) return;
  account.sessionEndedAt = end;
  if (start) {
    account.sessionLifetimes = [...(account.sessionLifetimes || []), { start, end, ms: end - start, estimated: !account.sessionStartedAt }].slice(-10);
  }
  save();
}

function sessionView(account) {
  backfillSessionEnd(account);
  return {
    startedAt: toMs(account.sessionStartedAt) || toMs(account.createdAt),
    estimatedStart: !account.sessionStartedAt,
    expiresAt: toMs(account.sessionExpiresAt) || tokenExpiry(account.sessionKey),
    endedAt: toMs(account.sessionEndedAt),
    lastOkAt: toMs(account.stats?.lastUsedAt),
    lifetimes: Array.isArray(account.sessionLifetimes) ? account.sessionLifetimes.slice(-5) : [],
  };
}

function accountView(account) {
  const status = accountStatus(account);
  const provider = accountProvider(account);
  const models = Array.isArray(account.modelConfig?.models)
    ? account.modelConfig.models
    : [];
  return {
    id: account.id,
    name: account.name,
    provider,
    orgId: account.orgId || null,
    orgName: account.orgName || null,
    maskedKey: maskSecret(account.sessionKey),
    enabled: Boolean(account.enabled),
    model: account.model || null,
    createdAt: account.createdAt,
    status: status.state,
    cooldownMs: status.cooldownMs,
    lastError: account.lastError || null,
    lastErrorCode: account.lastErrorCode || null,
    lastErrorAt: account.lastErrorAt || null,
    // Saved sign-in details for auto-filling re-logins (the password itself never leaves the server).
    loginEmail: account.loginEmail || null,
    hasPassword: Boolean(account.loginPassword),
    reloginAt: account.reloginAt || null,
    session: sessionView(account),
    models: {
      total: models.length,
      available: models.filter((model) => !model.disabled_reason).length,
      syncedAt: account.modelConfig?.fetchedAt || null,
      error: account.modelConfigError || null,
    },
    cookies: {
      cloudflare:
        provider === 'claude'
          ? Boolean(account.cookies?.cf_clearance)
          : Boolean(account.cookies && Object.keys(account.cookies).length > 0),
      refreshedAt: account.cookiesUpdatedAt || null,
    },
    usage: account.usage
      ? {
          ...account.usage,
          windows: Object.entries(account.usage.windows || {}).map(([key, value]) => ({
            key,
            ...value,
          })),
        }
      : null,
    cache: account.cachePerformance || null,
    stats: {
      requests: account.stats?.requests || 0,
      success: account.stats?.success || 0,
      errors: account.stats?.errors || 0,
      lastUsedAt: account.stats?.lastUsedAt || null,
      inputTokens: account.stats?.inputTokens || 0,
      outputTokens: account.stats?.outputTokens || 0,
      cachedTokens: account.stats?.cachedTokens || 0,
      savedTokens: account.stats?.savedTokens || 0,
    },
    cacheReports: account.cacheReports || 0,
  };
}

async function syncAccountModels(account) {
  const provider = accountProvider(account);
  const web = isWebProvider(provider) ? getWebProvider(provider) : null;
  const config =
    provider === 'deepseek'
      ? deepSeekModelConfig()
      : web
        ? await web.modelConfig(account)
        : await fetchModelSelector(account);
  account.modelConfig = config;
  account.modelConfigError = null;
  save();
  return config;
}

function appendWarning(current, note) {
  return current ? `${current} ${note}` : note;
}

function applyBrowserSnapshot(account, snapshot) {
  if (!snapshot) return;
  if (snapshot.cookies && Object.keys(snapshot.cookies).length > 0) {
    account.cookies = { ...(account.cookies || {}), ...snapshot.cookies };
    account.cookiesUpdatedAt = Date.now();
  }
  if (snapshot.userAgent) account.userAgent = snapshot.userAgent;
}

async function refreshCloudflareCookies(account) {
  const snapshot = await refreshAccountCookies(account);
  applyBrowserSnapshot(account, snapshot);
  save();
  return snapshot;
}

setCloudflareRefresher(async (account) => {
  const snapshot = await refreshAccountCookies(account);
  applyBrowserSnapshot(account, snapshot);
  save();
});

const modelSyncs = new Set();

function refreshStaleModelConfigs() {
  const now = Date.now();
  for (const account of state().accounts) {
    if (!account.enabled) continue;
    const provider = accountProvider(account);
    if (provider === 'deepseek') {
      const age = now - Number(account.modelConfig?.fetchedAt || 0);
      if (!account.modelConfig || age > 6 * 60 * 60 * 1000) {
        account.modelConfig = deepSeekModelConfig();
        account.modelConfigError = null;
        save();
      }
      continue;
    }
    if (isWebProvider(provider)) {
      const age = now - Number(account.modelConfig?.fetchedAt || 0);
      if (age < 6 * 60 * 60 * 1000 || modelSyncs.has(account.id)) continue;
      modelSyncs.add(account.id);
      getWebProvider(provider)
        .modelConfig(account)
        .then((config) => {
          account.modelConfig = config;
          account.modelConfigError = null;
          save();
        })
        .catch((error) => {
          account.modelConfigError = error.message;
          save();
        })
        .finally(() => modelSyncs.delete(account.id));
      continue;
    }
    if (!account.orgId) continue;
    const age = now - Number(account.modelConfig?.fetchedAt || 0);
    if (age < 6 * 60 * 60 * 1000) continue;
    if (modelSyncs.has(account.id)) continue;

    modelSyncs.add(account.id);
    fetchModelSelector(account)
      .then((config) => {
        account.modelConfig = config;
        account.modelConfigError = null;
        save();
      })
      .catch((error) => {
        account.modelConfigError = error.message;
        save();
      })
      .finally(() => modelSyncs.delete(account.id));
  }
}

// The same DeepSeek / Z.ai / Qwen / ChatGPT user signing in again (a new
// token, e.g. after "Send & switch") refreshes the existing account instead
// of adding it twice. Claude is left out: one team organization has many users.
function existingSameUser(db, account) {
  const provider = accountProvider(account);
  if (provider === 'claude' || !account.orgId) return null;
  return (
    db.accounts.find(
      (other) => other !== account && accountProvider(other) === provider && other.orgId === account.orgId,
    ) || null
  );
}

function addOrRefreshAccount(db, account, { sessionExpiresAt = null } = {}) {
  const existing = existingSameUser(db, account);
  if (!existing) {
    db.accounts.push(account);
    return { account, refreshed: false };
  }
  existing.sessionKey = account.sessionKey;
  if (account.cookies) existing.cookies = account.cookies;
  if (account.cookiesUpdatedAt) existing.cookiesUpdatedAt = account.cookiesUpdatedAt;
  if (account.userAgent) existing.userAgent = account.userAgent;
  if (account.orgName) existing.orgName = account.orgName;
  if (account.modelConfig) {
    existing.modelConfig = account.modelConfig;
    existing.modelConfigError = account.modelConfigError || null;
  }
  existing.cooldownUntil = null;
  existing.lastError = null;
  existing.lastErrorCode = null;
  existing.lastErrorAt = null;
  existing.enabled = true;
  existing.reloginAt = Date.now();
  startSessionRecord(existing, sessionExpiresAt);
  audit('account.session-refreshed', existing.name);
  return { account: existing, refreshed: true };
}

function buildAccount(options = {}) {
  const provider = normalizeProvider(options.provider);
  return {
    id: newAccountId(),
    provider,
    name:
      String(options.name || '').trim().slice(0, 60) ||
      `${providerSpec(provider).label} account`,
    sessionKey: options.sessionKey,
    sessionStartedAt: Date.now(),
    orgId: options.orgId || null,
    orgName: options.orgName || null,
    enabled: true,
    model: options.model || null,
    createdAt: nowIso(),
    cooldownUntil: null,
    lastError: null,
    lastErrorCode: null,
    lastErrorAt: null,
    stats: {
      requests: 0,
      success: 0,
      errors: 0,
      lastUsedAt: null,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
    },
  };
}

function findAccount(id) {
  const account = state().accounts.find((item) => item.id === id);
  if (!account) {
    throw new RouterError('Account not found.', { status: 404, code: 'account_not_found' });
  }
  return account;
}

function isHeadlessLogin() {
  if (process.env.LOGIN_MODE) {
    return process.env.LOGIN_MODE === 'remote' ? true : process.env.LOGIN_MODE === 'local' ? false : undefined;
  }
  // Docker / container context — the Dockerfile and compose files set these.
  if (process.env.BROWSER_CONTAINER === '1' || process.env.BROWSER_NO_SANDBOX === '1') return true;
  const display = process.env.DISPLAY || '';
  // Virtual display (Xvfb in Docker, or any non-:0 display) → headless.
  if (display && !display.startsWith(':0') && !display.startsWith('/')) return true;
  // Linux with NO display at all (bare-metal VPS, no X session) → headless.
  if (process.platform === 'linux' && !display) return true;
  // :0 on Linux with no desktop session → likely headless; leave undefined so
  // the dashboard can still be overridden with LOGIN_MODE if it's a real desktop.
  if (display === ':0' && process.platform === 'linux' && !process.env.WAYLAND_DISPLAY && !process.env.XDG_SESSION_TYPE) {
    return undefined;
  }
  return false;
}

function getState(req, res) {
  const db = state();
  refreshStaleModelConfigs();

  const accounts = db.accounts.map(accountView);
  const catalog = aggregateModels(db.accounts).filter((model) => model.availableOn > 0);
  const headless = isHeadlessLogin();
  const server = {
    name: 'Zelon Router',
    version: VERSION,
    startedAt: STARTED_AT,
    uptimeSeconds: Math.round(process.uptime()),
    dataFile: paths.dbFile,
    baseUrl: `http://${req.headers.host || 'localhost'}/v1`,
    adminAuth: Boolean(String(process.env.ADMIN_TOKEN || '').trim()),
    remoteLogin: headless === true,
  };

  sendJson(res, 200, {
    accounts,
    keys: db.keys.map((key) => ({
      id: key.id,
      name: key.name,
      prefix: key.prefix,
      createdAt: key.createdAt,
      lastUsedAt: key.lastUsedAt || null,
      requests: key.requests || 0,
      memory: key.memory !== false,
      memoryCount: memoryScopes(keyScope(key.id)).reduce((sum, scope) => sum + listMemories(scope).length, 0),
      limits: keyLimits(key),
      usage: publicKeyUsage(key),
    })),
    settings: { ...db.settings },
    logs: db.logs.slice(0, 120),
    stats: {
      ...db.stats,
      accounts: accounts.length,
      enabled: accounts.filter((account) => account.enabled).length,
      healthy: accounts.filter((account) => account.status === 'healthy').length,
      cooling: accounts.filter(
        (account) =>
          account.status === 'cooldown' ||
          account.status === 'reauth' ||
          account.status === 'access_denied' ||
          account.status === 'unverified',
      ).length,
    },
    models: catalog.length ? catalog : listModelIds(),
    effortOptions: EFFORT_OPTIONS,
    server,
  });
}

async function createDeepSeekAccount(body, db) {
  const token = normalizeDeepSeekToken(body.sessionKey || body.token);
  if (!token || token.length < 16) {
    throw new RouterError(
      'Paste the userToken value from chat.deepseek.com (DevTools → Application → Local Storage → userToken).',
      { status: 400, code: 'invalid_session' },
    );
  }
  if (
    db.accounts.some(
      (account) =>
        accountProvider(account) === 'deepseek' &&
        normalizeDeepSeekToken(account.sessionKey) === token,
    )
  ) {
    throw new RouterError('This DeepSeek token is already connected.', {
      status: 409,
      code: 'duplicate_session',
    });
  }

  const account = buildAccount({
    name: body.name,
    sessionKey: token,
    provider: 'deepseek',
    model: body.model ? String(body.model).trim() : null,
  });

  let warning = null;
  try {
    const info = await verifyDeepSeekAccount(account);
    account.orgId = `ds_${info.id}`;
    account.orgName = info.email || info.name;
    if (!body.name && info.name) account.name = String(info.name).slice(0, 60);
  } catch (error) {
    if (!body.skipVerify) throw error;
    warning = error.message;
    account.lastError = truncate(error.message, 400);
    account.lastErrorCode = error.code || 'upstream';
    account.lastErrorAt = Date.now();
  }

  try {
    await syncAccountModels(account);
  } catch (error) {
    account.modelConfigError = error.message;
    warning = appendWarning(warning, `Models not synced: ${error.message}`);
  }

  const added = addOrRefreshAccount(db, account);
  save();
  if (added.refreshed) warning = appendWarning(warning, `Already connected as "${added.account.name}" — its session was updated instead of adding a duplicate.`);
  else audit('account.add', `${account.name} (DeepSeek)`);

  return { account: added.account, warning, token };
}

async function createWebAccount(body, db) {
  const provider = normalizeProvider(body.provider);
  const adapter = getWebProvider(provider);
  if (!adapter) {
    throw new RouterError(`Unknown provider "${provider}".`, { status: 400, code: 'bad_provider' });
  }
  const credential = adapter.normalizeCredential(body.sessionKey || body.token);
  if (!credential || credential.length < 8) {
    throw new RouterError(
      `Paste the ${providerSpec(provider).tokenLabel} for ${providerSpec(provider).label}.`,
      { status: 400, code: 'invalid_session' },
    );
  }
  if (
    db.accounts.some(
      (account) => accountProvider(account) === provider && accountSecret(account) === credential,
    )
  ) {
    throw new RouterError(`This ${providerSpec(provider).label} account is already connected.`, {
      status: 409,
      code: 'duplicate_session',
    });
  }

  const account = buildAccount({
    name: body.name,
    sessionKey: credential,
    provider,
    model: body.model ? String(body.model).trim() : null,
  });
  applyBrowserSnapshot(account, {
    cookies: body.cookies,
    userAgent: body.userAgent,
  });

  let warning = null;
  try {
    const info = await adapter.verify(account);
    account.orgName = info.email || info.name || account.orgName;
    if (!body.name && info.name) account.name = String(info.name).slice(0, 60);
  } catch (error) {
    if (!body.skipVerify) throw error;
    warning = error.message;
    account.lastError = truncate(error.message, 400);
    account.lastErrorCode = error.code || 'upstream';
    account.lastErrorAt = Date.now();
  }

  try {
    await syncAccountModels(account);
  } catch (error) {
    account.modelConfigError = error.message;
    warning = appendWarning(warning, `Models not synced: ${error.message}`);
  }

  const added = addOrRefreshAccount(db, account);
  save();
  if (added.refreshed) warning = appendWarning(warning, `Already connected as "${added.account.name}" — its session was updated instead of adding a duplicate.`);
  else audit('account.add', `${account.name} (${providerSpec(provider).label})`);
  return { account: added.account, warning, credential };
}

async function createAccount(req, res) {
  const body = await readJson(req);
  const db = state();
  const provider = normalizeProvider(body.provider);

  if (provider === 'deepseek') {
    const { account, warning, token } = await createDeepSeekAccount(body, db);
    return sendJson(res, 201, {
      account: accountView(account),
      warning,
      provider: 'deepseek',
      maskedKey: maskSecret(token),
    });
  }

  if (isWebProvider(provider)) {
    const { account, warning, credential } = await createWebAccount(body, db);
    return sendJson(res, 201, {
      account: accountView(account),
      warning,
      provider,
      maskedKey: maskSecret(credential),
    });
  }

  const name = String(body.name || '').trim().slice(0, 60) || 'Claude account';
  const sessionKey = normalizeSessionKey(body.sessionKey);
  if (!sessionKey || sessionKey.length < 16) {
    throw new RouterError(
      'Paste the sessionKey cookie value from claude.ai (it starts with sk-ant-).',
      { status: 400, code: 'invalid_session' },
    );
  }
  if (
    db.accounts.some(
      (account) => normalizeSessionKey(account.sessionKey) === sessionKey,
    )
  ) {
    throw new RouterError('This sessionKey is already connected.', {
      status: 409,
      code: 'duplicate_session',
    });
  }

  const account = buildAccount({
    name,
    sessionKey,
    provider: 'claude',
    orgId: String(body.orgId || '').trim() || null,
    model: body.model ? String(body.model).trim() : null,
  });

  let warning = null;
  if (!account.orgId) {
    try {
      const organizations = await listOrganizations(account);
      const org = pickOrganization(organizations);
      if (!org) {
        throw new RouterError('No Claude organization found for this session.', {
          status: 400,
          code: 'no_org',
        });
      }
      account.orgId = org.uuid;
      account.orgName = org.name;
    } catch (error) {
      if (!body.skipVerify) throw error;
      warning = error.message;
      account.lastError = truncate(error.message, 400);
      account.lastErrorCode = error.code || 'upstream';
      account.lastErrorAt = Date.now();
    }
  }

  try {
    const snapshot = await refreshCloudflareCookies(account);
    if (!snapshot.hasClearance) {
      warning = appendWarning(
        warning,
        'Cloudflare clearance was not captured. Press Test to refresh cookies.',
      );
    }
  } catch (error) {
    warning = appendWarning(
      warning,
      `Browser cookies not refreshed (${error.message}). Press Test to retry.`,
    );
  }

  if (account.orgId) {
    try {
      await syncAccountModels(account);
    } catch (error) {
      account.modelConfigError = error.message;
      warning = appendWarning(warning, `Models not synced: ${error.message}`);
    }
  }

  db.accounts.push(account);
  save();
  audit('account.add', `${name} (${maskSecret(sessionKey).slice(0, 12)}…)`);

  sendJson(res, 201, { account: accountView(account), warning });
}

async function importBrowserAccount(req, res) {
  const body = await readJson(req);
  const db = state();
  const provider = normalizeProvider(body.provider);
  const adapter = isWebProvider(provider) ? getWebProvider(provider) : null;
  const sessionKey =
    provider === 'deepseek'
      ? normalizeDeepSeekToken(body.sessionKey || body.token)
      : adapter
        ? adapter.normalizeCredential(body.sessionKey || body.token)
        : normalizeSessionKey(body.sessionKey);

  if (!sessionKey || sessionKey.length < 8) {
    throw new RouterError(
      `The extension did not provide a valid ${providerSpec(provider).label} credential.`,
      { status: 400, code: 'invalid_session' },
    );
  }
  if (
    db.accounts.some(
      (account) =>
        accountProvider(account) === provider && accountSecret(account) === sessionKey,
    )
  ) {
    throw new RouterError(`This ${providerSpec(provider).label} account is already connected.`, {
      status: 409,
      code: 'duplicate_session',
    });
  }

  const account = buildAccount({
    name: String(body.name || '').trim().slice(0, 60) || `${providerSpec(provider).label} account`,
    sessionKey,
    provider,
  });

  if (body.cookies && typeof body.cookies === 'object') {
    const jar = {};
    let count = 0;
    for (const [name, value] of Object.entries(body.cookies)) {
      if (!name || name === 'sessionKey' || typeof value !== 'string') continue;
      if (value.length > 4096 || count >= 50) continue;
      jar[name] = value;
      count += 1;
    }
    account.cookies = jar;
    account.cookiesUpdatedAt = Date.now();
  }
  if (body.userAgent) {
    account.userAgent = String(body.userAgent).slice(0, 500);
  }

  if (adapter) {
    const info = await adapter.verify(account);
    account.orgName = info.email || info.name || account.orgName;
    if (!body.name && info.name) account.name = String(info.name).slice(0, 60);
  } else if (provider === 'deepseek') {
    const info = await verifyDeepSeekAccount(account);
    account.orgId = `ds_${info.id}`;
    account.orgName = info.email || info.name;
    if (!body.name && info.name) account.name = String(info.name).slice(0, 60);
  } else {
    const organizations = await listOrganizations(account);
    const org = pickOrganization(organizations);
    if (!org) {
      throw new RouterError('No Claude organization found for this session.', {
        status: 400,
        code: 'no_org',
      });
    }

    account.orgId = org.uuid;
    account.orgName = org.name;
    if (!body.name && org.name) account.name = String(org.name).slice(0, 60);
  }

  try {
    await syncAccountModels(account);
  } catch (error) {
    account.modelConfigError = error.message;
  }

  const added = addOrRefreshAccount(db, account);
  save();
  sendJson(res, added.refreshed ? 200 : 201, { account: accountView(added.account), refreshed: added.refreshed });
}

// One-time sign-in details for a browser login, handed over by id so the
// password never travels in a URL. Kept in memory for 10 minutes.
const autofillTickets = new Map();
const AUTOFILL_TTL_MS = 10 * 60_000;

function cleanLoginEmail(value) {
  return String(value ?? '').trim().slice(0, 200);
}
function cleanLoginPassword(value) {
  return String(value ?? '').slice(0, 200);
}

async function createAutofillTicket(req, res) {
  const body = await readJson(req, 8 * 1024);
  const email = cleanLoginEmail(body.email);
  const password = cleanLoginPassword(body.password);
  if (!email && !password) throw new RouterError('Enter an email or a password.', { status: 400, code: 'bad_request' });
  for (const [key, ticket] of autofillTickets) if (ticket.expiresAt < Date.now()) autofillTickets.delete(key);
  const id = `af_${randomHex(12)}`;
  autofillTickets.set(id, { email, password, save: body.save !== false, expiresAt: Date.now() + AUTOFILL_TTL_MS });
  sendJson(res, 201, { id, expiresInSeconds: AUTOFILL_TTL_MS / 1000 });
}

function takeAutofillTicket(id) {
  const ticket = id ? autofillTickets.get(String(id)) : null;
  if (!ticket) return null;
  autofillTickets.delete(String(id));
  return ticket.expiresAt >= Date.now() ? ticket : null;
}

function rememberLogin(account, ticket) {
  if (!ticket?.save) return;
  if (ticket.email) account.loginEmail = ticket.email;
  if (ticket.password) account.loginPassword = ticket.password;
}

async function startBrowserLoginSession(req, res) {
  const body = await readJson(req);
  const db = state();
  const ticket = takeAutofillTicket(body.autofillId);
  // Re-login: sign in again for an existing account and only refresh its
  // session (token / cookies), keeping its settings, stats and chats.
  const relogin = body.accountId ? findAccount(String(body.accountId)) : null;
  const preferredName = relogin ? relogin.name : String(body.name || '').trim().slice(0, 60);
  const provider = relogin ? accountProvider(relogin) : normalizeProvider(body.provider);
  const adapter = isWebProvider(provider) ? getWebProvider(provider) : null;
  const autofill = ticket
    ? { email: ticket.email || relogin?.loginEmail || '', password: ticket.password || relogin?.loginPassword || '' }
    : relogin && (relogin.loginEmail || relogin.loginPassword)
      ? { email: relogin.loginEmail || '', password: relogin.loginPassword || '' }
      : null;

  const login = await startBrowserLogin({
    name: preferredName,
    provider,
    viewport: body.viewport,
    autofill,
    onReady: async ({
      sessionKey: rawSessionKey,
      cookies: browserCookies,
      userAgent,
      sessionExpiresAt,
    }) => {
      const sessionKey =
        adapter
          ? adapter.normalizeCredential(rawSessionKey)
          : provider === 'deepseek'
            ? normalizeDeepSeekToken(rawSessionKey)
            : normalizeSessionKey(rawSessionKey);

      if (relogin) {
        const view = await reloginAccount(relogin, { sessionKey, cookies: browserCookies, userAgent, sessionExpiresAt });
        rememberLogin(relogin, ticket);
        save();
        return view;
      }

      if (
        db.accounts.some(
          (account) =>
            accountProvider(account) === provider && accountSecret(account) === sessionKey,
        )
      ) {
        throw new RouterError(
          `That ${providerLabel(provider)} account is already connected.`,
          { status: 409, code: 'duplicate_session' },
        );
      }

      const account = buildAccount({
        name: preferredName || `${providerSpec(provider).label} account`,
        sessionKey,
        provider,
      });
      applyBrowserSnapshot(account, { cookies: browserCookies, userAgent });

      if (adapter) {
        const info = await adapter.verify(account);
        account.orgName = info.email || info.name || account.orgName;
        if (!preferredName && info.name) {
          account.name = String(info.name).slice(0, 60);
        }
      } else if (provider === 'deepseek') {
        const info = await verifyDeepSeekAccount(account);
        account.orgId = `ds_${info.id}`;
        account.orgName = info.email || info.name;
        if (!preferredName && info.name) {
          account.name = String(info.name).slice(0, 60);
        }
      } else {
        const organizations = await listOrganizations(account);
        const org = pickOrganization(organizations);
        if (!org) {
          throw new RouterError('No Claude organization found for this session.', {
            status: 400,
            code: 'no_org',
          });
        }

        account.orgId = org.uuid;
        account.orgName = org.name;
        if (!preferredName && org.name) {
          account.name = String(org.name).slice(0, 60);
        }
      }

      try {
        await syncAccountModels(account);
      } catch (error) {
        account.modelConfigError = error.message;
      }

      rememberLogin(account, ticket);
      startSessionRecord(account, sessionExpiresAt);
      const added = addOrRefreshAccount(db, account, { sessionExpiresAt });
      if (added.refreshed) rememberLogin(added.account, ticket);
      save();
      return accountView(added.account);
    },
  });

  sendJson(res, 202, { login });
}

// The new session must belong to the same account (same DeepSeek user /
// Claude organization), so a re-login can never swap in a different one.
async function reloginAccount(account, { sessionKey, cookies, userAgent, sessionExpiresAt = null }) {
  const provider = accountProvider(account);
  const probe = buildAccount({ name: account.name, sessionKey, provider });
  applyBrowserSnapshot(probe, { cookies, userAgent });

  let identity = null;
  let label = '';
  const adapter = isWebProvider(provider) ? getWebProvider(provider) : null;
  if (adapter) {
    const info = await adapter.verify(probe);
    identity = probe.orgId || `web_${info.id}`;
    label = info.email || info.name || probe.orgName || '';
  } else if (provider === 'deepseek') {
    const info = await verifyDeepSeekAccount(probe);
    identity = `ds_${info.id}`;
    label = info.email || info.name || '';
  } else {
    const org = pickOrganization(await listOrganizations(probe));
    if (!org) throw new RouterError('No Claude organization found for this session.', { status: 400, code: 'no_org' });
    identity = org.uuid;
    label = org.name || '';
  }
  if (account.orgId && identity !== account.orgId) {
    throw new RouterError(
      `You signed in as a different account${label ? ` (${label})` : ''}. Sign in as ${account.orgName || account.name} to re-login this account.`,
      { status: 409, code: 'wrong_account' },
    );
  }

  account.sessionKey = sessionKey;
  account.cookies = probe.cookies || account.cookies;
  if (probe.cookiesUpdatedAt) account.cookiesUpdatedAt = probe.cookiesUpdatedAt;
  if (probe.userAgent) account.userAgent = probe.userAgent;
  if (!account.orgId) {
    account.orgId = identity;
    account.orgName = label || account.orgName;
  }
  account.cooldownUntil = null;
  account.lastError = null;
  account.lastErrorCode = null;
  account.lastErrorAt = null;
  account.enabled = true;
  account.reloginAt = Date.now();
  startSessionRecord(account, sessionExpiresAt);
  // Claude chats are tied to the old session cookie; start them fresh.
  if (provider === 'claude') account.chatSessions = {};
  try {
    await syncAccountModels(account);
  } catch (error) {
    account.modelConfigError = error.message;
  }
  save();
  audit('account.relogin', account.name);
  return accountView(account);
}

function readBrowserLogin(res, id) {
  const login = getBrowserLogin(id);
  if (!login) {
    throw new RouterError('Login session not found or expired.', {
      status: 404,
      code: 'login_not_found',
    });
  }
  sendJson(res, 200, { login });
}

async function stopBrowserLogin(res, id) {
  const login = await cancelBrowserLogin(id);
  sendJson(res, 200, { login });
}

async function updateAccount(req, res, id) {
  const body = await readJson(req);
  const account = findAccount(id);

  if (typeof body.name === 'string') {
    account.name = body.name.trim().slice(0, 60) || account.name;
  }
  if (typeof body.enabled === 'boolean') account.enabled = body.enabled;
  if ('model' in body) {
    account.model = body.model ? String(body.model).trim() : null;
  }
  if (typeof body.loginEmail === 'string') account.loginEmail = cleanLoginEmail(body.loginEmail) || null;
  if (typeof body.loginPassword === 'string' && body.loginPassword) account.loginPassword = cleanLoginPassword(body.loginPassword);
  if (body.clearPassword === true) delete account.loginPassword;
  save();
  const changed = [];
  if (typeof body.loginEmail === 'string' || body.loginPassword || body.clearPassword) changed.push('saved login');
  if (typeof body.name === 'string') changed.push('name');
  if (typeof body.enabled === 'boolean') changed.push(`enabled=${body.enabled}`);
  if ('model' in body) changed.push('model');
  if (changed.length) audit('account.update', `${account.name}: ${changed.join(', ')}`);
  sendJson(res, 200, { account: accountView(account) });
}

function removeAccount(res, id) {
  const db = state();
  const index = db.accounts.findIndex((account) => account.id === id);
  if (index === -1) {
    throw new RouterError('Account not found.', { status: 404, code: 'account_not_found' });
  }
  db.accounts.splice(index, 1);
  save();
  audit('account.remove', id);
  sendJson(res, 200, { ok: true });
}

async function testAccount(res, id) {
  const account = findAccount(id);
  const provider = accountProvider(account);
  try {
    let warning = null;
    let usageRefreshed = false;

    if (isWebProvider(provider)) {
      const adapter = getWebProvider(provider);
      const info = await adapter.verify(account);
      account.orgName = info.email || info.name || account.orgName;
      resetAccount(account);
      await syncAccountModels(account);
      save();
      return sendJson(res, 200, {
        ok: true,
        provider,
        account: accountView(account),
        warning,
        usageRefreshed,
        organizations: [],
      });
    }

    if (provider === 'deepseek') {
      const info = await verifyDeepSeekAccount(account);
      account.orgId = `ds_${info.id}`;
      account.orgName = info.email || info.name || account.orgName;
      resetAccount(account);
      await syncAccountModels(account);
      save();
      return sendJson(res, 200, {
        ok: true,
        provider,
        account: accountView(account),
        warning,
        usageRefreshed,
        organizations: [],
      });
    }

    try {
      const snapshot = await refreshCloudflareCookies(account);
      if (!snapshot.hasClearance) {
        warning = 'Cloudflare clearance was not captured; requests may be rate limited.';
      }
    } catch (error) {
      warning = `Browser cookie refresh failed: ${error.message}`;
    }

    const organizations = await listOrganizations(account);
    const org = pickOrganization(organizations);
    if (!org) {
      throw new RouterError('No Claude organization found for this session.', {
        status: 400,
        code: 'no_org',
      });
    }
    account.orgId = org.uuid;
    account.orgName = org.name;
    resetAccount(account);

    try {
      await syncAccountModels(account);
    } catch (error) {
      account.modelConfigError = error.message;
      warning = appendWarning(warning, `Models not synced: ${error.message}`);
      save();
    }

    // Send a tiny one-word prompt so Claude's 5-hour / 7-day limit windows
    // are captured without the user having to manually send a message.
    try {
      await refreshAccountUsage(account);
      usageRefreshed = true;
    } catch (error) {
      warning = appendWarning(warning, `Usage ping failed (${error.message}); meters may be stale.`);
    }

    save();
    sendJson(res, 200, {
      ok: true,
      provider,
      account: accountView(account),
      warning,
      usageRefreshed,
      organizations: organizations.map((item) => ({
        id: item.uuid,
        name: item.name,
        capabilities: item.capabilities,
      })),
    });
  } catch (error) {
    markFailure(account, error, { source: 'dashboard', model: 'session test' });
    throw error;
  }
}

async function syncAllModels(res) {
  const db = state();
  const accounts = db.accounts.filter(
    (account) =>
      account.enabled &&
      (accountProvider(account) === 'deepseek' ||
        isWebProvider(accountProvider(account)) ||
        account.orgId),
  );

  const results = await Promise.all(
    accounts.map(async (account) => {
      if (modelSyncs.has(account.id)) {
        return { id: account.id, name: account.name, ok: true, skipped: true };
      }
      modelSyncs.add(account.id);
      try {
        const config = await syncAccountModels(account);
        return {
          id: account.id,
          name: account.name,
          ok: true,
          models: config.models.length,
        };
      } catch (error) {
        account.modelConfigError = error.message;
        save();
        return { id: account.id, name: account.name, ok: false, error: error.message };
      } finally {
        modelSyncs.delete(account.id);
      }
    }),
  );

  sendJson(res, 200, {
    results,
    models: aggregateModels(db.accounts),
    effortOptions: EFFORT_OPTIONS,
  });
}

function exportAccounts(res, url) {
  const db = state();
  const ids = new Set(
    String(url.searchParams.get('ids') || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const accounts = ids.size
    ? db.accounts.filter((account) => ids.has(account.id))
    : db.accounts;

  const payload = {
    app: 'zelon-router',
    format: 'zelon-router-accounts',
    version: 1,
    exportedAt: new Date().toISOString(),
    accountCount: accounts.length,
    accounts: accounts.map((account) => ({
      provider: accountProvider(account),
      name: account.name,
      sessionKey: account.sessionKey,
      cookies: account.cookies || {},
      userAgent: account.userAgent || null,
      orgId: account.orgId || null,
      orgName: account.orgName || null,
      enabled: Boolean(account.enabled),
      model: account.model || null,
    })),
  };

  const date = new Date().toISOString().slice(0, 10);
  sendJson(res, 200, payload, {
    'content-disposition': `attachment; filename="zelon-router-accounts-${date}.json"`,
  });
}

async function importAccounts(req, res) {
  const body = await readJson(req);
  const rawAccounts = Array.isArray(body)
    ? body
    : Array.isArray(body.accounts)
      ? body.accounts
      : null;

  if (!rawAccounts || rawAccounts.length === 0) {
    throw new RouterError('The import file contains no accounts.', {
      status: 400,
      code: 'bad_import',
    });
  }
  if (rawAccounts.length > 500) {
    throw new RouterError('Import at most 500 accounts at a time.', {
      status: 400,
      code: 'too_many_accounts',
    });
  }

  const db = state();
  const mode = body.mode === 'replace' ? 'replace' : 'merge';
  if (mode === 'replace' && state().accounts.length) await requireDangerConfirm(req, 'replace account pool');
  const verify = body.verify === true;
  const existing = new Set(
    (mode === 'replace' ? [] : db.accounts).map(
      (account) => `${accountProvider(account)}:${accountSecret(account)}`,
    ),
  );
  const imported = [];
  const errors = [];
  let skipped = 0;

  for (const raw of rawAccounts) {
    if (!raw || typeof raw !== 'object') {
      skipped += 1;
      continue;
    }

    const provider = normalizeProvider(raw.provider);
    const adapter = isWebProvider(provider) ? getWebProvider(provider) : null;
    const sessionKey =
      provider === 'deepseek'
        ? normalizeDeepSeekToken(raw.sessionKey || raw.token)
        : adapter
          ? adapter.normalizeCredential(raw.sessionKey || raw.token)
          : normalizeSessionKey(raw.sessionKey);
    const minimum = adapter ? 8 : 16;
    if (!sessionKey || sessionKey.length < minimum) {
      errors.push(
        `"${raw.name || 'Unnamed'}": invalid ${providerSpec(provider).tokenLabel}`,
      );
      skipped += 1;
      continue;
    }
    const identity = `${provider}:${sessionKey}`;
    if (existing.has(identity)) {
      skipped += 1;
      continue;
    }

    const account = buildAccount({
      provider,
      name: String(raw.name || '').trim().slice(0, 60) || 'Imported account',
      sessionKey,
      orgId: String(raw.orgId || '').trim() || null,
      orgName: String(raw.orgName || '').trim() || null,
      model: raw.model ? String(raw.model) : null,
    });
    account.enabled = raw.enabled !== false;

    if (raw.cookies && typeof raw.cookies === 'object') {
      const jar = {};
      let count = 0;
      for (const [name, value] of Object.entries(raw.cookies)) {
        if (!name || name === 'sessionKey' || typeof value !== 'string') continue;
        if (value.length > 4096 || count >= 50) continue;
        jar[name] = value;
        count += 1;
      }
      account.cookies = jar;
      account.cookiesUpdatedAt = Date.now();
    }
    if (raw.userAgent) account.userAgent = String(raw.userAgent).slice(0, 500);

    try {
      if (verify) {
        const adapter = isWebProvider(provider) ? getWebProvider(provider) : null;
        if (adapter) {
          const info = await adapter.verify(account);
          account.orgName = info.email || info.name || account.orgName;
        } else if (provider === 'deepseek') {
          const info = await verifyDeepSeekAccount(account);
          account.orgId = `ds_${info.id}`;
          account.orgName = info.email || info.name || account.orgName;
        } else if (!account.orgId) {
          const organizations = await listOrganizations(account);
          const org = pickOrganization(organizations);
          if (!org) throw new Error('No Claude organization found');
          account.orgId = org.uuid;
          account.orgName = org.name;
        }
        await syncAccountModels(account);
      }
    } catch (error) {
      if (verify) {
        errors.push(`"${account.name}": ${error.message}`);
        skipped += 1;
        continue;
      }
      account.modelConfigError = error.message;
    }

    imported.push(account);
    existing.add(identity);
  }

  if (imported.length === 0) {
    throw new RouterError(
      errors.length
        ? `No accounts imported. ${errors.slice(0, 3).join(' · ')}`
        : 'All accounts already exist.',
      { status: 400, code: 'nothing_imported' },
    );
  }

  if (mode === 'replace') {
    db.accounts.length = 0;
  }
  db.accounts.push(...imported);
  save();
  audit('accounts.import', `${mode}: ${imported.length} added, ${skipped} skipped`);

  sendJson(res, 200, {
    ok: true,
    mode,
    imported: imported.length,
    skipped,
    errors: errors.slice(0, 20),
    accountCount: db.accounts.length,
  });
}

function createKey(req, res) {
  return readJson(req).then((body) => {
    const db = state();
    const name = String(body.name || '').trim().slice(0, 60) || 'Default key';
    const secret = `sk-zr-${randomHex(24)}`;
    const key = {
      id: newKeyId(),
      name,
      prefix: `${secret.slice(0, 14)}…`,
      hash: sha256(secret),
      createdAt: nowIso(),
      lastUsedAt: null,
      requests: 0,
    };
    db.keys.push(key);
    save();
    sendJson(res, 201, {
      key: {
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        createdAt: key.createdAt,
        requests: 0,
      },
      secret,
    });
  });
}

async function updateKey(req, res, id) {
  const body = await readJson(req, 16 * 1024);
  const key = state().keys.find((item) => item.id === id);
  if (!key) throw new RouterError('API key not found.', { status: 404, code: 'key_not_found' });
  if (body.limits && typeof body.limits === 'object') key.limits = sanitizeKeyLimits(body.limits);
  if (typeof body.name === 'string' && body.name.trim()) key.name = body.name.trim().slice(0, 60);
  save();
  sendJson(res, 200, { ok: true, limits: keyLimits(key), usage: publicKeyUsage(key) });
}

function removeKey(res, id) {
  const db = state();
  const index = db.keys.findIndex((key) => key.id === id);
  if (index === -1) {
    throw new RouterError('API key not found.', { status: 404, code: 'key_not_found' });
  }
  db.keys.splice(index, 1);
  // A revoked key takes its memory and remembered conversations with it.
  clearMemories(keyScope(id));
  clearConversationsForScope(keyScope(id));
  save();
  sendJson(res, 200, { ok: true });
}

async function updateSettings(req, res) {
  const body = await readJson(req);
  const settings = state().settings;

  if (['round_robin', 'random', 'least_used'].includes(body.strategy)) {
    settings.strategy = body.strategy;
  }
  if (body.cooldownMinutes !== undefined) {
    settings.cooldownMinutes = clamp(body.cooldownMinutes, 1, 1440, 60);
  }
  if (body.defaultModel !== undefined && String(body.defaultModel).trim()) {
    settings.defaultModel = String(body.defaultModel).trim();
  }
  if (body.defaultEffort !== undefined) {
    const effort = String(body.defaultEffort).trim().toLowerCase();
    if (
      effort === 'auto' ||
      EFFORT_OPTIONS.some((option) => option.id === effort) ||
      effort === 'extra'
    ) {
      settings.defaultEffort = effort;
    }
  }
  if (typeof body.reuseConversations === 'boolean') {
    settings.reuseConversations = body.reuseConversations;
  }
  if (typeof body.deleteConversations === 'boolean') {
    settings.deleteConversations = body.deleteConversations;
  }
  if (body.requestTimeoutSeconds !== undefined) {
    settings.requestTimeoutSeconds = clamp(body.requestTimeoutSeconds, 30, 600, 180);
  }
  if (typeof body.compactChats === 'boolean') settings.compactChats = body.compactChats;
  if (body.compactThreshold !== undefined) settings.compactThreshold = clamp(body.compactThreshold, 8000, 200000, 24000);
  if (body.compactKeep !== undefined) settings.compactKeep = clamp(body.compactKeep, 2, 20, 6);
  if (typeof body.smartFallback === 'boolean') {
    settings.smartFallback = body.smartFallback;
  }
  if (Array.isArray(body.combos)) {
    const next = sanitizeCombos(body.combos);
    const removed = (settings.combos || []).some((combo) => !next.some((item) => item.id === combo.id));
    if (removed) await requireDangerConfirm(req, 'remove combos via settings');
    settings.combos = next;
  }

  save();
  sendJson(res, 200, { settings: { ...settings } });
}

// ---- combos (one at a time; deleting needs the password, see handleApi) ----
async function saveCombo(req, res, id) {
  const body = await readJson(req, 64 * 1024);
  const settings = state().settings;
  const combos = Array.isArray(settings.combos) ? [...settings.combos] : [];
  const [clean] = sanitizeCombos([{ ...body, id: body.name || id }]);
  if (!clean) {
    throw new RouterError('A combo needs a name and at least one model.', { status: 400, code: 'bad_request' });
  }
  const index = id ? combos.findIndex((combo) => combo.id === id) : -1;
  if (id && index < 0) throw new RouterError('Combo not found.', { status: 404, code: 'not_found' });
  const clash = combos.findIndex((combo) => combo.id === clean.id);
  if (clash >= 0 && clash !== index) {
    throw new RouterError(`A combo named "${combos[clash].name}" already exists.`, { status: 409, code: 'duplicate' });
  }
  if (index >= 0) combos[index] = clean;
  else {
    if (combos.length >= 20) throw new RouterError('You can have up to 20 combos.', { status: 400, code: 'limit' });
    combos.push(clean);
  }
  settings.combos = combos;
  save();
  sendJson(res, 200, { combo: clean, combos });
}

function deleteCombo(res, id) {
  const settings = state().settings;
  const combos = Array.isArray(settings.combos) ? settings.combos : [];
  const index = combos.findIndex((combo) => combo.id === id);
  if (index < 0) throw new RouterError('Combo not found.', { status: 404, code: 'not_found' });
  combos.splice(index, 1);
  save();
  sendJson(res, 200, { ok: true, combos });
}

export async function handleApi(req, res, url) {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  try {
    // Every delete/clear needs the admin password again (checked here, on the server).
    // Cancelling a running browser sign-in is not destructive.
    if (method === 'DELETE' && !pathname.startsWith('/api/login/browser/')) {
      await requireDangerConfirm(req, `${method} ${pathname}`);
    }

    if (pathname === '/api/state' && method === 'GET') return getState(req, res);
    if (pathname === '/api/accounts' && method === 'POST') return createAccount(req, res);
    if (pathname === '/api/accounts/export' && method === 'GET') {
      return exportAccounts(res, url);
    }
    if (pathname === '/api/accounts/import' && method === 'POST') {
      return await importAccounts(req, res);
    }
    if (pathname === '/api/accounts/import-browser' && method === 'POST') {
      return importBrowserAccount(req, res);
    }
    if (pathname === '/api/login/browser' && method === 'POST') {
      return startBrowserLoginSession(req, res);
    }
    if (pathname === '/api/login/autofill' && method === 'POST') {
      return await createAutofillTicket(req, res);
    }
    if (pathname === '/api/models/sync' && method === 'POST') {
      return syncAllModels(res);
    }
    if (pathname === '/api/keys' && method === 'POST') return createKey(req, res);
    if (pathname === '/api/settings' && method === 'PUT') return await updateSettings(req, res);
    if (pathname === '/api/combos' && method === 'POST') return await saveCombo(req, res, null);
    const comboMatch = pathname.match(/^\/api\/combos\/([^/]+)$/);
    if (comboMatch && method === 'PUT') return await saveCombo(req, res, decodeURIComponent(comboMatch[1]));
    if (comboMatch && method === 'DELETE') return deleteCombo(res, decodeURIComponent(comboMatch[1]));
    if (pathname === '/api/logs' && method === 'DELETE') {
      clearLogs();
      return sendJson(res, 200, { ok: true });
    }

    const testMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/test$/);
    if (testMatch && method === 'POST') return testAccount(res, decodeURIComponent(testMatch[1]));

    const accountMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);
    if (accountMatch) {
      const id = decodeURIComponent(accountMatch[1]);
      if (method === 'PATCH') return updateAccount(req, res, id);
      if (method === 'DELETE') return removeAccount(res, id);
    }

    const keyMemMatch = pathname.match(/^\/api\/keys\/([^/]+)\/((?:memory|history)(?:\/[^/]+)?)$/);
    if (keyMemMatch) {
      return await handleKeyMemoryAdmin(req, res, decodeURIComponent(keyMemMatch[1]), keyMemMatch[2]);
    }

    const keyMatch = pathname.match(/^\/api\/keys\/([^/]+)$/);
    if (keyMatch && method === 'DELETE') {
      return removeKey(res, decodeURIComponent(keyMatch[1]));
    }
    if (keyMatch && method === 'PATCH') {
      return await updateKey(req, res, decodeURIComponent(keyMatch[1]));
    }

    const loginMatch = pathname.match(/^\/api\/login\/browser\/([^/]+)$/);
    if (loginMatch) {
      const id = decodeURIComponent(loginMatch[1]);
      if (method === 'GET') return readBrowserLogin(res, id);
      if (method === 'DELETE') return stopBrowserLogin(res, id);
    }

    sendJson(res, 404, {
      error: { message: 'Unknown admin endpoint.', code: 'not_found' },
    });
  } catch (error) {
    sendError(res, error);
  }
}

export function checkApiKey(req) {
  const db = state();
  if (db.keys.length === 0) {
    if (process.env.ADMIN_TOKEN?.trim()) {
      return { ok: false, status: 401, message: 'Create a client API key in the dashboard first.' };
    }
    return { ok: true, key: null };
  }

  const header = req.headers.authorization || '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const token = bearer || String(req.headers['x-api-key'] || '').trim();

  if (!token) {
    return {
      ok: false,
      status: 401,
      message: 'Missing API key. Send Authorization: Bearer <key>.',
    };
  }

  const hash = sha256(token);
  const key = db.keys.find((item) => item.hash === hash);
  if (!key) {
    return { ok: false, status: 401, message: 'Invalid API key.' };
  }
  return { ok: true, key };
}

// ---- per-API-key sliding-window rate limit (in-memory, no config needed) ----
const keyRateLimits = new Map(); // keyId -> { tokens: number, updatedAt: number }
const KEY_RATE_WINDOW_MS = 60_000;
const KEY_RATE_MAX = 60; // 60 completions / minute / key

export function checkKeyRateLimit(keyId) {
  if (!keyId) return { allowed: true };
  const now = Date.now();
  let entry = keyRateLimits.get(keyId);
  if (!entry || now - entry.updatedAt >= KEY_RATE_WINDOW_MS) {
    entry = { tokens: 0, updatedAt: now };
    keyRateLimits.set(keyId, entry);
  }
  entry.tokens += 1;
  if (entry.tokens > KEY_RATE_MAX) {
    const retryAfter = Math.ceil((entry.updatedAt + KEY_RATE_WINDOW_MS - now) / 1000);
    return { allowed: false, retryAfter };
  }
  return { allowed: true };
}

// periodic cleanup of stale entries
setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of keyRateLimits) {
    if (now - entry.updatedAt > KEY_RATE_WINDOW_MS * 2) keyRateLimits.delete(id);
  }
}, 5 * 60_000).unref();

function openAiError(error) {
  return {
    error: {
      message: error?.message || 'Unexpected router error',
      type: 'router_error',
      code: error?.code || 'upstream_error',
      status: error?.status || 502,
    },
  };
}

export async function handleChatCompletions(req, res) {
  const auth = checkApiKey(req);
  if (!auth.ok) {
    const keyName = auth.key?.name || String(req.headers['x-api-key'] || '').slice(0, 12);
    recordSecurityEvent({
      type: 'api_key_rejected',
      status: auth.status,
      key: keyName,
      ip: req.socket?.remoteAddress || '',
    });
    return sendJson(res, auth.status, openAiError(
      new RouterError(auth.message, { status: auth.status, code: 'invalid_api_key' }),
    ));
  }

  const rate = checkKeyRateLimit(auth.key?.id);
  if (!rate.allowed) {
    res.setHeader('retry-after', String(rate.retryAfter));
    return sendJson(res, 429, openAiError(
      new RouterError('Per-key rate limit exceeded. Slow down or upgrade.', {
        status: 429,
        code: 'rate_limit',
      }),
    ));
  }

  const body = await readJson(req, 128 * 1024 * 1024);
  const messages = Array.isArray(body.messages) ? [...body.messages] : null;
  if (!messages || messages.length === 0) {
    throw new RouterError('"messages" must be a non-empty array.', {
      status: 400,
      code: 'bad_request',
    });
  }

  // Conversation id (one chat) and end-user id (one person) are separate:
  // "user" no longer merges all of a person's chats into one conversation.
  const sessionId = String(
    req.headers['x-session-id'] ||
      req.headers['x-conversation-id'] ||
      body.session_id ||
      body.conversation_id ||
      body.metadata?.session_id ||
      body.metadata?.conversation_id ||
      '',
  ).trim().slice(0, 200);
  const userId = cleanUserId(req.headers['x-user-id'] || body.user || body.metadata?.user_id || '');
  const scope = userScope(auth.key?.id, userId);

  // Per-key daily limit and allowed models (throws 429/403).
  const limit = enforceKeyLimits(auth.key, body.model, state().settings);

  // Saved memory for this key/user: notes from "remember", /v1/memory or the
  // dashboard are added as a system note (only this caller's notes).
  rememberFromBody(auth.key?.id, userId, body);
  if (memoryWanted(auth.key, body, req.headers)) {
    const memoryMessage = memorySystemMessage(memoriesFor(auth.key?.id, userId));
    if (memoryMessage) messages.unshift(memoryMessage);
  }

  // Tools / tool history -> text protocol the web models follow.
  const agent = prepareOpenAiRequest(body, messages);

  const db = state();
  db.stats.totalRequests += 1;
  if (auth.key) {
    auth.key.requests = (auth.key.requests || 0) + 1;
    auth.key.lastUsedAt = Date.now();
  }
  save();

  const controller = new AbortController();
  const deadline = requestDeadline(controller, db.settings.requestTimeoutSeconds);
  const logBase = { path: 'chat', key: auth.key?.name, model: body.model, stream: body.stream === true, tools: agent?.specs?.length || 0 };

  let finished = false;
  res.on('close', () => {
    if (!finished) {
      logRequestLine({ ...logBase, result: 'client_closed', after: `${((Date.now() - deadline.startedAt) / 1000).toFixed(1)}s` });
      controller.abort(new Error('Client disconnected.'));
    }
  });

  try {
    const common = { agent, model: limit.model, allowedModels: limit.allowedModels, key: auth.key, onActivity: deadline.touch };
    if (body.stream === true) {
      await streamChatCompletion({
        ...common,
        res,
        body,
        messages: agent.messages,
        controller,
        includeUsage: Boolean(body.stream_options?.include_usage),
        effort: body.effort ?? body.reasoning_effort ?? body.metadata?.effort,
        sessionId,
        clientId: auth.key?.id,
        scope,
      });
    } else {
      await jsonChatCompletion({
        ...common,
        res,
        body,
        messages: agent.messages,
        controller,
        effort: body.effort ?? body.reasoning_effort ?? body.metadata?.effort,
        sessionId,
        clientId: auth.key?.id,
        scope,
      });
    }
    logRequestLine({ ...logBase, result: 'ok', took: `${((Date.now() - deadline.startedAt) / 1000).toFixed(1)}s` });
  } catch (error) {
    logRequestLine({ ...logBase, result: 'error', code: error?.code, took: `${((Date.now() - deadline.startedAt) / 1000).toFixed(1)}s`, msg: String(controller.signal.reason?.message || error?.message || '') });
    sendError(res, error);
  } finally {
    finished = true;
    deadline.clear();
  }
}

async function streamChatCompletion({
  res,
  body,
  messages,
  controller,
  includeUsage,
  effort,
  sessionId,
  clientId,
  scope,
  agent,
  model,
  allowedModels,
  key,
  onActivity,
}) {
  const id = `chatcmpl-${randomHex(12)}`;
  const created = Math.floor(Date.now() / 1000);
  let meta = null;

  const replyOptions = {
    messages,
    altMessages: agent?.altMessages,
    canonicalize: agent?.toolsActive ? agent.canonicalize : null,
    allowedModels,
    model: model ?? body.model,
    effort,
    sessionId,
    source: 'api',
    clientId,
    scope,
    signal: controller.signal,
    onActivity,
  };
  const generator = generateReply({
    ...replyOptions,
    onStart: (info) => {
      meta = info;
    },
  });

  // Headers wait for the first token (so early errors keep their HTTP
  // status), but at most a few seconds: a model that is thinking, or a long
  // queue, must not look like a dead connection to the client.
  let headersOpen = false;
  let lastSentAt = Date.now();
  let modelName = friendlyModelName(model || body.model || 'auto');
  const send = (payload) => {
    if (!res.writableEnded) {
      res.write(`data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`);
      lastSentAt = Date.now();
    }
  };
  const chunk = (delta, finishReason = null) => ({
    id,
    object: 'chat.completion.chunk',
    created,
    model: modelName,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
  const openStream = () => {
    if (headersOpen) return;
    headersOpen = true;
    if (meta?.model) modelName = friendlyModelName(meta.model);
    res.writeHead(200, {
      ...SSE_HEADERS,
      'x-router-account': encodeURIComponent(meta?.account?.name || ''),
      'x-router-model': modelName,
      'x-router-reused': meta?.reused ? '1' : '0',
      ...(meta?.route ? { 'x-router-route': encodeURIComponent(JSON.stringify(meta.route)) } : {}),
    });
    send(chunk({ role: 'assistant', content: '' }));
  };
  // Heartbeat: an empty content delta every few seconds while nothing else is
  // being sent (model thinking, a tool call being written, a repair).
  const heartbeat = setInterval(() => {
    if (headersOpen && Date.now() - lastSentAt >= 5000) send(chunk({ content: '' }));
  }, 1000);

  let first;
  try {
    const firstPromise = generator.next();
    firstPromise.catch(() => {});
    const early = await Promise.race([
      firstPromise.then((value) => ({ value })),
      new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    if (early) first = early.value;
    else {
      openStream();
      try {
        first = await firstPromise;
      } catch (error) {
        clearInterval(heartbeat);
        send(openAiError(error));
        send('[DONE]');
        res.end();
        return;
      }
    }
  } catch (error) {
    clearInterval(heartbeat);
    await generator.return?.()?.catch?.(() => {});
    throw error;
  }
  if (first.done) {
    clearInterval(heartbeat);
    if (headersOpen) {
      send(openAiError(new RouterError('The account returned an empty response.', { status: 502, code: 'empty' })));
      send('[DONE]');
      res.end();
      return;
    }
    throw new RouterError('The account returned an empty response.', {
      status: 502,
      code: 'empty',
    });
  }
  openStream();

  // With tools, plain text streams live and tool calls are held back until
  // they are complete, then sent as proper tool_calls deltas.
  const parser = agent?.toolsActive ? new ToolCallStream(agent.known) : null;
  const emit = (text) => {
    const out = parser ? parser.push(text) : text;
    if (out) send(chunk({ content: out }));
  };

  let output = first.value;
  emit(first.value);

  try {
    for await (const text of generator) {
      output += text;
      emit(text);
    }
  } catch (error) {
    clearInterval(heartbeat);
    send(openAiError(error));
    send('[DONE]');
    res.end();
    logRequestLine({ path: 'chat', result: 'stream_error', code: error?.code, msg: String(controller.signal.reason?.message || error?.message || '') });
    return;
  }

  let calls = [];
  if (parser) {
    const tail = parser.end();
    calls = tail.calls;
    if (tail.broken) {
      const fixed = await repairToolCalls({ rawOutput: output, reason: tail.reason, head: tail.head, agent, options: replyOptions, completeReply });
      if (fixed) calls = fixed;
      else if (tail.text) send(chunk({ content: tail.text }));
    } else if (tail.text) send(chunk({ content: tail.text }));
  }
  calls.forEach((call, index) => {
    send(chunk({
      tool_calls: [{
        index,
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
      }],
    }));
  });
  clearInterval(heartbeat);
  send(chunk({}, calls.length ? 'tool_calls' : 'stop'));

  const promptTokens = meta?.inputTokens || estimateTokens(buildPrompt(messages));
  const completionTokens = estimateTokens(output);
  recordKeyUsage(key, { inputTokens: promptTokens, outputTokens: completionTokens, savedTokens: meta?.savedTokens || 0, toolCalls: calls.length });
  if (includeUsage) {
    send({
      id,
      object: 'chat.completion.chunk',
      created,
      model: modelName,
      choices: [],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    });
  }
  send('[DONE]');
  res.end();
}

async function jsonChatCompletion({
  res,
  body,
  messages,
  controller,
  effort,
  sessionId,
  clientId,
  scope,
  agent,
  model,
  allowedModels,
  key,
  onActivity,
}) {
  const replyOptions = {
    messages,
    altMessages: agent?.altMessages,
    canonicalize: agent?.toolsActive ? agent.canonicalize : null,
    allowedModels,
    model: model ?? body.model,
    effort,
    sessionId,
    source: 'api',
    clientId,
    scope,
    signal: controller.signal,
    onActivity,
  };
  const result = await completeReply(replyOptions);

  let message = { role: 'assistant', content: result.output };
  let finishReason = 'stop';
  if (agent?.toolsActive) {
    const parsed = parseToolCalls(result.output, agent.known);
    if (parsed.broken) {
      const fixed = await repairToolCalls({ rawOutput: result.output, reason: parsed.reason, head: parsed.head, agent, options: replyOptions, completeReply });
      if (fixed) {
        parsed.calls = fixed;
        parsed.text = parsed.head;
      }
    }
    if (!parsed.calls.length && parsed.broken) message.content = parsed.text;
    if (parsed.calls.length) {
      message = {
        role: 'assistant',
        content: parsed.text || null,
        tool_calls: parsed.calls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
        })),
      };
      finishReason = 'tool_calls';
    }
  }
  recordKeyUsage(key, {
    inputTokens: result.usage.prompt_tokens,
    outputTokens: result.usage.completion_tokens,
    savedTokens: result.savedTokens || 0,
    toolCalls: message.tool_calls?.length || 0,
  });

  sendJson(
    res,
    200,
    {
      id: `chatcmpl-${randomHex(12)}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: result.model,
      choices: [{ index: 0, message, finish_reason: finishReason }],
      usage: result.usage,
    },
    {
      'x-router-account': encodeURIComponent(result.account || ''),
      'x-router-reused': result.reused ? '1' : '0',
      ...(result.route ? { 'x-router-route': encodeURIComponent(JSON.stringify(result.route)) } : {}),
    },
  );
}

// Playground uploads: only file bytes sent in the request are accepted (no
// URLs, so the server never downloads from elsewhere), only safe types, and
// every file gets a fresh random temp name. Nothing is written to disk.
const PLAYGROUND_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'md', 'csv', 'json',
  'js', 'ts', 'py', 'html', 'css', 'xml', 'yaml', 'yml', 'log', 'sql', 'php',
]);
const PLAYGROUND_MAX_FILES = 5;
const PLAYGROUND_MAX_FILE_BYTES = 10 * 1024 * 1024;
const PLAYGROUND_MAX_TOTAL_BYTES = 25 * 1024 * 1024;

function contentMatchesExtension(head, ext) {
  const starts = (...bytes) => bytes.every((byte, index) => head[index] === byte);
  switch (ext) {
    case 'png': return starts(0x89, 0x50, 0x4e, 0x47);
    case 'jpg':
    case 'jpeg': return starts(0xff, 0xd8, 0xff);
    case 'gif': return head.subarray(0, 4).toString('ascii') === 'GIF8';
    case 'webp': return head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'pdf': return head.subarray(0, 5).toString('ascii') === '%PDF-';
    default: {
      // Text-like files: no NUL bytes in the first part.
      if (!head.length) return false;
      return !head.includes(0);
    }
  }
}

function sanitizePlaygroundMessages(rawMessages) {
  let count = 0;
  let total = 0;
  const messages = [];
  for (const raw of rawMessages) {
    if (!raw || typeof raw !== 'object') continue;
    const role = raw.role === 'assistant' ? 'assistant' : raw.role === 'system' ? 'system' : 'user';
    let content = raw.content;
    if (Array.isArray(content)) {
      content = content
        .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n');
    }
    const message = { role, content: String(content ?? '') };
    if (role === 'user' && Array.isArray(raw.attachments) && raw.attachments.length) {
      message.attachments = [];
      for (const file of raw.attachments) {
        const data = String(file?.data || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
        if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
          throw new RouterError('An attached file could not be read.', { status: 400, code: 'bad_attachment' });
        }
        const bytes = Math.floor((data.length * 3) / 4);
        const ext = String(file?.name || '').split('.').pop().toLowerCase();
        if (!PLAYGROUND_EXTENSIONS.has(ext)) {
          throw new RouterError(`File type .${ext || '?'} is not allowed.`, { status: 400, code: 'bad_attachment' });
        }
        if (!contentMatchesExtension(Buffer.from(data.slice(0, 8192), 'base64'), ext)) {
          throw new RouterError(`The file does not look like a real .${ext} file.`, { status: 400, code: 'bad_attachment' });
        }
        count += 1;
        total += bytes;
        if (count > PLAYGROUND_MAX_FILES) {
          throw new RouterError(`Attach at most ${PLAYGROUND_MAX_FILES} files per chat.`, { status: 413, code: 'attachment_too_large' });
        }
        if (bytes > PLAYGROUND_MAX_FILE_BYTES || total > PLAYGROUND_MAX_TOTAL_BYTES) {
          throw new RouterError('Attachments are too large (10 MB per file, 25 MB in total).', { status: 413, code: 'attachment_too_large' });
        }
        message.attachments.push({
          name: `upload-${crypto.randomBytes(6).toString('hex')}.${ext === 'jpeg' ? 'jpg' : ext}`,
          data,
          mime: '',
        });
      }
    }
    messages.push(message);
  }
  return messages;
}

export async function handlePlayground(req, res) {
  const body = await readJson(req, 40 * 1024 * 1024);
  const messages = sanitizePlaygroundMessages(Array.isArray(body.messages) ? body.messages : []);

  if (body.system && String(body.system).trim()) {
    messages.unshift({ role: 'system', content: String(body.system) });
  }
  if (messages.length === 0) {
    throw new RouterError('Send at least one message.', {
      status: 400,
      code: 'bad_request',
    });
  }

  const controller = new AbortController();
  const deadline = requestDeadline(controller, state().settings.requestTimeoutSeconds, 'Playground request');

  let finished = false;
  res.on('close', () => {
    if (!finished) controller.abort(new Error('Client disconnected.'));
  });

  let meta = null;
  const generator = generateReply({
    messages,
    model: body.model,
    effort: body.effort ?? body.reasoning_effort,
    sessionId: body.sessionId || body.session_id,
    source: 'playground',
    scope: 'playground',
    signal: controller.signal,
    onActivity: deadline.touch,
    onStart: (info) => {
      meta = info;
    },
  });

  try {
    let first;
    try {
      first = await generator.next();
    } catch (error) {
      await generator.return?.()?.catch?.(() => {});
      return sendJson(res, error.status || 502, {
        error: {
          message: error.message,
          code: error.code || 'upstream',
        },
      });
    }
    if (first.done) {
      return sendJson(res, 502, {
        error: { message: 'The account returned an empty response.', code: 'empty' },
      });
    }

    res.writeHead(200, {
      ...SSE_HEADERS,
      'x-router-account': encodeURIComponent(meta?.account?.name || ''),
    });

    writeSse(res, {
      type: 'meta',
      account: meta?.account?.name || null,
      accountId: meta?.account?.id || null,
      model: friendlyModelName(meta?.model),
      effort: meta?.effort || null,
      thinkingMode: meta?.thinkingMode || null,
      reused: Boolean(meta?.reused),
      compacted: Boolean(meta?.compacted),
      route: meta?.route || null,
    });
    writeSse(res, { type: 'delta', text: first.value });

    try {
      for await (const text of generator) {
        writeSse(res, { type: 'delta', text });
      }
    } catch (error) {
      writeSse(res, {
        type: 'error',
        message: error.message || 'Upstream error',
        code: error.code || 'upstream',
      });
    }

    writeSse(res, { type: 'done' });
    res.end();
  } finally {
    finished = true;
    deadline.clear();
  }
}
