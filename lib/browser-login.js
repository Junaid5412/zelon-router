import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeSessionKey } from './claude.js';
import { normalizeDeepSeekToken } from './deepseek.js';
import {
  isWebProvider,
  normalizeProvider,
  providerCookieMatches,
  providerLabel as specProviderLabel,
  providerSpec,
} from './provider-specs.js';
import { getWebProvider } from './web-providers/index.js';
import { paths } from './store.js';
import { RouterError, randomHex, sleep } from './util.js';

const sessions = new Map();
const SESSION_TTL_MS = 10 * 60 * 1000;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

function providerLabel(provider) {
  return specProviderLabel(provider);
}

function providerLoginUrl(provider) {
  return providerSpec(provider).loginUrl;
}

function providerHomeUrl(provider) {
  return providerSpec(provider).homeUrl;
}

function isProviderCookie(cookie, provider) {
  return Boolean(cookie?.name) && providerCookieMatches(cookie, provider);
}

function browserCandidates() {
  if (process.env.BROWSER_PATH) return [process.env.BROWSER_PATH];

  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 =
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    return [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ];
  }

  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ];
  }

  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ];
}

function findBrowser() {
  return browserCandidates().find((candidate) => {
    try {
      return candidate && fs.existsSync(candidate);
    } catch {
      return false;
    }
  });
}

function containerBrowserArgs() {
  const args = [];
  if (process.env.BROWSER_NO_SANDBOX === '1') {
    args.push('--no-sandbox', '--disable-setuid-sandbox');
  }
  if (process.env.BROWSER_CONTAINER === '1') {
    args.push('--disable-dev-shm-usage', '--disable-gpu');
  }
  return args;
}

function friendlyBrowserName(executable) {
  const name = path.basename(executable).toLowerCase();
  if (name.includes('msedge')) return 'Edge';
  if (name.includes('brave')) return 'Brave';
  if (name.includes('chromium')) return 'Chromium';
  return 'Chrome';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : null;
      server.close(() => {
        if (port) resolve(port);
        else reject(new Error('Could not allocate a debug port.'));
      });
    });
  });
}

async function waitForDebugger(port, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1200),
      });
      if (response.ok) {
        const data = await response.json();
        if (data.webSocketDebuggerUrl) return data.webSocketDebuggerUrl;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(300);
  }

  throw new RouterError(
    'The login browser did not start. Try again, or paste a sessionKey manually.',
    { status: 500, code: 'browser_start', detail: lastError?.message || null },
  );
}

function createCdpClient(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl);
  const pending = new Map();
  let nextId = 0;
  let openResolve;
  let openReject;

  const opened = new Promise((resolve, reject) => {
    openResolve = resolve;
    openReject = reject;
  });

  socket.onopen = () => openResolve();
  socket.onerror = () =>
    openReject(new Error('Could not connect to the browser debug socket.'));
  socket.onclose = () => {
    for (const entry of pending.values()) {
      entry.reject(new Error('The browser debug socket closed.'));
    }
    pending.clear();
  };
  socket.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!message.id || !pending.has(message.id)) return;
    const entry = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) {
      entry.reject(new Error(message.error.message || 'Browser protocol error.'));
    } else {
      entry.resolve(message.result || {});
    }
  };

  const client = {
    opened,
    pageSession: null,
    send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) {
          reject(new Error('The login browser is not connected.'));
          return;
        }
        const id = ++nextId;
        const timer = setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id);
            reject(new Error(`Browser protocol call "${method}" timed out.`));
          }
        }, 20_000);
        timer.unref?.();
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });

        const payload = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        socket.send(JSON.stringify(payload));
      });
    },
    close() {
      try {
        socket.close();
      } catch {
        // Ignore.
      }
    },
  };

  return client;
}

function isClaudeCookie(cookie) {
  return Boolean(cookie && cookie.name === 'sessionKey' && isProviderCookie(cookie, 'claude'));
}

async function ensurePageSession(cdp) {
  if (cdp.pageSession) return cdp.pageSession;

  const result = await cdp.send('Target.getTargets');
  const targets = Array.isArray(result.targetInfos) ? result.targetInfos : [];
  const page = targets.find((target) => target.type === 'page');
  if (!page) return null;

  const attached = await cdp.send('Target.attachToTarget', {
    targetId: page.targetId,
    flatten: true,
  });
  cdp.pageSession = attached.sessionId;
  return cdp.pageSession;
}

async function snapshotBrowserCookies(cdp, provider = 'claude') {
  let userAgent = null;
  const sessionId = await ensurePageSession(cdp).catch(() => null);

  if (sessionId) {
    try {
      const result = await cdp.send(
        'Runtime.evaluate',
        { expression: 'navigator.userAgent', returnByValue: true },
        sessionId,
      );
      userAgent = result?.result?.value || null;
    } catch {
      // Ignore.
    }
  }

  let cookies = [];
  try {
    const result = await cdp.send('Storage.getCookies');
    cookies = Array.isArray(result.cookies) ? result.cookies : [];
  } catch {
    if (sessionId) {
      const home = provider === 'deepseek' ? 'https://chat.deepseek.com' : 'https://claude.ai';
      const result = await cdp
        .send('Network.getCookies', { urls: [home] }, sessionId)
        .catch(() => null);
      cookies = Array.isArray(result?.cookies) ? result.cookies : [];
    }
  }

  const jar = {};
  let sessionExpiresAt = null;
  for (const cookie of cookies) {
    if (cookie?.name === 'sessionKey' && Number(cookie.expires) > 0) sessionExpiresAt = Math.round(Number(cookie.expires) * 1000);
    if (!cookie?.name || cookie.name === 'sessionKey') continue;
    if (!isProviderCookie(cookie, provider)) continue;
    if (typeof cookie.value !== 'string') continue;
    jar[cookie.name] = cookie.value;
  }

  return { cookies: jar, userAgent, sessionExpiresAt };
}

const cookieRefreshes = new Set();

export async function refreshAccountCookies(account) {
  if (cookieRefreshes.has(account.id)) {
    throw new RouterError('A browser cookie refresh is already running for this account.', {
      status: 409,
      code: 'refresh_in_progress',
    });
  }

  const executable = findBrowser();
  if (!executable) {
    throw new RouterError(
      'Chrome, Edge, or Brave was not found for the cookie refresh. Set BROWSER_PATH.',
      { status: 400, code: 'no_browser' },
    );
  }

  cookieRefreshes.add(account.id);
  const provider = normalizeProvider(account.provider);

  const profileDirectory = path.join(paths.dataDir, 'browser-profiles', account.id);
  fs.mkdirSync(profileDirectory, { recursive: true });

  let port;
  let child;
  let cdp;

  try {
    port = await freePort();
    child = spawn(
      executable,
      [
        ...containerBrowserArgs(),
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--window-position=1400,720',
        '--window-size=520,420',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profileDirectory}`,
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: false },
    );

    const webSocketUrl = await waitForDebugger(port);
    cdp = createCdpClient(webSocketUrl);
    await cdp.opened;

    const seedCookies = [];
    if (provider === 'claude') {
      seedCookies.push({
        name: 'sessionKey',
        value: normalizeSessionKey(account.sessionKey),
        domain: '.claude.ai',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'None',
        expires: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
      });
    } else if (provider === 'qwen' || provider === 'chatgpt') {
      const adapter = getWebProvider(provider);
      seedCookies.push({
        name: provider === 'qwen' ? 'refresh_token' : '__Secure-next-auth.session-token',
        value: adapter.normalizeCredential(account.sessionKey),
        domain: provider === 'qwen' ? '.qwen.ai' : '.chatgpt.com',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'None',
        expires: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
      });
    }
    await cdp.send('Storage.setCookies', { cookies: seedCookies });

    const sessionId = await ensurePageSession(cdp);
    if (!sessionId) {
      throw new RouterError('The browser opened no page target.', {
        status: 500,
        code: 'browser_start',
      });
    }

    await cdp.send('Page.enable', {}, sessionId);

    if (isWebProvider(provider)) {
      await cdp.send('Page.navigate', { url: providerHomeUrl(provider) }, sessionId);
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        await sleep(1200);
        const origin = await evaluate(cdp, 'location.origin');
        if (origin && !String(origin).includes('about:blank')) break;
      }
      await sleep(1200);
      const snapshot = await snapshotBrowserCookies(cdp, provider);
      const credential = await readProviderCredential(cdp, provider);
      if (credential) account.sessionKey = credential;
      return {
        cookies: snapshot.cookies,
        userAgent: snapshot.userAgent,
        hasClearance: true,
      };
    }

    if (provider === 'deepseek') {
      const token = normalizeDeepSeekToken(account.sessionKey);
      await cdp.send('Page.navigate', { url: providerHomeUrl(provider) }, sessionId);

      const originDeadline = Date.now() + 30_000;
      while (Date.now() < originDeadline) {
        await sleep(1000);
        const origin = await cdp
          .send(
            'Runtime.evaluate',
            { expression: 'location.origin', returnByValue: true },
            sessionId,
          )
          .catch(() => null);
        if (origin?.result?.value === 'https://chat.deepseek.com') break;
      }

      const stored = JSON.stringify({ value: token, __version: '0' });
      await cdp
        .send(
          'Runtime.evaluate',
          {
            expression: `try{localStorage.setItem('userToken', ${JSON.stringify(stored)});true}catch(e){false}`,
            returnByValue: true,
          },
          sessionId,
        )
        .catch(() => null);

      await sleep(1200);
      let snapshot = await snapshotBrowserCookies(cdp, provider);
      await cdp.send('Page.reload', {}, sessionId).catch(() => {});
      await sleep(2000);
      snapshot = await snapshotBrowserCookies(cdp, provider);

      return {
        cookies: snapshot.cookies,
        userAgent: snapshot.userAgent,
        hasClearance: Boolean(snapshot.cookies.cf_clearance || snapshot.cookies.__cf_bm),
      };
    }

    await cdp.send('Page.navigate', { url: providerHomeUrl(provider) }, sessionId);

    const deadline = Date.now() + 30_000;
    let snapshot = { cookies: {}, userAgent: null };

    while (Date.now() < deadline) {
      await sleep(1500);
      snapshot = await snapshotBrowserCookies(cdp, provider);

      if (snapshot.cookies.cf_clearance && snapshot.cookies.__cf_bm) {
        break;
      }
    }

    if (!snapshot.cookies.cf_clearance) {
      snapshot = await snapshotBrowserCookies(cdp, provider);
    }

    if (Object.keys(snapshot.cookies).length === 0) {
      throw new RouterError(
        'Claude did not return any browser cookies. Complete the Cloudflare check in the opened window and try again.',
        { status: 502, code: 'cloudflare' },
      );
    }

    return {
      cookies: snapshot.cookies,
      userAgent: snapshot.userAgent,
      hasClearance: Boolean(snapshot.cookies.cf_clearance),
    };
  } finally {
    if (cdp) {
      try {
        await cdp.send('Browser.close');
      } catch {
        // Ignore.
      }
      cdp.close();
    }
    if (child && child.exitCode === null) {
      setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
        if (process.platform === 'win32' && child.pid) {
          execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
        }
      }, 1000).unref?.();
    }
    cookieRefreshes.delete(account.id);
  }
}

async function readSessionCookie(cdp) {
  try {
    const result = await cdp.send('Storage.getCookies');
    const cookies = Array.isArray(result.cookies) ? result.cookies : [];
    const cookie = cookies.find(isClaudeCookie);
    if (cookie?.value) return normalizeSessionKey(cookie.value);
  } catch {
    // Fall through to the page target.
  }

  try {
    if (!cdp.pageSession) {
      const result = await cdp.send('Target.getTargets');
      const targets = Array.isArray(result.targetInfos) ? result.targetInfos : [];
      const page = targets.find((target) => target.type === 'page');
      if (!page) return null;
      const attached = await cdp.send('Target.attachToTarget', {
        targetId: page.targetId,
        flatten: true,
      });
      cdp.pageSession = attached.sessionId;
    }

    const result = await cdp.send(
      'Network.getCookies',
      {
        urls: ['https://claude.ai', 'https://claude.ai/login', 'https://claude.ai/new'],
      },
      cdp.pageSession,
    );
    const cookies = Array.isArray(result.cookies) ? result.cookies : [];
    const cookie = cookies.find(isClaudeCookie);
    return cookie?.value ? normalizeSessionKey(cookie.value) : null;
  } catch {
    return null;
  }
}

async function readDeepSeekToken(cdp) {
  try {
    const sessionId = await ensurePageSession(cdp);
    if (!sessionId) return null;
    const result = await cdp.send(
      'Runtime.evaluate',
      {
        expression:
          "(() => { try { const raw = localStorage.getItem('userToken'); if (!raw) return null; const parsed = JSON.parse(raw); return typeof parsed === 'string' ? parsed : (parsed && parsed.value) || null; } catch (e) { return null; } })()",
        returnByValue: true,
      },
      sessionId,
    );
    return normalizeDeepSeekToken(result?.result?.value);
  } catch {
    return null;
  }
}

async function evaluate(cdp, expression) {
  try {
    const sessionId = await ensurePageSession(cdp);
    if (!sessionId) return null;
    const result = await cdp.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      sessionId,
    );
    return result?.result?.value ?? null;
  } catch {
    return null;
  }
}

async function browserCookie(cdp, provider, name) {
  const snapshot = await snapshotBrowserCookies(cdp, provider).catch(() => null);
  return snapshot?.cookies?.[name] || null;
}

async function readProviderCredential(cdp, provider) {
  if (provider === 'deepseek') return readDeepSeekToken(cdp);
  if (isWebProvider(provider)) {
    const adapter = getWebProvider(provider);
    if (!adapter?.reader) return null;
    return adapter.reader.read(cdp, { evaluate, cookie: (session, name) => browserCookie(session, provider, name) });
  }
  return readSessionCookie(cdp);
}

function publicLogin(session) {
  return {
    id: session.id,
    status: session.status,
    name: session.name,
    provider: session.provider,
    browser: session.browser || null,
    account: session.account || null,
    error: session.error || null,
    createdAt: session.createdAt,
    debugPort: session.debugPort || null,
  };
}

function scheduleRemoval(session) {
  if (session.removeTimer) return;
  session.removeTimer = setTimeout(() => {
    sessions.delete(session.id);
  }, SESSION_TTL_MS);
  session.removeTimer.unref?.();
}

function removeProfileLater(directory) {
  if (!directory) return;
  for (const delay of [1500, 4500, 10_000]) {
    setTimeout(() => {
      try {
        if (fs.existsSync(directory)) {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      } catch {
        // Chrome may still hold a lock; a later attempt retries.
      }
    }, delay).unref?.();
  }
}

function cleanupSession(session) {
  if (session.poller) {
    clearInterval(session.poller);
    session.poller = null;
  }
  if (session.timeout) {
    clearTimeout(session.timeout);
    session.timeout = null;
  }

  if (!session.disposed) {
    session.disposed = true;

    const cdp = session.cdp;
    if (cdp) {
      cdp
        .send('Browser.close')
        .catch(() => {})
        .finally(() => cdp.close());
    }

    const child = session.child;
    setTimeout(() => {
      if (child && child.exitCode === null) {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
        if (process.platform === 'win32' && child.pid) {
          execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
        }
      }
    }, 1200).unref?.();
  }

  removeProfileLater(session.profileDir);
  scheduleRemoval(session);
}

// Saved login details: fill the sign-in form's email and password fields
// (each once, and only while empty, so the user's own edits are never
// overwritten). Captcha / OTP stay with the user.
export function autofillScript(email, password, clickPasswordTab) {
  return `(() => {
    const email = ${JSON.stringify(email)};
    const password = ${JSON.stringify(password)};
    const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const put = (el, value) => {
      el.focus();
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    };
    let inputs = [...document.querySelectorAll('input')].filter((el) => visible(el) && !el.disabled && !el.readOnly);
    let pass = inputs.find((el) => el.type === 'password');
    let clicked = false;
    if (!pass && password && ${clickPasswordTab ? 'true' : 'false'}) {
      const tab = [...document.querySelectorAll('div,span,a,button,[role=tab]')]
        .find((el) => visible(el) && el.children.length === 0 && /^(password|password login|log in with password|use password|sign in with password|密码登录)$/i.test((el.textContent || '').trim()));
      if (tab) { tab.click(); clicked = true; }
    }
    const textual = (el) => ['email', 'text', 'tel', ''].includes(el.type);
    const hint = (el) => [el.name, el.id, el.placeholder, el.autocomplete, el.getAttribute('aria-label')].join(' ');
    const user = inputs.find((el) => textual(el) && /mail|phone|user|account|login|手机|邮箱/i.test(hint(el)))
      || inputs.find((el) => el.type === 'email')
      || (pass ? inputs.find((el) => el !== pass && textual(el)) : null);
    const did = [];
    if (user && email && !user.value) { put(user, email); did.push('email'); }
    if (pass && password && !pass.value) { put(pass, password); did.push('password'); }
    return { did, user: !!user, pass: !!pass, clicked };
  })()`;
}

function startAutofill(session) {
  const fill = session.autofill;
  if (!fill || !session.cdp) return;
  const startedAt = Date.now();
  let tabClicks = 0;
  const tick = async () => {
    if (session.status !== 'waiting' || session.disposed) return stop();
    const wantEmail = fill.email && !fill.filled.email;
    const wantPassword = fill.password && !fill.filled.password;
    if ((!wantEmail && !wantPassword) || Date.now() - startedAt > 120_000) return stop();
    try {
      const sessionId = await ensurePageSession(session.cdp);
      if (!sessionId) return;
      const result = await session.cdp.send(
        'Runtime.evaluate',
        { expression: autofillScript(wantEmail ? fill.email : '', wantPassword ? fill.password : '', tabClicks < 1), returnByValue: true },
        sessionId,
      );
      const value = result?.result?.value || {};
      if (value.clicked) tabClicks += 1;
      for (const field of value.did || []) fill.filled[field] = true;
    } catch {
      // The page may be navigating; try again on the next tick.
    }
  };
  const timer = setInterval(tick, 1500);
  timer.unref?.();
  function stop() {
    clearInterval(timer);
    // Drop the password from memory once it is no longer needed.
    fill.password = '';
  }
  setTimeout(tick, 1200).unref?.();
}

async function checkLogin(session, onReady) {
  if (session.checking || session.status !== 'waiting' || !session.cdp) return;
  session.checking = true;

  try {
    const provider = normalizeProvider(session.provider);
    const sessionKey = await readProviderCredential(session.cdp, provider);
    if (!sessionKey) return;

    session.status = 'validating';
    if (session.poller) {
      clearInterval(session.poller);
      session.poller = null;
    }

    let snapshot = await snapshotBrowserCookies(session.cdp, provider).catch(() => ({
      cookies: {},
      userAgent: null,
    }));
    if (!snapshot.cookies.cf_clearance) {
      await sleep(1500);
      snapshot = await snapshotBrowserCookies(session.cdp, provider).catch(() => snapshot);
    }

    const account = await onReady({
      sessionKey,
      cookies: snapshot.cookies,
      userAgent: snapshot.userAgent,
      sessionExpiresAt: snapshot.sessionExpiresAt || null,
    });
    if (session.status === 'cancelled') return;

    session.account = account;
    session.status = 'ready';
    setTimeout(() => cleanupSession(session), 1200).unref?.();
  } catch (error) {
    if (session.status === 'cancelled') return;
    session.status = 'error';
    session.error =
      error?.message || `Could not verify the ${providerLabel(session.provider)} session.`;
    cleanupSession(session);
  } finally {
    session.checking = false;
  }
}

// A phone viewing the remote sign-in asks for a phone-sized page, so the site
// renders its mobile layout and the streamed screen is readable on the phone.
function sanitizeViewport(value) {
  if (!value || typeof value !== 'object') return null;
  const width = Math.round(Number(value.width));
  const height = Math.round(Number(value.height));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  return {
    width: Math.min(Math.max(width, 320), 1280),
    height: Math.min(Math.max(height, 480), 1000),
    mobile: value.mobile === true,
    scale: value.mobile === true ? 2 : 1,
  };
}

async function applyViewport(session) {
  const viewport = session.viewport;
  if (!viewport || !session.cdp) return;
  const sessionId = await ensurePageSession(session.cdp);
  if (!sessionId) return;
  await session.cdp.send(
    'Emulation.setDeviceMetricsOverride',
    {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.scale,
      mobile: viewport.mobile,
    },
    sessionId,
  );
  if (viewport.mobile) {
    await session.cdp
      .send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId)
      .catch(() => {});
    await session.cdp.send('Page.reload', {}, sessionId).catch(() => {});
  }
}

export async function startBrowserLogin(options = {}) {
  const id = `log_${randomHex(6)}`;
  const provider = normalizeProvider(options.provider);
  const session = {
    id,
    provider,
    name: String(options.name || '').trim().slice(0, 60),
    status: 'starting',
    error: null,
    account: null,
    browser: null,
    createdAt: Date.now(),
    checking: false,
    disposed: false,
    viewport: sanitizeViewport(options.viewport),
    autofill: options.autofill && (options.autofill.email || options.autofill.password)
      ? { email: String(options.autofill.email || ''), password: String(options.autofill.password || ''), filled: {} }
      : null,
  };
  sessions.set(id, session);

  const executable = findBrowser();
  if (!executable) {
    session.status = 'error';
    session.error =
      'Chrome, Edge, or Brave was not found. Set BROWSER_PATH or paste the account token manually.';
    scheduleRemoval(session);
    throw new RouterError(session.error, {
      status: 400,
      code: 'no_browser',
    });
  }

  session.browser = friendlyBrowserName(executable);

  let port;
  let profileDirectory;
  let child;
  try {
    port = await freePort();
    session.debugPort = port;
    profileDirectory = path.join(paths.dataDir, 'browser-logins', id);
    session.profileDir = profileDirectory;
    fs.mkdirSync(profileDirectory, { recursive: true });

    const args = [
      ...containerBrowserArgs(),
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDirectory}`,
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--disable-features=Translate',
      '--window-size=1180,860',
      `--app=${providerLoginUrl(provider)}`,
    ];

    child = spawn(executable, args, { stdio: 'ignore', windowsHide: false });
    session.child = child;

    child.on('error', (error) => {
      if (session.status === 'starting' || session.status === 'waiting') {
        session.status = 'error';
        session.error = `Could not launch the browser: ${error.message}`;
        cleanupSession(session);
      }
    });
    child.on('exit', () => {
      session.childExited = true;
      if (session.status === 'starting' || session.status === 'waiting') {
        session.status = 'error';
        session.error = 'The login window was closed before sign-in finished.';
        cleanupSession(session);
      }
    });

    const webSocketUrl = await waitForDebugger(port);
    session.cdp = createCdpClient(webSocketUrl);
    await session.cdp.opened;
    await applyViewport(session).catch(() => {});

    session.status = 'waiting';
    session.poller = setInterval(() => checkLogin(session, options.onReady), 1500);
    session.poller.unref?.();
    session.timeout = setTimeout(() => {
      if (session.status === 'waiting') {
        session.status = 'error';
        session.error = 'Login timed out after 5 minutes.';
        cleanupSession(session);
      }
    }, LOGIN_TIMEOUT_MS);
    session.timeout.unref?.();

    checkLogin(session, options.onReady);
    startAutofill(session);
    return publicLogin(session);
  } catch (error) {
    session.status = 'error';
    session.error = error?.message || 'Could not start the browser login.';
    cleanupSession(session);
    throw error;
  }
}

export function getBrowserLogin(id) {
  const session = sessions.get(id);
  return session ? publicLogin(session) : null;
}

export async function getLoginFrame(id) {
  const session = sessions.get(id);
  if (!session) {
    throw new RouterError('Login session not found or expired.', {
      status: 404,
      code: 'login_not_found',
    });
  }
  if (!session.cdp) {
    return { status: session.status, image: null, width: 0, height: 0 };
  }

  try {
    const sessionId = await ensurePageSession(session.cdp);
    if (!sessionId) {
      throw new Error('No page target available.');
    }

    try {
      await session.cdp.send('Page.enable', {}, sessionId);
    } catch {
      // Page domain may already be enabled.
    }

    const metrics = await session.cdp
      .send('Page.getLayoutMetrics', {}, sessionId)
      .catch(() => null);
    const viewport = metrics?.cssLayoutViewport || metrics?.layoutViewport || null;
    const shot = await session.cdp.send(
      'Page.captureScreenshot',
      { format: 'jpeg', quality: session.viewport?.mobile ? 58 : 62, fromSurface: true },
      sessionId,
    );

    return {
      status: session.status,
      image: shot.data,
      width: Math.round(session.viewport?.width || viewport?.clientWidth || 0),
      height: Math.round(session.viewport?.height || viewport?.clientHeight || 0),
    };
  } catch (error) {
    throw new RouterError(`Could not capture the login window: ${error.message}`, {
      status: 502,
      code: 'browser_frame',
    });
  }
}

async function focusedIsEditable(session, sessionId) {
  await new Promise((resolve) => setTimeout(resolve, 160));
  try {
    const result = await session.cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => { const el = document.activeElement; if (!el) return false;
          if (el.isContentEditable) return true;
          const tag = el.tagName; if (tag === 'TEXTAREA') return true;
          if (tag !== 'INPUT') return false;
          return !['button','submit','checkbox','radio','file','image','reset','range','color'].includes((el.type || '').toLowerCase()); })()`,
        returnByValue: true,
      },
      sessionId,
    );
    return result?.result?.value === true;
  } catch {
    return false;
  }
}

const KEY_CODES = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
};

export async function sendLoginInput(id, input = {}) {
  const session = sessions.get(id);
  if (!session?.cdp) {
    throw new RouterError('Login session is not ready.', {
      status: 404,
      code: 'login_not_found',
    });
  }

  const sessionId = await ensurePageSession(session.cdp);
  if (!sessionId) {
    throw new RouterError('Login window has no page.', {
      status: 502,
      code: 'browser_input',
    });
  }

  const x = Number(input.x);
  const y = Number(input.y);

  if (input.type === 'click' && Number.isFinite(x) && Number.isFinite(y)) {
    await session.cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseMoved', x, y },
      sessionId,
    );
    await session.cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mousePressed', x, y, button: 'left', clickCount: 1 },
      sessionId,
    );
    await session.cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 },
      sessionId,
    );
    return { ok: true, editable: await focusedIsEditable(session, sessionId) };
  }

  // Press / move / release: lets you drag things (captcha puzzle pieces,
  // sliders) in the remote window. Moves are sent with the button held.
  if (['down', 'move', 'up'].includes(input.type) && Number.isFinite(x) && Number.isFinite(y)) {
    const type = input.type === 'down' ? 'mousePressed' : input.type === 'up' ? 'mouseReleased' : 'mouseMoved';
    const held = input.type !== 'up';
    if (input.type === 'down') {
      await session.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }, sessionId);
    }
    await session.cdp.send(
      'Input.dispatchMouseEvent',
      {
        type,
        x,
        y,
        button: 'left',
        buttons: held ? 1 : 0,
        clickCount: input.type === 'move' ? 0 : 1,
        pointerType: input.pointer === 'touch' ? 'touch' : 'mouse',
      },
      sessionId,
    );
    return { ok: true, ...(input.type === 'up' ? { editable: await focusedIsEditable(session, sessionId) } : {}) };
  }

  if (input.type === 'tap' && Number.isFinite(x) && Number.isFinite(y)) {
    const point = { x, y, radiusX: 4, radiusY: 4, force: 1 };
    try {
      await session.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }, sessionId);
      await session.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
    } catch {
      // Fall back to a mouse click below.
      await session.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sessionId);
      await session.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sessionId);
    }
    return { ok: true, editable: await focusedIsEditable(session, sessionId) };
  }

  if (input.type === 'clear') {
    // Empty the field that currently has focus (React-safe: native setter + input event).
    await session.cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => {
          const el = document.activeElement;
          if (!el || !('value' in el)) return false;
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, ''); else el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`,
      },
      sessionId,
    );
    return { ok: true };
  }

  if (input.type === 'scroll' && Number.isFinite(x) && Number.isFinite(y)) {
    await session.cdp.send(
      'Input.dispatchMouseEvent',
      {
        type: 'mouseWheel',
        x,
        y,
        deltaX: 0,
        deltaY: Number(input.deltaY) || 0,
      },
      sessionId,
    );
    return { ok: true };
  }

  if (input.type === 'text') {
    const text = String(input.text || '').slice(0, 4000);
    if (text) {
      await session.cdp.send('Input.insertText', { text }, sessionId);
    }
    return { ok: true };
  }

  if (input.type === 'key') {
    const definition = KEY_CODES[input.key];
    if (!definition) {
      throw new RouterError('Unsupported key.', { status: 400, code: 'bad_key' });
    }

    const payload = {
      key: definition.key,
      code: definition.code,
      windowsVirtualKeyCode: definition.keyCode,
      nativeVirtualKeyCode: definition.keyCode,
    };

    await session.cdp.send(
      'Input.dispatchKeyEvent',
      {
        ...payload,
        type: 'keyDown',
        ...(definition.text ? { text: definition.text } : {}),
      },
      sessionId,
    );
    await session.cdp.send(
      'Input.dispatchKeyEvent',
      { ...payload, type: 'keyUp' },
      sessionId,
    );
    return { ok: true };
  }

  throw new RouterError('Unsupported input.', { status: 400, code: 'bad_input' });
}

export async function cancelBrowserLogin(id) {
  const session = sessions.get(id);
  if (!session) {
    throw new RouterError('Login session not found or expired.', {
      status: 404,
      code: 'login_not_found',
    });
  }
  if (session.status !== 'ready') {
    session.status = 'cancelled';
    cleanupSession(session);
  }
  return publicLogin(session);
}

export function shutdownBrowserLogins() {
  for (const session of sessions.values()) {
    try {
      session.cdp?.close();
    } catch {
      // Ignore.
    }
    const child = session.child;
    if (child && child.exitCode === null && child.pid) {
      if (process.platform === 'win32') {
        try {
          execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
          });
        } catch {
          // Ignore.
        }
      } else {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
      }
    }
    try {
      if (session.profileDir && fs.existsSync(session.profileDir)) {
        fs.rmSync(session.profileDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore.
    }
  }
  sessions.clear();
}
