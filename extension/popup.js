const $ = (selector) => document.querySelector(selector);

const statusBox = $('#status');
const captureButton = $('#capture');
const switchButton = $('#switch');
let busy = false;

// Where each provider keeps its sign-in in this browser. "Send & switch"
// clears only these — it never presses the site's Log out (that would end the
// session on the server, and the router's copy with it).
const SITE_ORIGINS = {
  claude: ['https://claude.ai'],
  deepseek: ['https://chat.deepseek.com'],
  zai: ['https://chat.z.ai'],
  qwen: ['https://chat.qwen.ai'],
  chatgpt: ['https://chatgpt.com', 'https://auth.openai.com'],
};
const COOKIE_DOMAINS = {
  claude: ['claude.ai'],
  deepseek: ['deepseek.com'],
  zai: ['z.ai'],
  qwen: ['qwen.ai'],
  chatgpt: ['chatgpt.com', 'openai.com'],
};
const LOGIN_URLS = {
  claude: 'https://claude.ai/login',
  deepseek: 'https://chat.deepseek.com/sign_in',
  zai: 'https://chat.z.ai/',
  qwen: 'https://chat.qwen.ai/',
  chatgpt: 'https://chatgpt.com/',
};
const dashboardLink = $('#dashboard');
const openButton = $('#openClaude');

function setStatus(message, tone = '') {
  statusBox.textContent = message;
  statusBox.className = `status ${tone}`.trim();
}

function providerName(provider) {
  return provider === 'deepseek' ? 'DeepSeek' : 'Claude';
}

async function getSettings() {
  return chrome.storage.local.get({
    routerUrl: '',
    adminToken: '',
    accountName: '',
  });
}

function normalizeRouter(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  const url = new URL(text);
  url.pathname = '';
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

async function ensurePermission(routerUrl) {
  const origin = new URL(routerUrl).origin;
  const origins = [`${origin}/*`];
  const has = await chrome.permissions.contains({ origins });
  if (!has) {
    throw new Error('Router permission is missing. Open extension settings and save once.');
  }
  return true;
}

function providerForUrl(raw) {
  try {
    const origin = new URL(raw).origin;
    if (origin === 'https://claude.ai') return 'claude';
    if (origin === 'https://chat.deepseek.com') return 'deepseek';
  } catch {
    // Ignore invalid URLs.
  }
  return null;
}

async function requireActiveAccountTab() {
  const currentWindow = await chrome.windows.getCurrent();
  if (currentWindow.incognito || chrome.extension.inIncognitoContext) {
    throw new Error('Session sharing is disabled in incognito. Use a separate Chrome profile for your other account.');
  }
  const [tab] = await chrome.tabs.query({ active: true, windowId: currentWindow.id });
  const provider = tab ? providerForUrl(tab.url) : null;
  if (!tab || tab.windowId !== currentWindow.id || tab.incognito !== false || !provider || tab.pendingUrl) {
    throw new Error('Open the extension on the Claude or DeepSeek tab that shows the account you want to connect.');
  }
  return { tab, provider };
}

async function readDeepSeekToken(tabId) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      try {
        const raw = localStorage.getItem('userToken');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return typeof parsed === 'string' ? parsed : (parsed && parsed.value) || null;
      } catch {
        return null;
      }
    },
  });
  return injection?.result || '';
}

// Forget this site's sign-in in this browser only (no server logout), then
// open the login page for the next account.
async function switchAccount(tab, provider) {
  await chrome.scripting
    .executeScript({
      target: { tabId: tab.id },
      func: () => {
        try { localStorage.clear(); } catch { /* ignore */ }
        try { sessionStorage.clear(); } catch { /* ignore */ }
      },
    })
    .catch(() => {});
  const origins = SITE_ORIGINS[provider] || [];
  if (origins.length) {
    await chrome.browsingData.remove(
      { origins },
      { cookies: true, localStorage: true, indexedDB: true, cacheStorage: true, serviceWorkers: true, fileSystems: true },
    );
  }
  for (const domain of COOKIE_DOMAINS[provider] || []) {
    const cookies = await chrome.cookies.getAll({ domain }).catch(() => []);
    for (const cookie of cookies) {
      const host = String(cookie.domain || '').replace(/^\./, '');
      await chrome.cookies
        .remove({ url: `https://${host}${cookie.path || '/'}`, name: cookie.name, storeId: cookie.storeId })
        .catch(() => {});
    }
  }
  await chrome.tabs.update(tab.id, { url: LOGIN_URLS[provider] || tab.url });
}

function setBusy(value) {
  busy = value;
  captureButton.disabled = value;
  if (switchButton) switchButton.disabled = value;
}

async function captureSession(switchAfter = false) {
  if (busy || captureButton.hidden) return;
  setBusy(true);

  try {
    const { tab, provider } = await requireActiveAccountTab();
    const settings = await getSettings();
    const routerUrl = normalizeRouter(settings.routerUrl);
    if (!routerUrl || !settings.adminToken) {
      throw new Error('Open extension settings and add the router URL and admin token.');
    }
    await ensurePermission(routerUrl);
    setStatus(`Checking the current ${providerName(provider)} profile…`);

    let sessionKey = '';
    if (provider === 'deepseek') {
      sessionKey = await readDeepSeekToken(tab.id);
      if (!sessionKey) {
        setStatus('No DeepSeek token found. Sign in at chat.deepseek.com in this browser first.', 'err');
        return;
      }
    } else {
      const sessions = await chrome.cookies.getAll({ url: 'https://claude.ai/', name: 'sessionKey' });
      if (sessions.length > 1) {
        throw new Error('This profile has conflicting Claude sessions. Use a separate browser profile for each account.');
      }
      sessionKey = sessions[0]?.value || '';
      if (!sessionKey) {
        setStatus('No Claude session found. Sign in at claude.ai in this browser first.', 'err');
        return;
      }
    }

    const selected = await requireActiveAccountTab();
    if (tab.id !== selected.tab.id || tab.windowId !== selected.tab.windowId) {
      throw new Error('The selected tab changed. Open the extension again on the intended account tab.');
    }
    setStatus('Sending session to the router…');

    const response = await fetch(`${routerUrl}/api/accounts/import-browser`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        'x-admin-token': settings.adminToken,
      },
      body: JSON.stringify({
        provider,
        sessionKey,
        name: settings.accountName,
      }),
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.error?.message || `Router returned ${response.status}`);
    }

    const account = payload.account;
    const label = account?.name || `${providerName(provider)} account`;
    dashboardLink.href = routerUrl + '/';
    dashboardLink.hidden = false;
    if (switchAfter) {
      // Only reached after the router saved the account.
      setStatus(`Saved ${label}. Clearing this browser's ${providerName(provider)} sign-in (no logout)…`);
      try {
        await switchAccount(tab, provider);
        setStatus(
          `Saved ${label} and cleared this browser's ${providerName(provider)} sign-in without logging out. Sign in with the next account, then click Send & switch again.`,
          'ok',
        );
      } catch (error) {
        setStatus(
          `Saved ${label}, but clearing the sign-in failed: ${error.message}. Do NOT press Log out — clear the site data instead.`,
          'err',
        );
      }
      return;
    }
    setStatus(`Connected: ${label}. You can close this popup.`, 'ok');
    captureButton.hidden = true;
    if (switchButton) switchButton.hidden = true;
  } catch (error) {
    setStatus(error.message || 'Could not send the session.', 'err');
  } finally {
    setBusy(false);
  }
}

openButton.addEventListener('click', async () => {
  const current = await requireActiveAccountTab().catch(() => null);
  const provider = current?.provider || 'claude';
  const url = provider === 'deepseek'
    ? 'https://chat.deepseek.com/sign_in'
    : 'https://claude.ai/login';
  await chrome.tabs.create({ url });
  setStatus(`${providerName(provider)} login opened in a new tab. Sign in, then click Send current session.`);
});

captureButton.addEventListener('click', () => captureSession(false));
switchButton?.addEventListener('click', () => captureSession(true));

$('#settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

async function initialize() {
  const { provider } = await requireActiveAccountTab();
  const settings = await getSettings();
  const routerUrl = normalizeRouter(settings.routerUrl);
  openButton.textContent = `Open ${providerName(provider)} login`;
  if (!routerUrl || !settings.adminToken) {
    setStatus('Set your router URL and ADMIN_TOKEN in extension settings.', 'err');
  } else {
    setStatus(`Check the ${providerName(provider)} account shown in this tab before sharing with ${routerUrl}.`);
    captureButton.disabled = false;
    if (switchButton) switchButton.disabled = false;
  }
}

initialize().catch(error => {
  setStatus(error.message || 'Could not identify the active account tab.', 'err');
});
