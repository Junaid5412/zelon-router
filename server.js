import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { checkApiKey, handleApi, handleChatCompletions, handlePlayground } from './lib/api.js';
import {
  getLoginFrame,
  sendLoginInput,
  shutdownBrowserLogins,
} from './lib/browser-login.js';
import { addBlockedIp, flush, getBlockedIps, initStore, paths, removeBlockedIp, state } from './lib/store.js';
import { publicModelList } from './lib/models.js';
import { handleMemoryApi } from './lib/memory.js';
import { requireDangerConfirm } from './lib/confirm.js';
import { handleAnthropicMessages } from './lib/anthropic.js';
import { VERSION, RouterError } from './lib/util.js';
import {
  ADMIN_COOKIE,
  clearSessionCookie,
  createSession,
  destroySession,
  parseCookies,
  safeEqual,
  sessionCookie,
  verifySession,
} from './lib/auth.js';
import { CORS_HEADERS, readJson, sendError, sendJson } from './lib/http.js';
import {
  clientIp,
  encryptionInfo,
  getSecurityEvents,
  ipIsBlocked,
  isIpAllowed,
  parseAllowlist,
  recordSecurityEvent,
} from './lib/security.js';

const NODE_MAJOR = Number(process.versions.node.split('.')[0]);
if (NODE_MAJOR < 22) {
  console.error(
    `\nNode.js 22 or newer is required (found ${process.versions.node}).\nDownload it from https://nodejs.org and try again.\n`,
  );
  process.exit(1);
}

const PORT = Number(process.env.PORT || 9099);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || '').trim();
const DISPLAY_HOST = HOST === '0.0.0.0' ? 'localhost' : HOST;

// Security hardening (all optional, env-driven).
const TRUST_PROXY = String(process.env.TRUST_PROXY || '').trim() === '1';
const CLIENT_IP_HEADER = String(process.env.CLIENT_IP_HEADER || 'x-forwarded-for');
const ADMIN_IP_ALLOWLIST = parseAllowlist(process.env.ADMIN_IP_ALLOWLIST);
const isPublic = !new Set(['127.0.0.1', 'localhost', '[::1]', '::1']).has(HOST);

const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const placeholderTokens = new Set(['change-me', 'replace-with-a-long-random-token']);
if ((!localHosts.has(HOST) && !ADMIN_TOKEN) || placeholderTokens.has(ADMIN_TOKEN)) {
  console.error('Set ADMIN_TOKEN to a private value before starting a network listener or using Docker.');
  process.exit(1);
}
// A public listener should use a reasonably strong password. The hard floor is
// configurable (ADMIN_TOKEN_MIN_LENGTH, default 8) so a short password is fine
// when you accept the risk; anything shorter is rejected. Tokens that are
// present but under 32 chars log a warning (not a fatal error) recommending a
// longer secret, without blocking startup.
const MIN_TOKEN_LEN = Number(process.env.ADMIN_TOKEN_MIN_LENGTH || 8);
if (isPublic && ADMIN_TOKEN && ADMIN_TOKEN.length < MIN_TOKEN_LEN) {
  console.error(`ADMIN_TOKEN is too short (${ADMIN_TOKEN.length} chars). Minimum is ${MIN_TOKEN_LEN} on a public host — use a longer password or set ADMIN_TOKEN_MIN_LENGTH to lower this floor.`);
  process.exit(1);
}
if (isPublic && ADMIN_TOKEN && ADMIN_TOKEN.length < 32) {
  console.warn(`[security] ADMIN_TOKEN is only ${ADMIN_TOKEN.length} chars. 64 random hex is strongly recommended for a public host.`);
}

if (isPublic && !TRUST_PROXY) {
  console.warn('[security] TRUST_PROXY is not set. Behind Traefik/Nginx/Caddy set TRUST_PROXY=1 so login limits and IP blocks see the real client IP.');
}

initStore();

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/navigation.js', { file: 'navigation.js', type: 'text/javascript; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/favicon.svg', { file: 'favicon.svg', type: 'image/svg+xml' }],
  [
    '/remote-login.html',
    { file: 'remote-login.html', type: 'text/html; charset=utf-8' },
  ],
  [
    '/remote-login.js',
    { file: 'remote-login.js', type: 'text/javascript; charset=utf-8' },
  ],
  [
    '/zelon-capture-extension.zip',
    { file: 'zelon-capture-extension.zip', type: 'application/zip' },
  ],
]);

const staticCache = new Map();
function loadStaticBody(route) {
  const entry = STATIC_FILES.get(route);
  if (!entry) return null;
  try {
    const filePath = path.join(paths.publicDir, entry.file);
    const stat = fs.statSync(filePath);
    return {
      ...entry,
      body: fs.readFileSync(filePath),
      mtimeMs: stat.mtimeMs,
    };
  } catch (error) {
    console.warn(`[static] Missing ${entry.file}: ${error.message}`);
    return null;
  }
}
for (const route of STATIC_FILES.keys()) {
  staticCache.set(route, loadStaticBody(route) || { ...STATIC_FILES.get(route), body: Buffer.alloc(0) });
}

function isSecureRequest(req) {
  if (req.socket?.encrypted) return true;
  // Only a trusted reverse proxy may tell us the original scheme.
  return TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
}

function isAdminAuthenticated(req, ip) {
  if (!ADMIN_TOKEN) {
    // No token configured (local dev only); still honour an IP allow-list if set.
    if (ADMIN_IP_ALLOWLIST.length && ip) {
      const allowed = isIpAllowed(ip, ADMIN_IP_ALLOWLIST);
      if (!allowed) recordSecurityEvent({ type: 'admin_ip_denied', ip, ua: req.headers['user-agent'] });
      return allowed;
    }
    return true;
  }

  const headerToken = String(req.headers['x-admin-token'] || '');
  const cookieAuth = verifySession(parseCookies(req.headers.cookie)[ADMIN_COOKIE]);
  const tokenAuth = safeEqual(headerToken, ADMIN_TOKEN) || cookieAuth;

  if (ADMIN_IP_ALLOWLIST.length && ip) {
    const allowed = isIpAllowed(ip, ADMIN_IP_ALLOWLIST);
    if (!allowed) {
      recordSecurityEvent({ type: 'admin_ip_denied', ip, ua: req.headers['user-agent'] });
      return false;
    }
    return tokenAuth;
  }
  return tokenAuth;
}

function serveStatic(res, route) {
  let entry = staticCache.get(route);
  if (!entry) return false;
  // mtime-aware: re-read the file only when it changed on disk, so edits to
  // public/ are served live without restarting the server.
  const filePath = path.join(paths.publicDir, STATIC_FILES.get(route)?.file || '');
  try {
    const stat = fs.statSync(filePath);
    if (stat.mtimeMs !== entry.mtimeMs) {
      const fresh = loadStaticBody(route);
      if (fresh) {
        entry = fresh;
        staticCache.set(route, entry);
      }
    }
  } catch {
    // File gone; serve the last known body.
  }

  res.writeHead(200, {
    'content-type': entry.type,
    'content-length': entry.body.length,
    'cache-control': 'no-store',
  });
  res.end(entry.body);
  return true;
}

const loginFailures = new Map();
setInterval(() => {
  for (const [address, failure] of loginFailures) {
    if (failure.until <= Date.now()) loginFailures.delete(address);
  }
}, 60_000).unref();

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (isSecureRequest(req)) {
    res.setHeader('strict-transport-security', 'max-age=63072000; includeSubDomains; preload');
  }

  const realIp = clientIp(req, { trustProxy: TRUST_PROXY, clientIpHeader: CLIENT_IP_HEADER });
  req.zelonIp = realIp;

  // Hard block: a blocked IP/device is rejected before anything else, even when
  // it arrives through a proxy/VPN, because we match the *real* client IP.
  if (ipIsBlocked(realIp, getBlockedIps())) {
    recordSecurityEvent({ type: 'ip_blocked', ip: realIp, path: req.url, ua: req.headers['user-agent'] });
    res.setHeader('x-blocked', '1');
    return sendJson(res, 403, { error: { message: 'This address is blocked on this router.', code: 'ip_blocked' } });
  }

  try {
    const protocol = isSecureRequest(req) ? 'https:' : 'http:';
    const base = new URL(protocol + '//' + req.headers.host);
    const url = new URL(req.url || '/', base);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    if (!ADMIN_TOKEN && !localHosts.has(base.hostname)) {
      return sendJson(res, 403, { error: { message: 'A public hostname requires ADMIN_TOKEN.' } });
    }

    const clientApi = pathname.startsWith('/v1/') && state().keys.length > 0;
    const origin = req.headers.origin;
    // Extension pages with host permission send the configured admin header.
    const extension = ADMIN_TOKEN && /^chrome-extension:\/\/[a-p]{32}$/.test(origin || '') &&
      (method === 'OPTIONS' || safeEqual(req.headers['x-admin-token'], ADMIN_TOKEN));
    if (clientApi || extension) {
      for (const [name, value] of Object.entries(CORS_HEADERS)) res.setHeader(name, value);
    } else if (origin && origin !== base.origin) {
      return sendJson(res, 403, { error: { message: 'Cross-origin requests require a client API key on /v1.' } });
    }
    if (method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    if (pathname === '/v1/models' && method === 'GET') {
      // The model list is for API clients and the signed-in dashboard only.
      const keyAuth = checkApiKey(req);
      if (!keyAuth.ok && !isAdminAuthenticated(req, realIp)) {
        return sendJson(res, keyAuth.status || 401, {
          error: { message: keyAuth.message, type: 'invalid_request_error', code: 'invalid_api_key' },
        });
      }
      return sendJson(res, 200, {
        object: 'list',
        data: publicModelList(state().accounts, state().settings),
      });
    }

    if (pathname === '/v1/chat/completions' && method === 'POST') {
      return await handleChatCompletions(req, res);
    }

    // Anthropic Messages API (Claude Code, Anthropic SDKs).
    if ((pathname === '/v1/messages' || pathname === '/v1/messages/count_tokens') && method === 'POST') {
      return await handleAnthropicMessages(req, res, url);
    }

    // Per-key memory and history (each key only ever sees its own).
    if (pathname === '/v1/memory' || pathname.startsWith('/v1/memory/') || pathname === '/v1/history') {
      const keyAuth = checkApiKey(req);
      if (!keyAuth.ok) {
        return sendJson(res, keyAuth.status || 401, {
          error: { message: keyAuth.message, type: 'invalid_request_error', code: 'invalid_api_key' },
        });
      }
      return await handleMemoryApi(req, res, url, keyAuth);
    }

    if (pathname === '/health' && method === 'GET') {
      // Public health check reveals nothing about the install; details need admin.
      if (!ADMIN_TOKEN || !isAdminAuthenticated(req, realIp)) {
        return sendJson(res, 200, { status: 'ok' });
      }
      const db = state();
      return sendJson(res, 200, {
        status: 'ok',
        version: VERSION,
        accounts: db.accounts.length,
        enabled: db.accounts.filter((account) => account.enabled).length,
        uptimeSeconds: Math.round(process.uptime()),
      });
    }

    if (pathname === '/api/auth-status' && method === 'GET') {
      const authenticated = Boolean(ADMIN_TOKEN) ? isAdminAuthenticated(req, realIp) : true;
      // Version and encryption details are shown only after sign-in.
      return sendJson(res, 200, authenticated
        ? { required: Boolean(ADMIN_TOKEN), authenticated, version: VERSION, security: encryptionInfo() }
        : { required: Boolean(ADMIN_TOKEN), authenticated });
    }

    if (pathname === '/api/security/events' && method === 'GET') {
      if (!isAdminAuthenticated(req, realIp)) {
        return sendJson(res, 401, { error: { message: 'Admin login required.', code: 'admin_auth' } });
      }
      const limit = Math.min(500, Number(new URL(req.url, 'http://x').searchParams.get('limit')) || 100);
      return sendJson(res, 200, { events: getSecurityEvents(limit), encryption: encryptionInfo(), blockedIps: getBlockedIps() });
    }

    if (pathname === '/api/security/block' && method === 'POST') {
      if (!isAdminAuthenticated(req, realIp)) {
        return sendJson(res, 401, { error: { message: 'Admin login required.', code: 'admin_auth' } });
      }
      const body = await readJson(req, 4096);
      const ip = String(body.ip || '').trim();
      if (ipIsBlocked(realIp, [ip]) && ip === realIp) {
        throw new RouterError('You cannot block the address you are signed in from.', { status: 400, code: 'self_block' });
      }
      const list = addBlockedIp(ip, String(body.note || ''));
      recordSecurityEvent({ type: 'ip_blocked_admin', ip, note: String(body.note || '') });
      return sendJson(res, 200, { ok: true, blockedIps: list });
    }

    if (pathname === '/api/security/unblock' && method === 'POST') {
      if (!isAdminAuthenticated(req, realIp)) {
        return sendJson(res, 401, { error: { message: 'Admin login required.', code: 'admin_auth' } });
      }
      try {
        await requireDangerConfirm(req, 'unblock ip');
      } catch (error) {
        return sendJson(res, error.status || 403, { error: { message: error.message, code: error.code } });
      }
      const body = await readJson(req, 4096);
      const ip = String(body.ip || '').trim();
      const list = removeBlockedIp(ip);
      recordSecurityEvent({ type: 'ip_unblocked_admin', ip });
      return sendJson(res, 200, { ok: true, blockedIps: list });
    }

    if (pathname === '/api/login' && method === 'POST') {
      if (!ADMIN_TOKEN) return sendJson(res, 200, { ok: true, required: false });

      const address = realIp || req.socket.remoteAddress;
      const now = Date.now();
      const attempt = loginFailures.get(address);
      if (attempt?.until > now && attempt.count >= 10) {
        res.setHeader('retry-after', String(Math.ceil((attempt.until - now) / 1000)));
        recordSecurityEvent({ type: 'login_blocked', ip: address, ua: req.headers['user-agent'] });
        return sendJson(res, 429, { error: { message: 'Too many sign-in attempts. Try again after five minutes.' } });
      }
      const body = await readJson(req, 4096);
      if (!safeEqual(body.token || '', ADMIN_TOKEN)) {
        const failure = loginFailures.get(address);
        if (failure?.until > Date.now()) failure.count += 1;
        else loginFailures.set(address, { count: 1, until: Date.now() + 300_000 });
        recordSecurityEvent({ type: 'login_failed', ip: address, ua: req.headers['user-agent'] });
        // Constant delay makes password guessing much slower.
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return sendJson(res, 401, {
          error: {
            message: 'Invalid admin token.',
            type: 'router_error',
            code: 'invalid_admin_token',
          },
        });
      }

      loginFailures.delete(address);
      recordSecurityEvent({ type: 'login_ok', ip: address });
      return sendJson(
        res,
        200,
        { ok: true, required: true },
        {
          'set-cookie': sessionCookie(createSession(), {
            secure: isSecureRequest(req),
          }),
        },
      );
    }

    if (pathname === '/api/logout' && method === 'POST') {
      const cookies = parseCookies(req.headers.cookie);
      destroySession(cookies[ADMIN_COOKIE]);
      return sendJson(
        res,
        200,
        { ok: true },
        { 'set-cookie': clearSessionCookie({ secure: isSecureRequest(req) }) },
      );
    }

    if (pathname.startsWith('/api/')) {
      if (!isAdminAuthenticated(req, realIp)) {
        recordSecurityEvent({
          type: 'admin_unauthorized',
          ip: realIp,
          path: pathname,
          method,
          ua: req.headers['user-agent'],
        });
        return sendJson(res, 401, {
          error: {
            message: 'Admin login required.',
            type: 'router_error',
            code: 'admin_auth',
          },
        });
      }

      const frameMatch = pathname.match(
        /^\/api\/login\/browser\/([^/]+)\/frame$/,
      );
      if (frameMatch && method === 'GET') {
        const frame = await getLoginFrame(decodeURIComponent(frameMatch[1]));
        return sendJson(res, 200, frame);
      }

      const inputMatch = pathname.match(
        /^\/api\/login\/browser\/([^/]+)\/input$/,
      );
      if (inputMatch && method === 'POST') {
        const body = await readJson(req);
        const result = await sendLoginInput(
          decodeURIComponent(inputMatch[1]),
          body,
        );
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/playground' && method === 'POST') {
        return await handlePlayground(req, res);
      }
      return await handleApi(req, res, url);
    }

    if (serveStatic(res, pathname)) return;
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (error) {
    sendError(res, error);
  }
});

server.listen(PORT, HOST, () => {
  const db = state();
  const base = `http://${DISPLAY_HOST}:${PORT}`;
  console.log('');
  console.log('  Zelon Router  v' + VERSION);
  console.log('  --------------------------------------------------');
  console.log(`  Dashboard   ${base}`);
  console.log(`  API base    ${base}/v1`);
  console.log(`  Accounts    ${db.accounts.length} connected`);
  console.log(`  Keys        ${db.keys.length} active`);
  console.log(`  Data file   ${paths.dbFile}`);
  console.log(`  Listening   ${HOST}:${PORT}`);
  if (ADMIN_TOKEN) console.log('  Admin lock  enabled (ADMIN_TOKEN)');
  console.log('');
  console.log('  Press Ctrl+C to stop.');
  console.log('');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `\nPort ${PORT} is already in use. Start with a different port:\n  set PORT=9100 && npm start\n`,
    );
  } else {
    console.error('Server error:', error);
  }
  process.exit(1);
});

function shutdown() {
  console.log('\nShutting down…');
  try {
    shutdownBrowserLogins();
  } catch {
    // Ignore cleanup failures.
  }
  server.close(() => {
    flush();
    process.exit(0);
  });
  setTimeout(() => {
    flush();
    process.exit(0);
  }, 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  try {
    shutdownBrowserLogins();
  } catch {
    // Ignore cleanup failures.
  }
  flush();
});
