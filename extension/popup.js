const $ = (selector) => document.querySelector(selector);

const statusBox = $('#status');
const captureButton = $('#capture');
const dashboardLink = $('#dashboard');

function setStatus(message, tone = '') {
  statusBox.textContent = message;
  statusBox.className = `status ${tone}`.trim();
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

async function requireActiveClaudeTab() {
  const currentWindow = await chrome.windows.getCurrent();
  if (currentWindow.incognito || chrome.extension.inIncognitoContext) {
    throw new Error('Session sharing is disabled in incognito. Use a separate Chrome profile for your other account.');
  }
  const [tab] = await chrome.tabs.query({ active: true, windowId: currentWindow.id });
  if (!tab || tab.windowId !== currentWindow.id || tab.incognito !== false ||
      !tab.url || new URL(tab.url).origin !== 'https://claude.ai' || tab.pendingUrl) {
    throw new Error('Open the extension on the Claude tab that shows the account you want to connect.');
  }
  return tab;
}

async function captureSession() {
  if (captureButton.disabled || captureButton.hidden) return;
  captureButton.disabled = true;

  try {
    const tab = await requireActiveClaudeTab();
    const settings = await getSettings();
    const routerUrl = normalizeRouter(settings.routerUrl);
    if (!routerUrl || !settings.adminToken) {
      throw new Error('Open extension settings and add the router URL and admin token.');
    }
    await ensurePermission(routerUrl);
    setStatus('Checking the current profile…');
    const sessions = await chrome.cookies.getAll({ url: 'https://claude.ai/', name: 'sessionKey' });
    if (sessions.length > 1) {
      throw new Error('This profile has conflicting Claude sessions. Use a separate browser profile for each account.');
    }
    const [session] = sessions;
    if (!session?.value) {
      setStatus('No Claude session found. Sign in at claude.ai in this browser first.', 'err');
      return;
    }

    const selected = await requireActiveClaudeTab();
    if (tab.id !== selected.id || tab.windowId !== selected.windowId) {
      throw new Error('The selected tab changed. Open the extension again on the intended Claude tab.');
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
        sessionKey: session.value,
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
    captureButton.hidden = true;
    dashboardLink.href = routerUrl + '/';
    dashboardLink.hidden = false;
  } catch (error) {
    setStatus(error.message || 'Could not send the session.', 'err');
  } finally {
    captureButton.disabled = false;
  }
}

$('#openClaude').addEventListener('click', async () => {
  await chrome.tabs.create({ url: 'https://claude.ai/login' });
  setStatus('Claude login opened in a new tab. Sign in, then click Send current session.');
});

captureButton.addEventListener('click', captureSession);

$('#settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

async function initialize() {
  await requireActiveClaudeTab();
  const settings = await getSettings();
  const routerUrl = normalizeRouter(settings.routerUrl);
  if (!routerUrl || !settings.adminToken) {
    setStatus('Set your router URL and ADMIN_TOKEN in extension settings.', 'err');
  } else {
    setStatus(`Check the account shown in this Claude tab before sharing with ${routerUrl}.`);
    captureButton.disabled = false;
  }
}

initialize().catch(error => {
  setStatus(error.message || 'Could not identify the active Claude tab.', 'err');
});
