const $ = (selector) => document.querySelector(selector);

const statusBox = $('#status');
const captureButton = $('#capture');

function setStatus(message, tone = '') {
  statusBox.textContent = message;
  statusBox.className = `status ${tone}`.trim();
}

async function getSettings() {
  return chrome.storage.local.get({
    routerUrl: 'https://claude.khanhub.site',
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

async function findClaudeTab() {
  const tabs = await chrome.tabs.query({ url: 'https://claude.ai/*' });
  if (!tabs.length) return null;
  const active = tabs.find((tab) => tab.active);
  return active || tabs[tabs.length - 1];
}

async function getTabUserAgent(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => navigator.userAgent,
    });
    return results?.[0]?.result || navigator.userAgent;
  } catch {
    return navigator.userAgent;
  }
}

async function captureSession() {
  const settings = await getSettings();
  const routerUrl = normalizeRouter(settings.routerUrl);

  if (!routerUrl || !settings.adminToken) {
    setStatus('Open extension settings and add the router URL + ADMIN_TOKEN.', 'err');
    return;
  }

  captureButton.disabled = true;
  setStatus('Reading Claude cookies…');

  try {
    await ensurePermission(routerUrl);

    const tab = await findClaudeTab();
    if (!tab) {
      await chrome.tabs.create({ url: 'https://claude.ai/login' });
      setStatus('Claude login opened. Sign in, then click Send current session again.');
      return;
    }

    const cookies = await chrome.cookies.getAll({ domain: 'claude.ai' });
    const session = cookies.find((cookie) => cookie.name === 'sessionKey');
    if (!session?.value) {
      setStatus('No Claude session found. Sign in at claude.ai in this browser first.', 'err');
      return;
    }

    const jar = {};
    for (const cookie of cookies) {
      if (!cookie.name || cookie.name === 'sessionKey' || typeof cookie.value !== 'string') {
        continue;
      }
      jar[cookie.name] = cookie.value;
    }

    const userAgent = await getTabUserAgent(tab.id);
    setStatus('Sending session to the router…');

    const response = await fetch(`${routerUrl}/api/accounts/import-browser`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-admin-token': settings.adminToken,
      },
      body: JSON.stringify({
        sessionKey: session.value,
        cookies: jar,
        userAgent,
        name: settings.accountName,
      }),
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.error?.message || `Router returned ${response.status}`);
    }

    const account = payload.account;
    setStatus(
      `Connected: ${account?.name || 'Claude account'}. You can close this popup.`,
      'ok',
    );
    captureButton.textContent = 'Open dashboard';
    captureButton.disabled = false;
    captureButton.onclick = () => {
      chrome.tabs.create({ url: `${routerUrl}/` });
    };
  } catch (error) {
    setStatus(error.message || 'Could not send the session.', 'err');
    captureButton.disabled = false;
  }
}

$('#openClaude').addEventListener('click', async () => {
  await chrome.tabs.create({ url: 'https://claude.ai/login' });
  setStatus('Claude login opened in a new tab. Sign in, then click Send current session.');
});

captureButton.addEventListener('click', captureSession);

$('#settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

getSettings().then((settings) => {
  const routerUrl = normalizeRouter(settings.routerUrl);
  if (!routerUrl || !settings.adminToken) {
    setStatus('Set your router URL and ADMIN_TOKEN in extension settings.', 'err');
  } else {
    setStatus(`Ready · ${routerUrl}`);
  }
});
