import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { handleApi, handleChatCompletions, handlePlayground } from './lib/api.js';
import {
  getLoginFrame,
  sendLoginInput,
  shutdownBrowserLogins,
} from './lib/browser-login.js';
import { flush, initStore, paths, state } from './lib/store.js';
import { publicModelList } from './lib/models.js';
import { VERSION } from './lib/util.js';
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

initStore();

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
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
for (const [route, entry] of STATIC_FILES) {
  try {
    staticCache.set(route, {
      ...entry,
      body: fs.readFileSync(path.join(paths.publicDir, entry.file)),
    });
  } catch (error) {
    console.warn(`[static] Missing ${entry.file}: ${error.message}`);
  }
}

function isSecureRequest(req) {
  return Boolean(
    req.socket?.encrypted ||
      String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https',
  );
}

function isAdminAuthenticated(req) {
  if (!ADMIN_TOKEN) return true;

  const headerToken = String(req.headers['x-admin-token'] || '');
  if (safeEqual(headerToken, ADMIN_TOKEN)) return true;

  const cookies = parseCookies(req.headers.cookie);
  return verifySession(cookies[ADMIN_COOKIE]);
}

function serveStatic(res, route) {
  const entry = staticCache.get(route);
  if (!entry) return false;

  res.writeHead(200, {
    ...CORS_HEADERS,
    'content-type': entry.type,
    'content-length': entry.body.length,
    'cache-control': 'no-store',
  });
  res.end(entry.body);
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    res.setHeader(name, value);
  }

  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  try {
    if (pathname === '/v1/models' && method === 'GET') {
      return sendJson(res, 200, {
        object: 'list',
        data: publicModelList(state().accounts),
      });
    }

    if (pathname === '/v1/chat/completions' && method === 'POST') {
      return await handleChatCompletions(req, res);
    }

    if (pathname === '/health' && method === 'GET') {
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
      return sendJson(res, 200, {
        required: Boolean(ADMIN_TOKEN),
        authenticated: Boolean(ADMIN_TOKEN) ? isAdminAuthenticated(req) : true,
        version: VERSION,
      });
    }

    if (pathname === '/api/login' && method === 'POST') {
      if (!ADMIN_TOKEN) return sendJson(res, 200, { ok: true, required: false });

      const body = await readJson(req);
      if (!safeEqual(body.token || '', ADMIN_TOKEN)) {
        return sendJson(res, 401, {
          error: {
            message: 'Invalid admin token.',
            type: 'router_error',
            code: 'invalid_admin_token',
          },
        });
      }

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
      if (!isAdminAuthenticated(req)) {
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

    res.writeHead(404, { ...CORS_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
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
