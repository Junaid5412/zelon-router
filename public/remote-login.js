const $ = (selector) => document.querySelector(selector);

const state = {
  loginId: null,
  finished: false,
  frameBusy: false,
  frameWidth: 0,
  frameHeight: 0,
  statusTimer: null,
  frameTimer: null,
  lastX: 0,
  lastY: 0,
};

const name = new URLSearchParams(location.search).get('name') || '';
const provider =
  new URLSearchParams(location.search).get('provider') === 'deepseek'
    ? 'deepseek'
    : 'claude';
const providerLabel = provider === 'deepseek' ? 'DeepSeek' : 'Claude';
// When opened as the compact VPS popup window, render a small centered card.
const compact = new URLSearchParams(location.search).get('compact') === '1';
if (compact) document.getElementById('remotePage')?.classList.add('compact');
const badge = $('#statusBadge');
const badgeText = $('#statusText');
const overlay = $('#overlay');
const frame = $('#frame');
const hint = $('#remoteHint');
const meta = $('#remoteMeta');
const channel = (() => {
  try {
    return new BroadcastChannel('zelon-router-login');
  } catch {
    return null;
  }
})();

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function setBadge(tone, text) {
  badge.className = `badge ${tone}`;
  badgeText.textContent = text;
}

function setOverlay(kind, title, text) {
  overlay.classList.remove('hidden');
  overlay.className = `remote-overlay ${kind}`;

  const icon =
    kind === 'loading'
      ? '<div class="login-icon"><span class="login-spinner"></span></div>'
      : kind === 'success'
        ? '<div class="login-icon">✓</div>'
        : kind === 'error'
          ? '<div class="login-icon">!</div>'
          : '<div class="login-icon">⌁</div>';

  overlay.innerHTML = `${icon}<h2>${esc(title)}</h2><p>${esc(text)}</p>`;
  if (kind === 'error') {
    const button = document.createElement('button');
    button.className = 'btn primary';
    button.type = 'button';
    button.textContent = 'Try again';
    button.addEventListener('click', () => location.reload());
    overlay.appendChild(button);
  }
}

function stopTimers() {
  if (state.statusTimer) {
    clearInterval(state.statusTimer);
    state.statusTimer = null;
  }
  if (state.frameTimer) {
    clearInterval(state.frameTimer);
    state.frameTimer = null;
  }
}

function showAuthRequired() {
  state.finished = true;
  stopTimers();
  setBadge('err', 'Dashboard locked');
  overlay.className = 'remote-overlay error';
  overlay.innerHTML = `
    <div class="login-icon">!</div>
    <h2>Dashboard login required</h2>
    <p>Open the Zelon Router dashboard, sign in with ADMIN_TOKEN, then click Browser login again.</p>
    <a class="btn primary" href="/">Open dashboard</a>`;
}

async function startLogin() {
  setBadge('warn', 'Starting browser…');
  setOverlay('loading', 'Starting Chrome…', 'A temporary browser session is being prepared.');

  try {
    const response = await fetch('/api/login/browser', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, provider }),
    });
    const payload = await response.json().catch(() => null);

    if (response.status === 401 && payload?.error?.code === 'admin_auth') {
      showAuthRequired();
      return;
    }
    if (!response.ok) {
      throw new Error(payload?.error?.message || `Could not start login (${response.status})`);
    }

    state.loginId = payload.login.id;
    setBadge('warn', 'Waiting for sign-in');
    setOverlay(
      'loading',
      'Waiting for sign-in…',
      'Use the live screen below. Keep this tab open until the account is connected.',
    );

    pollStatus();
    state.statusTimer = setInterval(pollStatus, 1400);
    fetchFrame();
    state.frameTimer = setInterval(fetchFrame, 800);
  } catch (error) {
    state.finished = true;
    stopTimers();
    setBadge('err', 'Login failed');
    setOverlay('error', 'Could not open the login window', error.message);
  }
}

async function pollStatus() {
  if (!state.loginId || state.finished) return;

  try {
    const response = await fetch(
      `/api/login/browser/${encodeURIComponent(state.loginId)}`,
      { credentials: 'same-origin' },
    );
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401) {
        showAuthRequired();
        return;
      }
      throw new Error(payload?.error?.message || `Status check failed (${response.status})`);
    }

    const login = payload.login;
    if (login.status === 'validating') {
      setBadge('warn', 'Verifying account…');
      hint.textContent = `Session found. Verifying the ${providerLabel} account…`;
    } else if (login.status === 'ready') {
      state.finished = true;
      stopTimers();
      setBadge('ok', 'Connected');
      hint.textContent = 'Account connected. You can close this tab.';
      const label = login.account?.name || `${providerLabel} account`;
      setOverlay('success', 'Account connected', `${label} is now part of your pool.`);
      try {
        channel?.postMessage({ type: 'connected', account: label });
      } catch {
        // Ignore.
      }
      setTimeout(() => {
        try {
          window.close();
        } catch {
          // Ignore.
        }
      }, 2600);
    } else if (login.status === 'error') {
      state.finished = true;
      stopTimers();
      setBadge('err', 'Login failed');
      setOverlay('error', 'Login failed', login.error || 'The session could not be verified.');
    } else if (login.status === 'cancelled') {
      state.finished = true;
      stopTimers();
      setBadge('muted', 'Cancelled');
      setOverlay('muted', 'Login cancelled', 'This browser session was cancelled.');
    } else {
      setBadge('warn', 'Waiting for sign-in');
    }
  } catch {
    // Transient error; the next tick retries.
  }
}

async function fetchFrame() {
  if (!state.loginId || state.finished || state.frameBusy) return;
  state.frameBusy = true;

  try {
    const response = await fetch(
      `/api/login/browser/${encodeURIComponent(state.loginId)}/frame`,
      { credentials: 'same-origin' },
    );
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401) {
        showAuthRequired();
        return;
      }
      throw new Error(payload?.error?.message || `Frame failed (${response.status})`);
    }

    if (payload.image) {
      state.frameWidth = payload.width || 0;
      state.frameHeight = payload.height || 0;
      frame.src = `data:image/jpeg;base64,${payload.image}`;
      overlay.classList.add('hidden');
      meta.textContent = state.frameWidth
        ? `${state.frameWidth}×${state.frameHeight} · live`
        : 'live';
    }
  } catch (error) {
    meta.textContent = 'waiting for screen…';
  } finally {
    state.frameBusy = false;
  }
}

async function postInput(input) {
  if (!state.loginId || state.finished) return;

  try {
    await fetch(
      `/api/login/browser/${encodeURIComponent(state.loginId)}/input`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
  } catch {
    // Input is best-effort; the next frame shows the result.
  }
}

function imagePoint(event) {
  const rect = frame.getBoundingClientRect();
  // The sign-in image is sized to hug its content (no letterbox), so the
  // rendered box == the visible screen. Map the click through the box onto
  // the remote coordinate space, which is the screenshot's own pixels.
  const targetW = frame.naturalWidth || state.frameWidth || rect.width;
  const targetH = frame.naturalHeight || state.frameHeight || rect.height;
  if (!targetW || !targetH) return { x: 0, y: 0 };
  return {
    x: Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * targetW)),
    y: Math.max(0, Math.round(((event.clientY - rect.top) / rect.height) * targetH)),
  };
}

frame.addEventListener('click', (event) => {
  const point = imagePoint(event);
  state.lastX = point.x;
  state.lastY = point.y;
  frame.focus();
  postInput({ type: 'click', x: point.x, y: point.y });
});

frame.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  if (
    ['Enter', 'Tab', 'Backspace', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
      event.key,
    )
  ) {
    event.preventDefault();
    postInput({ type: 'key', key: event.key });
    return;
  }

  if (event.key.length === 1) {
    event.preventDefault();
    postInput({ type: 'text', text: event.key });
  }
});

frame.addEventListener('paste', (event) => {
  const text = event.clipboardData?.getData('text') || '';
  if (!text) return;
  event.preventDefault();
  postInput({ type: 'text', text });
});

frame.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    postInput({
      type: 'scroll',
      x: state.lastX,
      y: state.lastY,
      deltaY: event.deltaY,
    });
  },
  { passive: false },
);

$('#refreshBtn').addEventListener('click', () => fetchFrame());

$('#cancelBtn').addEventListener('click', async () => {
  if (!state.loginId || state.finished) {
    window.close();
    return;
  }

  state.finished = true;
  stopTimers();
  try {
    await fetch(
      `/api/login/browser/${encodeURIComponent(state.loginId)}`,
      { method: 'DELETE', credentials: 'same-origin', keepalive: true },
    );
  } catch {
    // Ignore.
  }
  setBadge('muted', 'Cancelled');
  setOverlay('muted', 'Login cancelled', 'The temporary browser session was closed.');
  setTimeout(() => {
    try {
      window.close();
    } catch {
      // Ignore.
    }
  }, 1200);
});

window.addEventListener('pagehide', () => {
  if (!state.loginId || state.finished) return;
  state.finished = true;
  stopTimers();
  try {
    fetch(`/api/login/browser/${encodeURIComponent(state.loginId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      keepalive: true,
    });
  } catch {
    // Ignore.
  }
});

startLogin();
