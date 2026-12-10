import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { paths } from '../store.js';
import { sleep } from '../util.js';

const SDK_URL = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
const CAPTCHA_CONFIG = { region: 'sgp', prefix: 'no8xfe', sceneId: 'didk33e0' };
const TOKEN_TTL_MS = 45_000;
const SOLVE_TIMEOUT_MS = 45_000;
const cache = { token: '', expiresAt: 0 };
let browserPromise = null;
let solvePromise = null;
let activeBrowser = null;
process.once('exit', () => {
  try {
    activeBrowser?.close();
  } catch {
    // Ignore.
  }
});

function browserCandidates() {
  if (process.env.BROWSER_PATH) return [process.env.BROWSER_PATH];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    return [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ];
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  }
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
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

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : null;
      server.close(() => (port ? resolve(port) : reject(new Error('No free port.'))));
    });
  });
}

async function debuggerUrl(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1200),
      });
      if (response.ok) {
        const data = await response.json();
        if (data.webSocketDebuggerUrl) return data.webSocketDebuggerUrl;
      }
    } catch {
      // Not ready yet.
    }
    await sleep(250);
  }
  throw new Error('Captcha browser did not start.');
}

function cdpClient(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const listeners = new Map();
  let nextId = 0;
  const opened = new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('Captcha browser socket failed.'));
  });
  socket.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.method) {
      for (const listener of listeners.get(message.method) || []) {
        try {
          listener(message.params || {}, message.sessionId);
        } catch {
          // Ignore listener errors.
        }
      }
      return;
    }
    if (!message.id || !pending.has(message.id)) return;
    const entry = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result || {});
  };
  socket.onclose = () => {
    for (const entry of pending.values()) entry.reject(new Error('Captcha browser closed.'));
    pending.clear();
  };
  return {
    opened,
    on(method, handler) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(handler);
    },
    send(method, params = {}, sessionId, timeoutMs = 20_000) {
      return new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) {
          reject(new Error('Captcha browser is not connected.'));
          return;
        }
        const id = ++nextId;
        const timer = setTimeout(() => {
          if (pending.delete(id)) reject(new Error(`Browser call ${method} timed out.`));
        }, timeoutMs);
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
}

async function evaluate(cdp, sessionId, expression, timeoutMs = 20_000) {
  const result = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
    timeoutMs,
  );
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result?.value;
}

let sdkPromise = null;
function loadSdk() {
  if (!sdkPromise) {
    sdkPromise = fetch(SDK_URL, { signal: AbortSignal.timeout(30_000) })
      .then((response) => {
        if (!response.ok) throw new Error(`Aliyun captcha SDK HTTP ${response.status}`);
        return response.text();
      })
      .catch((error) => {
        sdkPromise = null;
        throw error;
      });
  }
  return sdkPromise;
}

async function captchaHtml() {
  const sdk = (await loadSdk()).replace(/<\/script>/gi, '<\\/script>');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<div id="captcha-element"></div><button id="captcha-button" style="display:none"></button>
<script>window.AliyunCaptchaConfig = ${JSON.stringify(CAPTCHA_CONFIG)};</script>
<script>${sdk}</script>
</body></html>`;
}

async function launch() {
  const executable = findBrowser();
  if (!executable) throw new Error('Chrome, Edge, or Brave is required for the Z.ai captcha.');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(paths.dataDir, 'zai-captcha-'));
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--window-size=1280,900',
    '--window-position=-32000,-32000',
    '--start-minimized',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    '--disable-features=ChromeWhatsNewUI',
    '--hide-scrollbars',
    '--mute-audio',
    '--lang=en-US',
    '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
    'about:blank',
  ];
  if (process.env.BROWSER_NO_SANDBOX === '1') args.push('--no-sandbox', '--disable-setuid-sandbox');
  if (process.env.BROWSER_CONTAINER === '1') args.push('--disable-dev-shm-usage', '--disable-gpu');

  const child = spawn(executable, args, { stdio: 'ignore', windowsHide: true });
  const url = await debuggerUrl(port);
  const cdp = cdpClient(url);
  await cdp.opened;
  const targets = await cdp.send('Target.getTargets');
  const page = (targets.targetInfos || []).find((target) => target.type === 'page');
  if (!page) throw new Error('Captcha browser has no page target.');
  const attached = await cdp.send('Target.attachToTarget', {
    targetId: page.targetId,
    flatten: true,
  });
  const sessionId = attached.sessionId;
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send(
    'Page.addScriptToEvaluateOnNewDocument',
    { source: "Object.defineProperty(navigator, 'webdriver', { get: () => false });" },
    sessionId,
  );

  const html = await captchaHtml();
  await cdp.send(
    'Fetch.enable',
    { patterns: [{ urlPattern: 'https://chat.z.ai/*', requestStage: 'Request' }] },
    sessionId,
  );
  cdp.on('Fetch.requestPaused', (params, sid) => {
    const targetSession = sid || sessionId;
    const isRoot =
      params.request?.url === 'https://chat.z.ai/' ||
      params.request?.url === 'https://chat.z.ai';
    if (isRoot && params.resourceType === 'Document') {
      cdp
        .send(
          'Fetch.fulfillRequest',
          {
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
            body: Buffer.from(html, 'utf8').toString('base64'),
          },
          targetSession,
          30_000,
        )
        .catch(() => {});
    } else {
      cdp.send('Fetch.continueRequest', { requestId: params.requestId }, targetSession).catch(() => {});
    }
  });

  await cdp.send('Page.navigate', { url: 'https://chat.z.ai/' }, sessionId);

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await sleep(600);
    const state = await evaluate(cdp, sessionId, 'document.readyState').catch(() => '');
    if (state === 'complete') break;
  }
  await sleep(1000);

  return {
    cdp,
    sessionId,
    child,
    close() {
      try {
        child.kill();
      } catch {
        // Ignore.
      }
      cdp.close();
      setTimeout(() => {
        try {
          fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        } catch {
          // Ignore.
        }
      }, 1200).unref?.();
    },
  };
}

async function ensureBrowser() {
  if (browserPromise) {
    const browser = await browserPromise;
    if (browser && browser.child && browser.child.exitCode === null) return browser;
    browserPromise = null;
  }
  browserPromise = launch()
    .then((browser) => {
      activeBrowser = browser;
      return browser;
    })
    .catch((error) => {
      browserPromise = null;
      throw error;
    });
  return browserPromise;
}

async function installSdk(browser) {
  const ready = await evaluate(
    browser.cdp,
    browser.sessionId,
    "typeof window.initAliyunCaptcha === 'function'",
  );
  if (ready) return;

  await evaluate(
    browser.cdp,
    browser.sessionId,
    `(async () => {
      window.AliyunCaptchaConfig = { region: '${CAPTCHA_CONFIG.region}', prefix: '${CAPTCHA_CONFIG.prefix}' };
      if (!document.getElementById('captcha-element')) {
        const div = document.createElement('div'); div.id = 'captcha-element'; document.body.appendChild(div);
      }
      if (!document.getElementById('captcha-button')) {
        const button = document.createElement('button'); button.id = 'captcha-button'; button.style.display = 'none'; document.body.appendChild(button);
      }
      if (typeof window.initAliyunCaptcha === 'function') return true;
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '${SDK_URL}';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Aliyun captcha SDK failed to load'));
        document.head.appendChild(script);
      });
      return typeof window.initAliyunCaptcha === 'function';
    })()`,
    30_000,
  );

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const available = await evaluate(
      browser.cdp,
      browser.sessionId,
      "typeof window.initAliyunCaptcha === 'function'",
    );
    if (available) return;
    await sleep(500);
  }
  throw new Error('Aliyun captcha SDK did not initialize.');
}

async function solveOnce() {
  const browser = await ensureBrowser();
  try {
    await installSdk(browser);
    const expression = `(async (cfg) => {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Captcha solve timeout')), cfg.timeout);
        window.initAliyunCaptcha({
          SceneId: cfg.sceneId,
          mode: 'popup',
          region: cfg.region,
          prefix: cfg.prefix,
          language: 'en',
          element: '#captcha-element',
          button: '#captcha-button',
          captchaLogoImg: '',
          showErrorTip: false,
          success: (param) => { clearTimeout(timeout); resolve(param); },
          fail: (error) => { clearTimeout(timeout); reject(new Error('Captcha failed: ' + JSON.stringify(error))); },
          getInstance: (instance) => { instance.startTracelessVerification(); }
        });
      });
    })(${JSON.stringify({ ...CAPTCHA_CONFIG, timeout: SOLVE_TIMEOUT_MS })})`;
    const token = await evaluate(browser.cdp, browser.sessionId, expression, SOLVE_TIMEOUT_MS + 10_000);
    if (typeof token !== 'string' || !token) throw new Error('Captcha returned an empty token.');
    return token;
  } catch (error) {
    browser.close();
    browserPromise = null;
    throw error;
  }
}

export function invalidateCaptcha() {
  cache.token = '';
  cache.expiresAt = 0;
}

export async function getCaptchaParam() {
  if (process.env.ZAI_CAPTCHA === '0') return '';
  if (cache.token && cache.expiresAt > Date.now()) return cache.token;
  if (!solvePromise) {
    solvePromise = solveOnce()
      .then((token) => {
        cache.token = token;
        cache.expiresAt = Date.now() + TOKEN_TTL_MS;
        return token;
      })
      .finally(() => {
        solvePromise = null;
      });
  }
  return solvePromise;
}
