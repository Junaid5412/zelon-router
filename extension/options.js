const $ = (selector) => document.querySelector(selector);
const statusBox = $('#status');

function setStatus(message, tone = '') {
  statusBox.textContent = message;
  statusBox.className = `status ${tone}`.trim();
}

function normalizeRouter(value) {
  let text = String(value || '').trim();
  if (!text) throw new Error('Enter the router URL.');
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  const url = new URL(text);
  url.pathname = '';
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

async function load() {
  const settings = await chrome.storage.local.get({
    routerUrl: 'https://claude.khanhub.site',
    adminToken: '',
    accountName: '',
  });
  $('#routerUrl').value = settings.routerUrl || '';
  $('#adminToken').value = settings.adminToken || '';
  $('#accountName').value = settings.accountName || '';
}

$('#save').addEventListener('click', async () => {
  try {
    const routerUrl = normalizeRouter($('#routerUrl').value);
    const adminToken = $('#adminToken').value.trim();
    const accountName = $('#accountName').value.trim();

    if (!adminToken) throw new Error('Enter the ADMIN_TOKEN.');

    const origin = new URL(routerUrl).origin;
    const origins = [`${origin}/*`];
    const granted = await chrome.permissions.request({ origins });
    if (!granted) {
      throw new Error('Allow access to the router domain to continue.');
    }

    setStatus('Testing the router…');

    const response = await fetch(`${routerUrl}/api/state`, {
      headers: { 'x-admin-token': adminToken },
    });
    if (response.status === 401) {
      throw new Error('The ADMIN_TOKEN was rejected.');
    }
    if (!response.ok) {
      throw new Error(`Router returned HTTP ${response.status}.`);
    }

    await chrome.storage.local.set({ routerUrl, adminToken, accountName });
    setStatus(`Saved · ${routerUrl} · token accepted.`, 'ok');
  } catch (error) {
    setStatus(error.message || 'Could not save settings.', 'err');
  }
});

$('#clear').addEventListener('click', async () => {
  await chrome.storage.local.remove(['routerUrl', 'adminToken', 'accountName']);
  $('#routerUrl').value = '';
  $('#adminToken').value = '';
  $('#accountName').value = '';
  setStatus('Settings cleared.');
});

load();
