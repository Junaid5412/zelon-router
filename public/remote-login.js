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
const providerParam = new URLSearchParams(location.search).get('provider') || 'claude';
const provider = ['claude', 'deepseek', 'zai', 'qwen', 'chatgpt'].includes(providerParam)
  ? providerParam
  : 'claude';
const providerLabel =
  { claude: 'Claude', deepseek: 'DeepSeek', zai: 'Z.ai', qwen: 'Qwen', chatgpt: 'ChatGPT' }[provider] ||
  'Claude';
// When opened as the compact VPS popup window, render a small centered card.
const compact = new URLSearchParams(location.search).get('compact') === '1';
// Re-login of an existing account (only its session is refreshed).
const reloginAccountId = new URLSearchParams(location.search).get('account') || '';
const autofillId = new URLSearchParams(location.search).get('fill') || '';
if (compact) document.getElementById('remotePage')?.classList.add('compact');
const phone = window.matchMedia('(max-width: 700px)').matches;
const titleEl = document.getElementById('remoteTitle');
if (titleEl) titleEl.textContent = reloginAccountId ? `Re-login ${name || providerLabel}` : `Sign in to ${providerLabel}`;
document.title = `${providerLabel} browser login · Zelon Router`;
const frameImg = document.getElementById('frame');
if (frameImg) frameImg.alt = `Live ${providerLabel} login window`;
if (phone) {
  const hintEl = document.getElementById('remoteHint');
  if (hintEl) hintEl.textContent = 'Tap a field on the screen, type in the box below, then Send. Hold a piece for a moment to drag it.';
}

// Ask the router for a page the size of this screen so the site shows its
// phone layout and the stream stays readable.
function requestedViewport() {
  const stage = document.getElementById('stage');
  const width = Math.round((stage?.clientWidth || window.innerWidth) - 0);
  if (phone) {
    const height = Math.round(Math.max(520, Math.min(900, window.innerHeight - 250)));
    return { width: Math.max(320, Math.min(width, 480)), height, mobile: true };
  }
  return null;
}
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
      body: JSON.stringify({ name, provider, viewport: requestedViewport(), ...(reloginAccountId ? { accountId: reloginAccountId } : {}), ...(autofillId ? { autofillId } : {}) }),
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
    state.frameTimer = setInterval(fetchFrame, 650);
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
      const label = login.account?.name || `${providerLabel} account`;
      if (reloginAccountId) {
        hint.textContent = 'Session refreshed. You can close this tab.';
        setOverlay('success', 'Re-login done', `${label} is signed in again and back in the pool.`);
      } else {
        hint.textContent = 'Account connected. You can close this tab.';
        setOverlay('success', 'Account connected', `${label} is now part of your pool.`);
      }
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
    const response = await fetch(
      `/api/login/browser/${encodeURIComponent(state.loginId)}/input`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    setTimeout(fetchFrame, 220);
    return await response.json().catch(() => null);
  } catch {
    // Input is best-effort; the next frame shows the result.
    return null;
  }
}

function showTapDot(event) {
  const stage = document.getElementById('stage');
  const box = stage.getBoundingClientRect();
  const dot = document.createElement('span');
  dot.className = 'tap-dot';
  dot.style.left = `${event.clientX - box.left}px`;
  dot.style.top = `${event.clientY - box.top}px`;
  stage.appendChild(dot);
  setTimeout(() => dot.remove(), 520);
}

function imagePoint(event) {
  const rect = frame.getBoundingClientRect();
  // The sign-in image is sized to hug its content (no letterbox), so the
  // rendered box == the visible screen. Map the click through the box onto
  // the remote coordinate space, which is the screenshot's own pixels.
  const targetW = state.frameWidth || frame.naturalWidth || rect.width;
  const targetH = state.frameHeight || frame.naturalHeight || rect.height;
  if (!targetW || !targetH) return { x: 0, y: 0 };
  return {
    x: Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * targetW)),
    y: Math.max(0, Math.round(((event.clientY - rect.top) / rect.height) * targetH)),
  };
}

// ---- Pointer input: click, drag (captcha pieces, sliders), tap, swipe ----
// Inputs are sent in order through one queue; drag moves are merged so the
// router only gets the latest position while a request is in flight.
let inputChain = Promise.resolve();
let pendingMove = null;
let fastTimer = null;

function sendQueued(input) {
  const run = inputChain.then(() => postInput(input));
  inputChain = run.catch(() => null);
  return run;
}

function queueMove(point, pointer) {
  if (pendingMove) {
    pendingMove.x = point.x;
    pendingMove.y = point.y;
    return;
  }
  pendingMove = { type: 'move', x: point.x, y: point.y, pointer };
  inputChain = inputChain
    .then(() => {
      const move = pendingMove;
      pendingMove = null;
      return move ? postInput(move) : null;
    })
    .catch(() => null);
}

// Faster screen updates while something is being dragged.
function fastFrames(on) {
  clearInterval(fastTimer);
  fastTimer = on ? setInterval(fetchFrame, 160) : null;
}

const stage = document.getElementById('stage');
let dragDot = null;
function showDragDot(event) {
  const box = stage.getBoundingClientRect();
  if (!dragDot) {
    dragDot = document.createElement('span');
    dragDot.className = 'drag-dot';
    stage.appendChild(dragDot);
  }
  dragDot.style.left = `${event.clientX - box.left}px`;
  dragDot.style.top = `${event.clientY - box.top}px`;
}
function hideDragDot() {
  dragDot?.remove();
  dragDot = null;
}

const dragBtn = document.getElementById('dragBtn');
let dragMode = false;
dragBtn?.addEventListener('click', () => {
  dragMode = !dragMode;
  dragBtn.setAttribute('aria-pressed', String(dragMode));
  hint.textContent = dragMode
    ? 'Drag mode: press on a piece and move your finger or mouse to drag it.'
    : phone
      ? 'Tap a field on the screen, type in the box below, then Send. Hold a piece for a moment to drag it.'
      : 'Click to interact. Press and move the mouse to drag.';
});

frame.addEventListener('dragstart', (event) => event.preventDefault());
frame.addEventListener('contextmenu', (event) => event.preventDefault());

const gesture = {
  id: null,
  type: '',
  startX: 0,
  startY: 0,
  lastY: 0,
  moved: false,
  dragging: false,
  holdTimer: null,
  scroll: 0,
  scrollTimer: null,
};

function flushScroll() {
  gesture.scrollTimer = null;
  if (!gesture.scroll) return;
  const deltaY = gesture.scroll;
  gesture.scroll = 0;
  sendQueued({ type: 'scroll', x: state.lastX || 10, y: state.lastY || 10, deltaY });
}

function startDrag(event, pointer) {
  if (gesture.dragging) return;
  gesture.dragging = true;
  stage.classList.add('dragging');
  const point = imagePoint({ clientX: gesture.startX, clientY: gesture.startY });
  state.lastX = point.x;
  state.lastY = point.y;
  showDragDot({ clientX: gesture.startX, clientY: gesture.startY });
  sendQueued({ type: 'down', x: point.x, y: point.y, pointer });
  fastFrames(true);
  if (pointer === 'touch') navigator.vibrate?.(12);
}

frame.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || gesture.id !== null) return;
  event.preventDefault();
  gesture.id = event.pointerId;
  gesture.type = event.pointerType;
  gesture.startX = event.clientX;
  gesture.startY = event.clientY;
  gesture.lastY = event.clientY;
  gesture.moved = false;
  gesture.dragging = false;
  try {
    frame.setPointerCapture(event.pointerId);
  } catch {
    // Older browsers: events still arrive while over the image.
  }
  if (event.pointerType === 'mouse' || event.pointerType === 'pen' || dragMode) {
    // Mouse: every press is a real press, so drags just work.
    startDrag(event, event.pointerType === 'mouse' ? 'mouse' : 'touch');
  } else {
    // Touch: hold still for a moment to grab and drag; otherwise tap/swipe.
    gesture.holdTimer = setTimeout(() => {
      if (!gesture.moved && gesture.id !== null) startDrag(event, 'touch');
    }, 320);
  }
});

frame.addEventListener('pointermove', (event) => {
  if (event.pointerId !== gesture.id) return;
  const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
  if (!gesture.moved && distance > 6) gesture.moved = true;
  if (gesture.dragging) {
    event.preventDefault();
    const point = imagePoint(event);
    state.lastX = point.x;
    state.lastY = point.y;
    showDragDot(event);
    queueMove(point, gesture.type === 'mouse' ? 'mouse' : 'touch');
    return;
  }
  if (gesture.type !== 'mouse' && gesture.moved) {
    // Swipe = scroll the remote page.
    clearTimeout(gesture.holdTimer);
    const rect = frame.getBoundingClientRect();
    const ratio = (state.frameHeight || rect.height) / rect.height;
    gesture.scroll += (gesture.lastY - event.clientY) * ratio * 1.6;
    gesture.lastY = event.clientY;
    if (!gesture.scrollTimer) gesture.scrollTimer = setTimeout(flushScroll, 90);
  }
});

async function endGesture(event, cancelled = false) {
  if (event.pointerId !== gesture.id) return;
  clearTimeout(gesture.holdTimer);
  const wasDragging = gesture.dragging;
  const moved = gesture.moved;
  const pointerType = gesture.type;
  gesture.id = null;
  gesture.dragging = false;
  stage.classList.remove('dragging');
  hideDragDot();
  fastFrames(false);

  const point = imagePoint(event);
  if (wasDragging) {
    state.lastX = point.x;
    state.lastY = point.y;
    if (moved) queueMove(point, pointerType === 'mouse' ? 'mouse' : 'touch');
    const result = await sendQueued({ type: 'up', x: point.x, y: point.y, pointer: pointerType === 'mouse' ? 'mouse' : 'touch' });
    if (!moved) showTapDot(event);
    if (pointerType === 'mouse') frame.focus();
    else if (result?.editable && !moved) typeInput.focus({ preventScroll: true });
    setTimeout(fetchFrame, 120);
    return;
  }
  if (cancelled || moved) return;
  // Quick touch tap.
  state.lastX = point.x;
  state.lastY = point.y;
  showTapDot(event);
  const result = await sendQueued({ type: phone ? 'tap' : 'click', x: point.x, y: point.y });
  if (result?.editable) typeInput.focus({ preventScroll: true });
}

frame.addEventListener('pointerup', (event) => endGesture(event));
frame.addEventListener('pointercancel', (event) => endGesture(event, true));

// ---- Typing bar (works with phone keyboards) ----
const typeForm = document.getElementById('typeForm');
const typeInput = document.getElementById('typeInput');
const typeEye = document.getElementById('typeEye');

typeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = typeInput.value;
  if (!text) {
    await postInput({ type: 'key', key: 'Enter' });
    return;
  }
  typeInput.value = '';
  await postInput({ type: 'text', text });
});

typeEye.addEventListener('click', () => {
  const hidden = typeInput.type === 'password';
  typeInput.type = hidden ? 'text' : 'password';
  typeEye.classList.toggle('off', !hidden);
  typeEye.setAttribute('aria-label', hidden ? 'Hide text' : 'Show text');
  typeInput.focus({ preventScroll: true });
});

document.querySelectorAll('.type-key').forEach((button) => {
  // Keep the phone keyboard open while pressing the helper keys.
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', async () => {
    if (button.hasAttribute('data-clear')) {
      await postInput({ type: 'clear' });
      return;
    }
    const key = button.dataset.key;
    if (key === 'Enter' && typeInput.value) {
      const text = typeInput.value;
      typeInput.value = '';
      await postInput({ type: 'text', text });
    }
    await postInput({ type: 'key', key });
  });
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
