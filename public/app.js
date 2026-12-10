import { initializeNavigation, closeDrawer } from './navigation.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const PAGES = {
  overview: {
    title: 'Overview',
    subtitle: 'Monitor routing activity and account availability.',
  },
  accounts: {
    title: 'Accounts',
    subtitle: 'Connect and manage free Claude and DeepSeek web sessions.',
  },
  keys: {
    title: 'API Keys',
    subtitle: 'Control which clients can reach your OpenAI-compatible endpoint.',
  },
  combos: {
    title: 'Combos',
    subtitle: 'Model combos, smart fallback and image routing.',
  },
  memory: {
    title: 'Memory',
    subtitle: 'Saved notes and chat history for each API key and its users.',
  },
  playground: {
    title: 'Playground',
    subtitle: 'Test the pool without writing any code.',
  },
  logs: {
    title: 'Logs',
    subtitle: 'Every routed request, success and failure.',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Routing strategy, cooldowns and defaults.',
  },
  security: {
    title: 'Security',
    subtitle: 'Encryption, IP blocklist, and the full security audit trail.',
  },
};

function lineIcon(path) {
  return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}
const ICON = {
  edit: lineIcon('M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z M13.5 7.5l3 3'),
  image: lineIcon('M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01'),
  memory: lineIcon('M9 4a3 3 0 0 0-3 3v.2A3 3 0 0 0 4 10a3 3 0 0 0 1 5.2V16a3 3 0 0 0 3 3h1m6-15a3 3 0 0 1 3 3v.2A3 3 0 0 1 20 10a3 3 0 0 1-1 5.2V16a3 3 0 0 1-3 3h-1M12 4v15'),
  close: lineIcon('m6 6 12 12M18 6 6 18'),
  upload: lineIcon('M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4'),
  download: lineIcon('M12 3v13m-5-5 5 5 5-5M4 17v3h16v-3'),
  browser: lineIcon('M3 5h18v14H3zM3 9h18'),

  users:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 5.5a3 3 0 0 1 0 5.8"/><path d="M17.5 14.2A5.5 5.5 0 0 1 21 19"/></svg>',
  bolt:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4.5 13.5H11l-1 8.5L20 10.5h-6.5L13 2Z"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  chat:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5H6l-3 2 1-4.2A8.5 8.5 0 1 1 21 12Z"/><path d="M8 11h.01M12 11h.01M16 11h.01"/></svg>',
  key:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.4-8.4"/><path d="m16.5 6.5 2.2 2.2"/><path d="m14 9 2.2 2.2"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6.5 7l.8 12a1 1 0 0 0 1 .9h7.4a1 1 0 0 0 1-.9l.8-12"/><path d="M10 11v5M14 11v5"/></svg>',
  pulse:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-7 4 14 2.5-7h5"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  refresh:
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 4v7h-7"/></svg>',
};

const state = {
  data: null,
  security: null,
  page: 'overview',
  refreshing: false,
  errorsOnly: false,
  trafficHours: 24,
  authRequired: false,
  selectedAccounts: new Set(),
  chat: {
    messages: [],
    busy: false,
    model: localStorage.getItem('zr_pg_model') || 'auto',
    effort: localStorage.getItem('zr_pg_effort') || 'auto',
    sessionId: localStorage.getItem('zr_pg_session') || '',
    system: localStorage.getItem('zr_pg_system') || '',
    showSystem: false,
    // Files waiting to be sent. Kept only in this tab's memory: never saved to
    // localStorage or disk, and wiped when the page is closed or chat cleared.
    pending: [],
  },
};

function newChatSessionId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `s_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
}

/* ------------------------------------------------------------
   Helpers
   ------------------------------------------------------------ */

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

function toMs(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function fmtNum(value) {
  const number = Number(value) || 0;
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(1)}k`;
  return String(number);
}

function fmtClock(value) {
  const ms = toMs(value);
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function fmtLatency(ms) {
  const value = Number(ms) || 0;
  if (!value) return '—';
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function timeAgo(value) {
  const ms = toMs(value);
  if (!ms) return 'never';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function fmtCooldown(ms) {
  const minutes = Math.ceil((Number(ms) || 0) / 60_000);
  if (minutes <= 0) return 'now';
  if (minutes >= 1440) return `${Math.round(minutes / 1440)}d`;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours}h ${rest}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

function fmtUptime(seconds) {
  const total = Number(seconds) || 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${total % 60}s`;
  return `${total}s`;
}

function truncateText(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function initials(name) {
  return (
    String(name || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join('') || '?'
  );
}

const AVATAR_PALETTE = [
  ['#d97757', '#c4613f'],
  ['#c7955b', '#b07f45'],
  ['#7f9f7a', '#6b8b66'],
  ['#7d93b0', '#687e9b'],
  ['#a7829e', '#906b87'],
  ['#b9886f', '#a3735b'],
  ['#6f9e98', '#5c8a84'],
  ['#c27c7c', '#ab6767'],
];

// Clean one-letter avatar: the account's email or name, tinted per account.
function avatarHTML(account) {
  let label = String(account?.orgName || account?.name || '').trim();
  label = label.replace(/['’]s organi[sz]ation$/i, '').trim();
  if (label.includes('@')) label = label.split('@')[0];
  const letter = (label.match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase();
  let hash = 2166136261;
  for (const ch of String(account?.id || label)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  const [a, b] = AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
  const provider = providerOf(account);
  return `<div class="avatar avatar-v2" style="--av-a:${a};--av-b:${b}" aria-hidden="true">${esc(letter)}<i class="avatar-provider ${provider}" title="${esc(providerName(provider))}"></i></div>`;
}

const PROVIDER_META = {
  claude: {
    label: 'Claude',
    loginUrl: 'https://claude.ai/login',
    tokenLabel: 'sessionKey cookie',
    divider: 'or paste a sessionKey',
    placeholder: 'sk-ant-sid01-...  (one per line to add several accounts)',
    hint: 'DevTools → Application → Cookies → claude.ai → <code>sessionKey</code>',
    subtitle: 'Sign in with the browser, or paste a sessionKey cookie.',
  },
  deepseek: {
    label: 'DeepSeek',
    loginUrl: 'https://chat.deepseek.com/sign_in',
    tokenLabel: 'userToken',
    divider: 'or paste a userToken',
    placeholder: 'userToken value from chat.deepseek.com  (one per line)',
    hint: 'DevTools → Application → Local Storage → chat.deepseek.com → <code>userToken</code> → copy <code>value</code>',
    subtitle: 'Sign in with the browser, or paste the chat.deepseek.com userToken.',
  },
  zai: {
    label: 'Z.ai',
    loginUrl: 'https://chat.z.ai/',
    tokenLabel: 'access token',
    divider: 'or paste an access token',
    placeholder: 'Bearer token from chat.z.ai  (one per line)',
    hint: 'Sign in at chat.z.ai. Use browser login, or paste the token from <code>/api/v1/auths/</code>.',
    subtitle: 'Sign in with the browser, or paste a Z.ai account token.',
  },
  qwen: {
    label: 'Qwen',
    loginUrl: 'https://chat.qwen.ai/',
    tokenLabel: 'refresh token',
    divider: 'or paste a refresh token',
    placeholder: 'refresh_token value from chat.qwen.ai  (one per line)',
    hint: 'DevTools → Application → Cookies → qwen.ai → <code>refresh_token</code>',
    subtitle: 'Sign in with the browser, or paste a Qwen refresh token.',
  },
  chatgpt: {
    label: 'ChatGPT',
    loginUrl: 'https://chatgpt.com/',
    tokenLabel: 'session cookie',
    divider: 'or paste a session cookie',
    placeholder: '__Secure-next-auth.session-token value  (one per line)',
    hint: 'DevTools → Application → Cookies → chatgpt.com → <code>__Secure-next-auth.session-token</code>',
    subtitle: 'Sign in with the browser, or paste the ChatGPT session cookie.',
  },
};

function providerOf(account) {
  const provider = String(account?.provider || '').toLowerCase();
  return PROVIDER_META[provider] ? provider : 'claude';
}

function providerName(provider) {
  return PROVIDER_META[provider]?.label || 'Claude';
}

function providerSignInUrl(provider) {
  return PROVIDER_META[provider]?.loginUrl || PROVIDER_META.claude.loginUrl;
}

function statusBadge(account) {
  const map = {
    healthy: ['ok', 'Healthy'],
    cooldown: ['warn', 'Cooling'],
    reauth: ['err', 'Re-auth'],
    access_denied: ['warn', 'Access denied'],
    unverified: ['warn', 'Unverified'],
    disabled: ['muted', 'Disabled'],
  };
  const [tone, label] = map[account.status] || map.disabled;
  const suffix =
    account.status === 'cooldown' && account.cooldownMs
      ? ` · ${fmtCooldown(account.cooldownMs)}`
      : '';
  return `<span class="badge ${tone}"><i></i>${esc(label + suffix)}</span>`;
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.confirm !== undefined) headers['x-confirm-password'] = options.confirm;

  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    credentials: 'same-origin',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = new Error(
      payload?.error?.message || `Request failed (${response.status})`,
    );
    error.code = payload?.error?.code;
    error.status = response.status;
    throw error;
  }
  return payload;
}

/* ---------- Password-protected confirmation for anything destructive ----------
   Shows what will be deleted, asks for the admin password, and runs the action
   with that password (the server checks it again). Wrong password keeps the
   dialog open with the error; nothing is deleted. */
function dangerConfirm({ title, message, details = [], confirmLabel = 'Delete', run }) {
  return new Promise((resolve) => {
    const needsPassword = Boolean(state.data?.server?.adminAuth);
    const overlay = document.createElement('div');
    overlay.className = 'danger-overlay';
    overlay.innerHTML = `
      <div class="danger-box" role="alertdialog" aria-modal="true" aria-labelledby="dangerTitle" aria-describedby="dangerMsg">
        <div class="danger-icon" aria-hidden="true">${lineIcon('M12 9v4m0 4h.01M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z')}</div>
        <h2 id="dangerTitle">${esc(title)}</h2>
        <p id="dangerMsg">${esc(message)}</p>
        ${details.length ? `<ul class="danger-list">${details.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}
        <form class="danger-form" autocomplete="off">
          ${
            needsPassword
              ? `<label class="danger-label" for="dangerPass">Admin password</label>
                 <div class="danger-pass">
                   <input id="dangerPass" type="password" autocomplete="current-password" placeholder="Enter your admin password" required>
                   <button type="button" class="danger-eye" aria-label="Show password">${lineIcon('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z')}</button>
                 </div>`
              : `<label class="checkline"><input type="checkbox" id="dangerAck" required> I understand this cannot be undone</label>`
          }
          <div class="danger-error hidden" role="alert"></div>
          <div class="danger-actions">
            <button type="button" class="btn ghost" data-cancel>Cancel</button>
            <button type="submit" class="btn danger-solid" ${needsPassword ? 'disabled' : 'disabled'}>${esc(confirmLabel)}</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(overlay);
    const form = overlay.querySelector('form');
    const submit = form.querySelector('[type=submit]');
    const errorBox = overlay.querySelector('.danger-error');
    const pass = overlay.querySelector('#dangerPass');
    const ack = overlay.querySelector('#dangerAck');
    const previousFocus = document.activeElement;

    const finish = (value) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      previousFocus?.focus?.();
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        finish(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay || event.target.closest('[data-cancel]')) finish(false);
    });
    const sync = () => {
      submit.disabled = needsPassword ? !pass.value : !ack.checked;
    };
    (pass || ack).addEventListener('input', sync);
    ack?.addEventListener('change', sync);
    overlay.querySelector('.danger-eye')?.addEventListener('click', () => {
      pass.type = pass.type === 'password' ? 'text' : 'password';
      pass.focus();
    });
    setTimeout(() => (pass || overlay.querySelector('[data-cancel]')).focus(), 30);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.classList.add('hidden');
      submit.disabled = true;
      const label = submit.textContent;
      submit.textContent = 'Checking…';
      try {
        await run(needsPassword ? pass.value : 'confirm');
        finish(true);
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove('hidden');
        submit.textContent = label;
        if (pass) {
          pass.value = '';
          pass.focus();
        }
        sync();
      }
    });
  });
}

function toast(message, tone = 'info') {
  const host = $('#toasts');
  if (!host) return;
  const element = document.createElement('div');
  element.className = `toast ${tone}`;
  element.innerHTML = `<span class="toast-dot"></span><span>${esc(message)}</span>`;
  host.appendChild(element);
  setTimeout(() => {
    element.classList.add('out');
    setTimeout(() => element.remove(), 240);
  }, 4200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard', 'success');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      if (!document.execCommand('copy')) throw new Error('Copy unavailable');
      toast('Copied to clipboard', 'success');
    } catch {
      toast('Could not copy automatically', 'error');
    }
    area.remove();
  }
}

function openModal(html, options = {}) {
  const root = $('#modalRoot');
  const previousFocus = document.activeElement;
  $('#appRoot').inert = true;
  root.innerHTML = `<div class="modal-backdrop"><div class="modal ${options.wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dialogTitle" tabindex="-1">${html}</div></div>`;
  document.body.classList.add('modal-open');

  const backdrop = $('.modal-backdrop', root);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.innerHTML = '';
    $('#appRoot').inert = false;
    (previousFocus?.isConnected ? previousFocus : $('#pageTitle')).focus({ preventScroll: true });
    document.body.classList.remove('modal-open');
    document.removeEventListener('keydown', onKey);
    if (options.onClose) {
      try {
        options.onClose();
      } catch {
        // Ignore cleanup errors.
      }
    }
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
    if (event.key === 'Tab') {
      const fields = $$('button:not(:disabled),a[href],input:not(:disabled),textarea,select,summary', root)
        .filter(el => el.getClientRects().length);
      const boundary = event.shiftKey ? fields[0] : fields.at(-1);
      if (document.activeElement === boundary) {
        event.preventDefault();
        (event.shiftKey ? fields.at(-1) : fields[0]).focus();
      }
    }
  };

  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  $$('[data-close]', root).forEach((button) => {
    button.addEventListener('click', close);
  });

  // Label the dialog by its own heading without renaming ids that the dialog code relies on.
  const heading = $('h2', root);
  if (heading) {
    if (!heading.id) heading.id = 'dialogTitle';
    $('.modal', root).setAttribute('aria-labelledby', heading.id);
  }
  $('.modal', root).focus();
  if (options.onMount) options.onMount({ root, close });
  return close;
}

/* ------------------------------------------------------------
   Data & routing
   ------------------------------------------------------------ */

async function refresh(options = {}) {
  const background = options.background === true;
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const data = await api('/api/state');
    data.server.baseUrl = location.origin + '/v1';
    state.data = data;
    const accountIds = new Set(data.accounts.map((account) => account.id));
    for (const id of state.selectedAccounts) {
      if (!accountIds.has(id)) state.selectedAccounts.delete(id);
    }
    state.authRequired = false;
    hideLogin();
    showApp();
    $('#logoutBtn')?.classList.toggle('hidden', !data.server?.adminAuth);
    $('#topLogoutBtn')?.classList.toggle('hidden', !data.server?.adminAuth);
    if (
      state.chat.model !== 'auto' &&
      !(data.settings?.combos || []).some((combo) => `combo/${combo.id}` === state.chat.model) &&
      !data.models?.some(
        (model) => model.id === state.chat.model || model.web === state.chat.model,
      )
    ) {
      state.chat.model = 'auto';
    }
    const effortIds = new Set([
      'auto',
      ...(data.effortOptions || []).map((option) => option.id),
    ]);
    if (!effortIds.has(state.chat.effort)) {
      state.chat.effort = 'auto';
    }
    renderSidebar();
    renderEndpoint();
    // Re-draw the page only when something actually changed. The playground is
    // never re-drawn by the background refresh (it would wipe what you type).
    const signature = pageSignature(data);
    const pageChanged = state.renderedPage !== state.page;
    if (!background || pageChanged || (state.page !== 'playground' && signature !== state.renderedSignature)) {
      state.renderedSignature = signature;
      state.renderedPage = state.page;
      renderCurrentPage();
    }
  } catch (error) {
    if (error.code === 'admin_auth') {
      state.authRequired = true;
      showLogin();
    } else {
      showApp();
      if (!state.data) renderFatal(error);
      else toast(error.message, 'error');
    }
  } finally {
    state.refreshing = false;
  }
}

// Cheap fingerprint of what the pages show; ignores ever-changing clocks.
function pageSignature(data) {
  try {
    return JSON.stringify(data, (key, value) =>
      key === 'now' || key === 'serverTime' || key === 'uptime' || key === 'uptimeSeconds' ? undefined : value,
    );
  } catch {
    return String(Math.random());
  }
}

function showApp() {
  $('#appRoot')?.classList.remove('hidden');
}

function hideLogin() {
  const gate = $('#authGate');
  if (!gate) return;
  gate.classList.add('hidden');
  gate.innerHTML = '';
}

function showLogin() {
  const gate = $('#authGate');
  if (!gate) return;

  closeDrawer();
  $('#appRoot')?.classList.add('hidden');
  gate.classList.remove('hidden');
  gate.innerHTML = `
    <div class="auth-card auth-glass">
      <div class="auth-brand">
        <div class="auth-logo-ring" aria-hidden="true">
          <img src="/favicon.svg" width="40" height="40" alt="">
        </div>
        <span class="auth-kicker">Zelon Router</span>
        <h1>Admin access</h1>
      </div>

      <form class="auth-form" id="loginForm" autocomplete="on">
        <label class="auth-label" for="loginToken">Admin token</label>
        <div class="auth-input-wrap">
          <svg class="auth-input-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>
          <input id="loginToken" name="token" type="password" autocomplete="current-password" placeholder="Enter token" required spellcheck="false">
          <button class="auth-eye" id="loginEye" type="button" aria-label="Show token">show</button>
        </div>
        <div class="auth-error hidden" id="loginError"></div>
        <button class="auth-submit auth-glow" id="loginSubmit" type="submit">Unlock</button>
      </form>
    </div>`;

  const form = $('#loginForm', gate);
  const input = $('#loginToken', gate);
  const errorBox = $('#loginError', gate);
  const submit = $('#loginSubmit', gate);
  const eye = $('#loginEye', gate);

  requestAnimationFrame(() => input.focus());

  eye.addEventListener('click', () => {
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    eye.textContent = showing ? 'show' : 'hide';
    eye.setAttribute('aria-label', showing ? 'Show token' : 'Hide token');
    input.focus();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const token = input.value.trim();
    if (!token) {
      errorBox.textContent = 'Enter the admin token.';
      errorBox.classList.remove('hidden');
      input.focus();
      return;
    }

    errorBox.classList.add('hidden');
    submit.disabled = true;
    submit.classList.add('loading');
    submit.textContent = 'Unlocking…';

    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          payload?.error?.message || `Login failed (${response.status})`,
        );
      }

      input.value = '';
      hideLogin();
      state.authRequired = false;
      await refresh();
      if (state.authRequired) {
        errorBox.textContent = 'Login succeeded, but the dashboard is still locked. Check ADMIN_TOKEN on the server.';
        errorBox.classList.remove('hidden');
      }
    } catch (error) {
      errorBox.textContent = error.message || 'Could not unlock the dashboard.';
      errorBox.classList.remove('hidden');
      input.select();
    } finally {
      submit.disabled = false;
      submit.classList.remove('loading');
      submit.textContent = 'Unlock';
    }
  });
}

function renderSidebar() {
  const data = state.data;
  if (!data) return;
  const total = data.accounts.length;
  const healthy = data.accounts.filter((account) => account.status === 'healthy').length;
  $('#sidebarStatusTitle').textContent = total
    ? `${healthy}/${total} accounts ready`
    : 'No accounts yet';
  $('#sidebarStatusText').textContent = total
    ? `${data.keys.length} API key${data.keys.length === 1 ? '' : 's'} · online`
    : 'Add a session to get started';
  $('#versionLabel').textContent = `v${data.server.version}`;
}

function renderEndpoint() {
  if (state.data?.server?.baseUrl) {
    const endpointText = $('#endpointText');
    if (endpointText) endpointText.textContent = state.data.server.baseUrl;
  }
}

function renderFatal(error) {
  const view = $('#view');
  if (!view) return;
  view.innerHTML = `
    <div class="fatal card">
      <h2>Cannot reach the router</h2>
      <p>${esc(error.message)}</p>
      <button class="btn primary" data-action="reload">Try again</button>
    </div>`;
}

function navigate(page) {
  if (!Object.hasOwn(PAGES, page)) page = 'overview';
  closeDrawer();
  state.page = page;
  document.body.classList.toggle('on-playground', page === 'playground');
  $$('.nav-item').forEach((item) => {
    const active = item.dataset.nav === page;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  $('#pageTitle').textContent = $('#crumb').textContent = PAGES[page].title;
  $('#pageSubtitle').textContent = PAGES[page].subtitle;
  $('#overviewAction').hidden = page !== 'overview';
  document.title = PAGES[page].title + ' · Zelon Router';
  if (location.hash.slice(1) !== page) {
    const update = location.hash ? 'pushState' : 'replaceState';
    history[update](null, '', '#' + page);
  }
  renderCurrentPage(true);
  state.renderedPage = state.page;
  window.scrollTo(0, 0);
}

function renderCurrentPage(force = false) {
  if (!state.data) return;
  if (!force) {
    if (state.page === 'playground' && $('#pgMessages')) return;
    if (
      state.page === 'settings' &&
      document.activeElement &&
      document.activeElement.closest('#view')
    ) {
      return;
    }
  }

  switch (state.page) {
    case 'accounts':
      renderAccounts();
      break;
    case 'keys':
      renderKeys();
      break;
    case 'combos':
      renderCombosPage();
      break;
    case 'memory':
      renderMemoryPage();
      break;
    case 'playground':
      renderPlayground();
      break;
    case 'logs':
      renderLogs();
      break;
    case 'settings':
      renderSettings();
      break;
    case 'security':
      renderSecurity();
      break;
    default:
      renderOverview();
  }
}

/* ------------------------------------------------------------
   Overview
   ------------------------------------------------------------ */

function curlSnippet() {
  const base = state.data?.server?.baseUrl || 'http://localhost:9099/v1';
  return [
    `curl ${base}/chat/completions \\`,
    '  -H "Authorization: Bearer sk-zr-YOUR_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    '  -d \'{"model":"auto","messages":[{"role":"user","content":"Hello from my router"}]}\'',
  ].join('\n');
}

function statCard(options) {
  return `
    <div class="stat card">
      <div class="stat-icon ${options.tone}">${options.icon}</div>
      <div class="stat-body">
        <span class="stat-label">${esc(options.label)}</span>
        <strong class="stat-value">${options.value}${options.suffix || ''}</strong>
        <span class="stat-foot">${esc(options.foot)}</span>
      </div>
    </div>`;
}

function hourlyBuckets(logs) {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const buckets = [];
  for (let index = 23; index >= 0; index -= 1) {
    const at = new Date(now.getTime() - index * 3_600_000);
    buckets.push({
      at: at.getTime(),
      label: at.toLocaleTimeString([], { hour: '2-digit' }),
      count: 0,
    });
  }
  const start = buckets[0].at;
  for (const log of logs) {
    const at = toMs(log.at);
    const index = Math.floor((at - start) / 3_600_000);
    if (index >= 0 && index < 24) buckets[index].count += 1;
  }
  return buckets;
}

function healthRow(account) {
  return `
    <div class="health-row">
      <div class="identity">
        ${avatarHTML(account)}
        <div>
          <strong>${esc(account.name)}</strong>
          <span>${esc(
            account.orgName && account.orgName !== account.name
              ? account.orgName
              : `${providerName(providerOf(account))} account`,
          )}</span>
        </div>
      </div>
      <div class="health-meta">
        ${statusBadge(account)}
        <span class="health-when">${esc(timeAgo(account.stats.lastUsedAt))}</span>
      </div>
    </div>`;
}

const LIMIT_LABELS = {
  '5h': '5-hour limit',
  '7d': '7-day limit',
  five_hour: '5-hour limit',
  seven_day: '7-day limit',
};

function limitPercent(window) {
  const utilization = Number(window?.utilization) || 0;
  const percent = Math.max(0, Math.min(100, utilization * 100));
  if (percent > 0 && percent < 1) return '<1%';
  return `${percent >= 10 ? Math.round(percent) : percent.toFixed(1)}%`;
}

function limitTone(window) {
  const percent = (Number(window?.utilization) || 0) * 100;
  if (window?.status && window.status !== 'within_limit') return 'err';
  if (percent >= 90) return 'err';
  if (percent >= 70) return 'warn';
  return 'ok';
}

function fmtResetAt(epochSeconds) {
  const raw = Number(epochSeconds);
  if (!raw) return 'reset unknown';
  const ms = raw > 1e12 ? raw : raw * 1000;
  const diff = ms - Date.now();
  if (diff <= 0) return 'reset due';
  const minutes = Math.floor(diff / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `resets in ${days}d ${hours % 24}h`;
  if (hours > 0) return `resets in ${hours}h ${minutes % 60}m`;
  return `resets in ${Math.max(1, minutes)}m`;
}

function cacheSummary(cache) {
  if (!cache) return '';
  const read =
    cache.cache_read_input_tokens ??
    cache.cached_tokens ??
    cache.cache_read_tokens;
  const write =
    cache.cache_creation_input_tokens ?? cache.cache_write_tokens;

  const parts = [];
  if (read !== undefined && read !== null) parts.push(`read ${fmtNum(read)}`);
  if (write !== undefined && write !== null) parts.push(`write ${fmtNum(write)}`);
  return parts.length ? `Cache tokens · ${parts.join(' · ')}` : '';
}

function meterWidth(window) {
  const percent = (Number(window?.utilization) || 0) * 100;
  if (percent > 0 && percent < 1.5) return 1.5;
  return Math.max(0, Math.min(100, percent));
}

function accountUsageHTML(account) {
  const provider = providerOf(account);
  return `
    <div class="usage-account">
      <div class="usage-top">
        <strong>${esc(account.name)}</strong>
        <span class="pill subtle">${esc(
          provider !== 'claude'
            ? `${providerName(provider)} web`
            : account.usage?.representativeClaim?.replace('_', ' ') ||
                (account.usage ? account.usage.type || 'within limit' : 'no usage data'),
        )}</span>
      </div>
      ${
        provider !== 'claude'
          ? `<div class="usage-empty">${esc(providerName(provider))} free web accounts do not expose usage windows. Request and estimated token counters still update after each reply.</div>`
          : usageMetersHTML(account)
      }
      ${(() => { const c = cacheSummary(account.cache); return c ? `<div class="usage-cache">${esc(c)}</div>` : ''; })()}
    </div>`;
}

function usageMetersHTML(account, { detail = false } = {}) {
  const windows = account.usage?.windows || [];
  const cache = cacheSummary(account.cache);
  const empty = detail
    ? `<div class="usage-empty">No usage data yet — Test just sent a one-word check to read this account's limits. If the meters are still empty, Claude has not returned limit windows for this account yet; send any message and the meters will populate.</div>`
    : `<div class="usage-empty">No usage data yet — send one reply from this account to read its current Claude limits.</div>`;
  return `
    ${
      windows.length
        ? windows
            .map(
              (window) => `
        <div class="usage-meter">
          <div class="usage-meter-head">
            <span>${esc(LIMIT_LABELS[window.key] || window.key)}</span>
            <span>${esc(limitPercent(window))} · ${esc(fmtResetAt(window.resetsAt))}</span>
          </div>
          <div class="meter">
            <span class="${limitTone(window)}" style="width:${meterWidth(window)}%"></span>
          </div>
        </div>`,
            )
            .join('')
        : empty
    }
    ${cache ? `<div class="usage-cache">${esc(cache)}</div>` : ''}`;
}

function accountTokensHTML(account) {
  const input = Number(account.stats?.inputTokens) || 0;
  const output = Number(account.stats?.outputTokens) || 0;
  const cached = Number(account.stats?.cachedTokens) || 0;
  const saved = Number(account.stats?.savedTokens) || 0;
  const cache = cacheSummary(account.cache);
  // "Cached" only means something when the AI reports cache numbers itself.
  const reportsCache = cached > 0 || Number(account.cacheReports) > 0;

  return `
    <div class="token-account">
      <div class="token-top">
        <strong>${esc(account.name)}</strong>
        <span>${fmtNum(input + output)} total</span>
      </div>
      <div class="token-metrics">
        <div><span>Input</span><strong>↑ ${fmtNum(input)}</strong></div>
        <div><span>Output</span><strong>↓ ${fmtNum(output)}</strong></div>
        <div title="Tokens the router did not resend because it continued the same chat (only the new message was sent)."><span>Saved</span><strong class="tok-saved">♻ ${fmtNum(saved)}</strong></div>
        <div title="${reportsCache ? 'Tokens the AI read from its own prompt cache.' : 'This AI has not reported cache numbers.'}"><span>Cached</span><strong>${reportsCache ? `⚡ ${fmtNum(cached)}` : '<span class="tok-na">n/a</span>'}</strong></div>
      </div>
      ${cache ? `<div class="usage-cache">${esc(cache)}</div>` : ''}
    </div>`;
}

function logsTable(logs, emptyText = 'No requests yet.') {
  if (!logs.length) {
    return `<div class="small-empty">${esc(emptyText)}</div>`;
  }
  return `
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Source</th>
            <th>Account</th>
            <th>Model</th>
            <th>Tokens</th>
            <th>Latency</th>
            <th>Status</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          ${logs
            .map(
              (log) => {
                const isAdmin = log.source === 'admin';
                return `
            <tr>
              <td data-label="Time" class="mono muted">${esc(fmtClock(log.at))}</td>
              <td data-label="Source"><span class="pill ${isAdmin ? 'ok' : 'subtle'}">${esc(log.source || 'api')}</span></td>
              <td data-label="Account">${isAdmin ? `<span class="mono small">${esc(log.action || '—')}</span>` : esc(log.account || '—')}</td>
              <td data-label="Model" class="mono small">${isAdmin
                ? `<span class="muted">audit</span>`
                : `${esc(log.model || '—')}${log.effort ? `<span class="muted"> · ${esc(log.effort)}</span>` : ''}${log.reused ? '<span class="muted"> · cached</span>' : (log.miss && log.miss !== 'off' ? `<span class="muted" title="Why this request started a new upstream chat"> · new chat (${esc(missLabel(log.miss))})</span>` : '')}${log.route ? `<span class="muted route-note"> · ${esc(routeLabel(log.route))}</span>` : ''}`}</td>
              <td data-label="Tokens" class="mono small token-cell">${isAdmin
                ? '<span class="muted">—</span>'
                : `↑ ${fmtNum(log.inputTokens || 0)} · ↓ ${fmtNum(log.outputTokens || 0)}${log.savedTokens ? ` · ♻ ${fmtNum(log.savedTokens)} saved${log.compacted ? ' (compacted)' : ''}` : ''}${log.cachedTokens ? ` · ⚡ ${fmtNum(log.cachedTokens)}` : ''}`}</td>
              <td data-label="Latency" class="mono muted">${isAdmin ? '—' : esc(fmtLatency(log.ms))}</td>
              <td data-label="Status"><span class="badge ${isAdmin ? 'ok' : (log.ok ? 'ok' : 'err')}"><i></i>${isAdmin ? 'Admin' : (log.ok ? 'OK' : 'Error')}</span></td>
              <td data-label="Detail" class="detail-cell" title="${esc(isAdmin ? log.detail : (log.message || ''))}">${esc(isAdmin ? (log.detail || log.action || '') : (log.message || ''))}</td>
            </tr>`;
              },
            )
            .join('')}
        </tbody>
      </table>
    </div>`;
}

function renderOverview() {
  const data = state.data;
  const accounts = data.accounts;
  const healthy = accounts.filter((account) => account.status === 'healthy').length;
  const dayAgo = Date.now() - 86_400_000;
  const recent = data.logs.filter((log) => toMs(log.at) >= dayAgo);
  const successes = recent.filter((log) => log.ok).length;
  const successRate = recent.length ? Math.round((successes / recent.length) * 100) : 100;
  const avgMs = recent.length
    ? Math.round(
        recent.reduce((sum, log) => sum + (Number(log.ms) || 0), 0) / recent.length,
      )
    : 0;
  const buckets = hourlyBuckets(data.logs);
  const visibleBuckets = buckets.slice(-state.trafficHours);
  const maxCount = Math.max(1, ...visibleBuckets.map((bucket) => bucket.count));
  const shownCount = visibleBuckets.reduce((sum, bucket) => sum + bucket.count, 0);

  $('#view').innerHTML = `
    <section class="gateway card">
      <div class="gateway-details">
        <div class="gateway-kicker"><span class="signal-dot"></span> API gateway</div>
        <h2>Routing endpoint</h2>
        <div class="gateway-address"><code>${esc(data.server.baseUrl)}</code><button class="icon-btn" data-action="copy-base" aria-label="Copy routing endpoint">${ICON.copy}</button></div>
        <div class="gateway-meta"><span>${ICON.pulse} ${esc(data.settings.strategy.replaceAll('_', ' '))}</span><button data-action="copy-curl">${ICON.copy} Copy cURL</button></div>
      </div>
      <div class="gateway-art" aria-hidden="true">
        <svg viewBox="0 0 350 160" fill="none">
          <defs><pattern id="dotGrid" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#9a5a44"/></pattern>
          <linearGradient id="tile" x2="1" y2="1"><stop stop-color="#7f4a38"/><stop offset="1" stop-color="#193d3b"/></linearGradient></defs>
          <path fill="url(#dotGrid)" opacity=".6" d="M0 0h350v160H0z"/>
          <g stroke="#b86d52" stroke-width="1.5"><path d="m20 86 58 34 76-44m-35 28 49 29 50-29M180 65l70-40 46 27M202 77l55 32 69-40"/><path d="m44 45 69 40m141-20 40-23" stroke-dasharray="4 5"/></g>
          <g fill="#e9a183"><circle cx="20" cy="86" r="3"/><circle cx="168" cy="133" r="3"/><circle cx="296" cy="52" r="3"/><circle cx="326" cy="69" r="3"/></g>
          <g stroke-linejoin="round" stroke="#c97a5d"><path d="m108 86 66-35 66 35v10l-66 36-66-36z" fill="#123a36"/><path d="m108 74 66-35 66 35v10l-66 36-66-36z" fill="#19493f"/><path d="m108 61 66-36 66 36v10l-66 36-66-36z" fill="#5e3729"/><path d="m108 61 66-36 66 36-66 36z" fill="url(#tile)"/></g>
          <path d="m149 59 25-14 28 15-36 5 17 9-9 5-30-16 36-5-7-4-15 9z" fill="#f0b49c"/>
        </svg>
      </div>
    </section>

    <section class="stats-grid">
      ${statCard({
        label: 'Accounts ready',
        value: String(healthy),
        suffix: `<span class="stat-suffix">/${accounts.length}</span>`,
        foot: accounts.length ? 'eligible for routing' : 'connect your first account',
        icon: ICON.users,
        tone: 'green',
      })}
      ${statCard({
        label: 'Recent attempts',
        value: fmtNum(recent.length),
        foot: 'logged in the last 24h',
        icon: ICON.bolt,
        tone: 'amber',
      })}
      ${statCard({
        label: 'Success rate',
        value: recent.length ? `${successRate}%` : '—',
        foot: recent.length ? `${successes} of ${recent.length} attempts` : 'no traffic yet',
        icon: ICON.check,
        tone: 'blue',
      })}
      ${statCard({
        label: 'Avg latency',
        value: avgMs ? `${avgMs} ms` : '—',
        foot: 'upstream response time',
        icon: ICON.clock,
        tone: 'violet',
      })}
    </section>

    <div class="grid-2">
      <div class="card chart-card">
        <div class="card-head">
          <div>
            <h3>Request traffic</h3>
            <p>Hourly counts from the latest request log.</p>
          </div>
          <div class="range-switch" aria-label="Traffic window">${[6, 24].map(hours => `<button data-action="traffic-range" data-hours="${hours}" aria-pressed="${state.trafficHours === hours}">${hours}h</button>`).join('')}</div>
        </div>
        <div class="chart-summary"><strong>${fmtNum(shownCount)}</strong> logged attempts</div>
        <div class="chart" role="img" style="grid-template-columns:repeat(${state.trafficHours},minmax(0,1fr))" aria-label="${shownCount} logged attempts across ${state.trafficHours} hourly buckets">
          ${visibleBuckets
            .map(
              (bucket, index) => `
            <div class="chart-col" data-zero="${bucket.count === 0}" title="${esc(bucket.label)} · ${bucket.count} request${bucket.count === 1 ? '' : 's'}">
              <div class="chart-bar" style="height:${bucket.count === 0 ? 0 : Math.max(4, Math.round((bucket.count / maxCount) * 100))}%"></div>
              <span class="chart-tick">${index % (state.trafficHours === 6 ? 1 : 6) === 0 ? esc(bucket.label) : ''}</span>
            </div>`,
            )
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h3>Account health</h3>
            <p>Live status across your pool.</p>
          </div>
          <button class="btn tiny ghost" data-goto="accounts">Manage</button>
        </div>
        ${
          accounts.length
            ? `<div class="health-list">${accounts.slice(0, 6).map(healthRow).join('')}</div>`
            : `<div class="empty" style="padding:38px 20px">
                 <div class="empty-mark">${ICON.users}</div>
                 <h3>No accounts connected</h3>
                 <p>Add a Claude, DeepSeek, Z.ai, Qwen, or ChatGPT session to start routing requests.</p>
                 <button class="btn primary" data-action="add-account">Connect account</button>
               </div>`
        }
      </div>
    </div>

    <div class="card table-card" style="margin-top:18px">
      <div class="card-head">
        <div>
          <h3>Recent requests</h3>
          <p>Newest routed attempts across the pool.</p>
        </div>
        <button class="btn tiny ghost" data-goto="logs">View all</button>
      </div>
      ${logsTable(data.logs.slice(0, 8), 'No traffic yet. Send a test request from the playground.')}
    </div>
    <div class="card usage-card" style="margin-top:18px">
      <div class="card-head">
        <div>
          <h3>Plan limits</h3>
          <p>Claude's 5-hour and weekly usage, updated after each reply. DeepSeek web accounts have no usage windows.</p>
        </div>
        <button class="btn tiny ghost" data-goto="accounts">Account details</button>
      </div>
      <div class="usage-list">
        ${
          accounts.length
            ? accounts.map(accountUsageHTML).join('')
            : '<div class="small-empty">Add an account to see its limits.</div>'
        }
      </div>
    </div>

    <div class="card token-card" style="margin-top:18px">
      <div class="card-head">
        <div>
          <h3>Token usage</h3>
          <p>Estimated input and output, tokens saved by continuing chats (♻), and cache reads when the AI reports them (⚡).</p>
        </div>
        <span class="pill subtle">estimated</span>
      </div>
      <div class="token-list">
        ${
          accounts.length
            ? accounts.map(accountTokensHTML).join('')
            : '<div class="small-empty">Add an account to see token usage.</div>'
        }
      </div>
    </div>

  `;
}

/* ------------------------------------------------------------
   Accounts
   ------------------------------------------------------------ */

function accountsTable(accounts) {
  const allSelected =
    accounts.length > 0 &&
    accounts.every((account) => state.selectedAccounts.has(account.id));

  return `
    <div class="table-wrap">
      <table class="table accounts-table">
        <thead>
          <tr>
            <th class="check-col">
              <input type="checkbox" id="selectAllAccounts" aria-label="Select all accounts" ${allSelected ? 'checked' : ''}>
            </th>
            <th>Account</th>
            <th>Session</th>
            <th>Status</th>
            <th>Requests</th>
            <th>Success</th>
            <th>Tokens</th>
            <th>Last used</th>
            <th class="right">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${accounts
            .map((account) => {
              const rate = account.stats.requests
                ? Math.round((account.stats.success / account.stats.requests) * 100)
                : 0;
              const tokensIn = Number(account.stats.inputTokens) || 0;
              const tokensOut = Number(account.stats.outputTokens) || 0;
              const selected = state.selectedAccounts.has(account.id);
              return `
              <tr class="${selected ? 'selected' : ''}">
                <td class="select-cell check-col">
                  <input type="checkbox" data-select-account="${esc(account.id)}" aria-label="Select ${esc(account.name)}" ${selected ? 'checked' : ''}>
                </td>
                <td data-label="Account" class="account-main">
                  <div class="identity">
                    ${avatarHTML(account)}
                    <div>
                      <strong>${esc(account.name)}</strong>
                      <span>${esc(
                        `${providerName(providerOf(account))} · ${
                          account.orgName || account.orgId ||
                          (providerOf(account) !== 'claude' ? 'verified' : 'Organization not resolved')
                        }`,
                      )}${
                        account.models?.total
                          ? ` · ${account.models.available}/${account.models.total} models`
                          : ''
                      }${providerOf(account) === 'claude'
                        ? account.cookies?.cloudflare
                          ? ' · CF ready'
                          : ' · CF missing'
                        : account.cookies?.cloudflare
                          ? ' · browser cookies'
                          : ''}</span>
                      ${
                        account.lastError
                          ? `<span class="err-line" title="${esc(account.lastError)}">${esc(truncateText(account.lastError, 64))}</span>`
                          : ''
                      }
                    </div>
                  </div>
                </td>
                <td data-label="Session" class="mono small muted">${esc(account.maskedKey)}</td>
                <td data-label="Status">
                  ${statusBadge(account)}
                  <div class="mini-model">${account.model ? esc(account.model) : 'pool default'}</div>
                  ${sessionLine(account)}
                </td>
                <td data-label="Requests" class="mono">${fmtNum(account.stats.requests)}</td>
                <td data-label="Success" class="mono">${rate}%</td>
                <td data-label="Tokens" class="mono small token-cell" title="Estimated input and output tokens">
                  ↑ ${fmtNum(tokensIn)} · ↓ ${fmtNum(tokensOut)}
                </td>
                <td data-label="Last used" class="muted">${esc(timeAgo(account.stats.lastUsedAt))}</td>
                <td data-label="Actions">
                  <div class="actions acct-actions">
                    ${needsRelogin(account) ? `<button class="act-btn act-relogin needs" type="button" data-action="relogin-account" data-id="${esc(account.id)}" title="Session ended — sign in again (keeps settings, stats and chats)">${ICON.refresh}<span>Re-login</span></button>` : ''}
                    <button class="act-btn" type="button" data-action="test-account" data-id="${esc(account.id)}" title="Verify the session and refresh its browser cookies">${ICON.pulse}<span>Test</span></button>
                    <button class="act-btn act-toggle ${account.enabled ? 'is-on' : ''}" type="button" data-action="toggle-account" data-id="${esc(account.id)}" role="switch" aria-checked="${account.enabled ? 'true' : 'false'}" title="${account.enabled ? 'Disable account' : 'Enable account'}">
                      <span class="mini-switch" aria-hidden="true"><i></i></span><span>${account.enabled ? 'On' : 'Off'}</span>
                    </button>
                    <button class="act-btn act-danger" type="button" data-action="delete-account" data-id="${esc(account.id)}" title="Remove account" aria-label="Remove account">${ICON.trash}<span>Delete</span></button>
                  </div>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
}

function providerLoginLink(provider = 'claude') {
  return `<a class="btn ghost" href="${providerSignInUrl(provider)}" target="_blank" rel="noopener noreferrer">${ICON.browser} Log in to ${providerName(provider)}</a>`;
}

function claudeLoginLink() {
  return providerLoginLink('claude');
}

function emptyAccounts() {
  return `
    <div class="empty">
      <div class="empty-mark">${ICON.users}</div>
      <h3>Connect your first account</h3>
      <p>Add a free Claude <code>sessionKey</code> or DeepSeek <code>userToken</code>. The router pools them behind one API.</p>
      <button class="btn primary" data-action="add-account">Add account</button>
    </div>`;
}

// Re-login is offered only when the session is gone (signed out / expired).
function needsRelogin(account) {
  return account.status === 'reauth' || account.status === 'unverified' || Boolean(account.session?.endedAt);
}

function fmtSpan(ms) {
  const m = Math.max(0, Math.round(Number(ms) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

// Session age / cookie expiry / how long past sessions lasted.
function sessionLine(account) {
  const session = account.session || {};
  const now = Date.now();
  const start = Number(session.startedAt) || 0;
  const ended = Number(session.endedAt) || 0;
  const expires = Number(session.expiresAt) || 0;
  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const when = (ms) => new Date(ms).toLocaleString();
  const parts = [];
  const tips = [];
  if (ended && start) {
    parts.push(`lasted ${fmtSpan(ended - start)}`);
    tips.push(`Signed in ${when(start)}, session ended ${when(ended)}.`);
  } else if (start) {
    parts.push(`up ${fmtSpan(now - start)} · since ${day(start)}`);
    tips.push(`Session running since ${when(start)}${session.estimatedStart ? ' (when the account was added)' : ''}.`);
  }
  if (expires) {
    const left = expires - now;
    parts.push(left > 0 ? `ends in ${fmtSpan(left)}` : 'cookie expired');
    tips.push(`Cookie expiry date: ${when(expires)}. The provider can still end a session earlier.`);
  } else {
    tips.push(providerOf(account) !== 'claude'
      ? `${providerName(providerOf(account))} sessions carry no expiry date; the provider can end them at any time.`
      : 'Expiry date not seen yet — it is read at sign-in / re-login, or when Claude refreshes the cookie.');
  }
  const past = (session.lifetimes || []).filter((item) => Number(item.ms) > 0);
  if (past.length) tips.push(`Past sessions lasted: ${past.map((item) => fmtSpan(item.ms)).join(', ')}.`);
  if (!parts.length) return '';
  return `<div class="mini-session ${ended ? 'ended' : ''}" title="${esc(tips.join(' '))}">⏱ ${esc(parts.join(' · '))}</div>`;
}

function renderAccounts() {
  const data = state.data;
  const healthy = data.accounts.filter((account) => account.status === 'healthy').length;
  const cooling = data.accounts.filter(
    (account) =>
      account.status === 'cooldown' ||
      account.status === 'reauth' ||
      account.status === 'access_denied' ||
      account.status === 'unverified',
  ).length;
  const disabled = data.accounts.filter((account) => account.status === 'disabled').length;
  const totalRequests = data.accounts.reduce(
    (sum, account) => sum + account.stats.requests,
    0,
  );
  const selectedCount = data.accounts.filter((account) =>
    state.selectedAccounts.has(account.id),
  ).length;

  $('#view').innerHTML = `
    <div class="page-head">
      <div>
        <h2>Connected accounts <span class="count-chip">${data.accounts.length}</span></h2>
        <p>Use <strong>Sign in with browser</strong> to add a Claude, DeepSeek, Z.ai, Qwen, or ChatGPT account automatically — or paste a session token under Add account.</p>
      </div>
      <div class="head-actions">
        <button class="btn ghost" data-action="import-accounts">${ICON.upload} Import</button>
        <button class="btn ghost" data-action="export-accounts">${ICON.download} Export</button>
        <button class="btn ghost" data-action="browser-login" title="Open a provider sign-in window; the account is captured and added automatically">${ICON.browser} Sign in with browser</button>
        <button class="btn primary" data-action="add-account">${ICON.plus} Add account</button>
      </div>
    </div>

    <div class="selection-bar ${selectedCount ? '' : 'hidden'}" id="selectionBar">
      <span><strong>${selectedCount}</strong> selected</span>
      <div class="head-actions">
        <button class="btn tiny ghost" data-action="export-selected">Export selected</button>
        <button class="btn tiny ghost" data-action="clear-selection">Clear</button>
      </div>
    </div>

    <div class="card table-card">
      ${data.accounts.length ? accountsTable(data.accounts) : emptyAccounts()}
    </div>

    <div class="card usage-card" style="margin-top:18px">
      <div class="card-head">
        <div>
          <h3>Plan usage</h3>
          <p>Claude reports 5-hour and 7-day windows after each reply. DeepSeek free web accounts do not expose usage windows.</p>
        </div>
        <span class="pill subtle">live</span>
      </div>
      <div class="usage-list">
        ${
          data.accounts.length
            ? data.accounts.map(accountUsageHTML).join('')
            : '<div class="small-empty">No accounts connected.</div>'
        }
      </div>
    </div>

    <div class="card token-card" style="margin-top:18px">
      <div class="card-head">
        <div>
          <h3>Token usage</h3>
          <p>Estimated input and output, tokens saved by continuing chats (♻), and cache reads when the AI reports them (⚡).</p>
        </div>
        <span class="pill subtle">estimated</span>
      </div>
      <div class="token-list">
        ${
          data.accounts.length
            ? data.accounts.map(accountTokensHTML).join('')
            : '<div class="small-empty">No accounts connected.</div>'
        }
      </div>
    </div>

    <div class="grid-2 align-start">
      <div class="card info-card">
        <div class="card-head">
          <div>
            <h3>How to add an account</h3>
            <p>About 30 seconds per account.</p>
          </div>
        </div>
        <ol class="steps">
          <li><span>1</span><div>Open <strong>claude.ai</strong> or <strong>chat.deepseek.com</strong> and sign in with the free account you want to pool.</div></li>
          <li><span>2</span><div>Claude: DevTools (<strong>F12</strong>) → <strong>Application</strong> → <strong>Cookies</strong> → <strong>https://claude.ai</strong> → copy <code>sessionKey</code>.</div></li>
          <li><span>3</span><div>DeepSeek: DevTools (<strong>F12</strong>) → <strong>Application</strong> → <strong>Local Storage</strong> → <strong>https://chat.deepseek.com</strong> → copy the <code>userToken</code> <code>value</code>.</div></li>
          <li><span>4</span><div>Paste it into <strong>Add account</strong> with the matching provider. The router verifies the session and loads its models.</div></li>
        </ol>
        <div class="callout warn">
          These are unofficial web sessions. Use accounts you own. Claude and DeepSeek may rate-limit, expire sessions, or flag automation at any time.
        </div>
      </div>

      <div class="card info-card">
        <div class="card-head">
          <div>
            <h3>Pool status</h3>
            <p>Distribution snapshot.</p>
          </div>
        </div>
        <div class="mini-stats">
          <div><span>Healthy</span><strong style="color:var(--green)">${healthy}</strong></div>
          <div><span>Needs attention</span><strong style="color:var(--amber)">${cooling}</strong></div>
          <div><span>Disabled</span><strong>${disabled}</strong></div>
          <div><span>Total attempts</span><strong>${fmtNum(totalRequests)}</strong></div>
        </div>
        <div class="callout warn" style="border-color:var(--line-soft);background:rgba(255,255,255,.02);color:var(--text-3)">
          Round-robin prefers the least recently used account and skips any that are busy or cooling down.
        </div>
      </div>
    </div>
  `;
}

async function downloadAccountsExport(ids = []) {
  const query = ids.length
    ? `?ids=${ids.map((id) => encodeURIComponent(id)).join(',')}`
    : '';
  const response = await fetch(`/api/accounts/export${query}`, {
    credentials: 'same-origin',
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error?.message || `Export failed (${response.status})`);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename =
    match?.[1] ||
    `zelon-router-accounts-${new Date().toISOString().slice(0, 10)}.json`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);

  const count = ids.length || state.data?.accounts?.length || 0;
  toast(`Exported ${count} account${count === 1 ? '' : 's'} · contains secrets`, 'warn');
}

function openExportAccounts() {
  const data = state.data;
  const selected = selectedAccountIds();
  if (!data?.accounts?.length) {
    toast('No accounts to export', 'warn');
    return;
  }

  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>Export accounts</h2>
        <p>Download a JSON backup of web sessions and cookies.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <div class="form" style="padding:18px 22px 4px">
      <label class="radio-line">
        <input type="radio" name="exportScope" value="all" checked>
        <span><strong>All accounts</strong><small>${data.accounts.length} session${data.accounts.length === 1 ? '' : 's'} in this pool</small></span>
      </label>
      <label class="radio-line ${selected.length ? '' : 'disabled'}">
        <input type="radio" name="exportScope" value="selected" ${selected.length ? '' : 'disabled'}>
        <span><strong>Selected accounts</strong><small>${selected.length ? `${selected.length} selected in the table` : 'Select accounts in the table first'}</small></span>
      </label>
      <div class="callout warn" style="margin:14px 0 0">
        This file contains <code>sessionKey</code> and Cloudflare cookies. Treat it like a password and delete it after restoring.
      </div>
      <div class="form-error hidden" id="exportError"></div>
    </div>
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="button" id="exportDownload">Download JSON</button>
    </div>
  `,
    {
      onMount({ root, close }) {
        const button = $('#exportDownload', root);
        const errorBox = $('#exportError', root);
        button.addEventListener('click', async () => {
          const scope = $('input[name="exportScope"]:checked', root)?.value || 'all';
          const ids = scope === 'selected' ? selectedAccountIds() : [];
          if (scope === 'selected' && ids.length === 0) {
            errorBox.textContent = 'Select at least one account.';
            errorBox.classList.remove('hidden');
            return;
          }
          button.disabled = true;
          button.textContent = 'Preparing…';
          try {
            await downloadAccountsExport(ids);
            close();
          } catch (error) {
            errorBox.textContent = error.message;
            errorBox.classList.remove('hidden');
          } finally {
            button.disabled = false;
            button.textContent = 'Download JSON';
          }
        });
      },
    },
  );
}

function openImportAccounts() {
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>Import accounts</h2>
        <p>Restore a Zelon Router JSON export or a compatible account list.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <div class="form" style="padding:18px 22px 4px">
      <label class="import-drop" id="importDrop" for="importFile">
        <input type="file" id="importFile" accept="application/json,.json" hidden>
        <strong>Choose a JSON file or drop it here</strong>
        <span>Exports from Zelon Router contain session keys and cookies.</span>
      </label>
      <div class="import-summary hidden" id="importSummary"></div>

      <div class="field-grid" style="padding:14px 0 0">
        <label class="field" style="padding:0">
          <span>Import mode</span>
          <select id="importMode">
            <option value="merge">Merge · keep existing accounts</option>
            <option value="replace">Replace · remove existing first</option>
          </select>
        </label>
        <label class="checkline" style="padding:14px 0 0">
          <input type="checkbox" id="importVerify">
          Verify sessions when importing (slower)
        </label>
      </div>

      <div class="callout warn" style="margin:14px 0 0">
        Review the file before importing. Replace mode deletes the current account pool, but not API keys or logs.
      </div>
      <div class="form-error hidden" id="importError"></div>
    </div>
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="button" id="importSubmit" disabled>Import accounts</button>
    </div>
  `,
    {
      wide: true,
      onMount({ root, close }) {
        const fileInput = $('#importFile', root);
        const dropZone = $('#importDrop', root);
        const summary = $('#importSummary', root);
        const errorBox = $('#importError', root);
        const submit = $('#importSubmit', root);
        let parsed = null;

        const handleFile = async (file) => {
          parsed = null;
          submit.disabled = true;
          errorBox.classList.add('hidden');

          if (!file) return;
          if (file.size > 20 * 1024 * 1024) {
            errorBox.textContent = 'The file is larger than 20 MB.';
            errorBox.classList.remove('hidden');
            return;
          }

          try {
            const text = await file.text();
            const payload = JSON.parse(text);
            const accounts = Array.isArray(payload)
              ? payload
              : Array.isArray(payload.accounts)
                ? payload.accounts
                : null;
            if (!accounts || accounts.length === 0) {
              throw new Error('No accounts array found in this file.');
            }

            parsed = payload;
            summary.innerHTML = `
              <div class="import-file-row">
                <strong>${esc(file.name)}</strong>
                <span>${accounts.length} account${accounts.length === 1 ? '' : 's'}${
                  payload.exportedAt ? ` · exported ${esc(timeAgo(payload.exportedAt))}` : ''
                }</span>
              </div>`;
            summary.classList.remove('hidden');
            submit.disabled = false;
          } catch (error) {
            summary.classList.add('hidden');
            errorBox.textContent = error.message || 'Could not read the JSON file.';
            errorBox.classList.remove('hidden');
          }
        };

        fileInput.addEventListener('change', () => handleFile(fileInput.files?.[0]));

        for (const eventName of ['dragenter', 'dragover']) {
          dropZone.addEventListener(eventName, (event) => {
            event.preventDefault();
            dropZone.classList.add('dragging');
          });
        }
        for (const eventName of ['dragleave', 'drop']) {
          dropZone.addEventListener(eventName, (event) => {
            event.preventDefault();
            dropZone.classList.remove('dragging');
          });
        }
        dropZone.addEventListener('drop', (event) => {
          const file = event.dataTransfer?.files?.[0];
          if (file) handleFile(file);
        });

        submit.addEventListener('click', async () => {
          if (!parsed) return;
          const mode = $('#importMode', root).value;
          const verify = $('#importVerify', root).checked;

          let confirmPassword;
          if (mode === 'replace' && state.data.accounts.length) {
            const ok = await dangerConfirm({
              title: 'Replace the whole account pool?',
              message: 'Every connected account is removed and replaced with the accounts in this file.',
              details: [`${state.data.accounts.length} current account${state.data.accounts.length === 1 ? '' : 's'} will be removed`],
              confirmLabel: 'Replace accounts',
              run: async (password) => {
                confirmPassword = password;
              },
            });
            if (!ok) return;
          }

          errorBox.classList.add('hidden');
          submit.disabled = true;
          submit.textContent = 'Importing…';

          const body = Array.isArray(parsed)
            ? { accounts: parsed, mode, verify }
            : { ...parsed, mode, verify };

          try {
            const result = await api('/api/accounts/import', {
              method: 'POST',
              body,
              ...(confirmPassword !== undefined ? { confirm: confirmPassword } : {}),
            });
            close();
            toast(
              `Imported ${result.imported} account${result.imported === 1 ? '' : 's'}${
                result.skipped ? ` · ${result.skipped} skipped` : ''
              }`,
              result.skipped ? 'warn' : 'success',
            );
            if (result.errors?.length) toast(result.errors[0], 'warn');
            state.selectedAccounts.clear();
            await refresh();
          } catch (error) {
            errorBox.textContent = error.message;
            errorBox.classList.remove('hidden');
            submit.disabled = false;
            submit.textContent = 'Import accounts';
          }
        });
      },
    },
  );
}

function openAddAccount() {
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2 id="addAccountTitle">Add account</h2>
        <p id="addAccountSubtitle">Sign in with the browser, or paste a web-session token.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <label class="field">
      <span>Provider</span>
      <select id="accountProvider" name="provider">
        <option value="claude">Claude · claude.ai</option>
        <option value="deepseek">DeepSeek · chat.deepseek.com</option>
        <option value="zai">Z.ai · chat.z.ai</option>
        <option value="qwen">Qwen · chat.qwen.ai</option>
        <option value="chatgpt">ChatGPT · chatgpt.com</option>
      </select>
    </label>
    ${savedLoginFieldsHTML({ idPrefix: 'al' })}
    <div class="login-options">
      <div class="login-option featured">
        <h3>Sign in with browser</h3>
        <p id="browserLoginNote">Opens a sign-in window. Sign in and the account is captured and added automatically — no extra clicks.</p>
        <div class="option-actions">
          <button class="btn primary" type="button" id="openBrowserWindowBtn">Open sign-in window</button>
        </div>
      </div>

      <div class="login-option">
        <h3>Chrome extension</h3>
        <p>Sign in on your own browser, then send the session to the router. Best for VPS or remote setups.</p>
        <div class="option-actions">
          <a class="btn ghost" href="/zelon-capture-extension.zip" download>Download extension</a>
          ${providerLoginLink('claude')}
          ${providerLoginLink('deepseek')}
          ${providerLoginLink('zai')}
          ${providerLoginLink('qwen')}
          ${providerLoginLink('chatgpt')}
        </div>
        <small>Unzip → <code>chrome://extensions</code> → Developer mode → Load unpacked. After signing in: extension icon → <strong>Send current session</strong>.</small>
      </div>
    </div>
    <div class="or-divider"><span id="tokenDivider">or paste a sessionKey</span></div>
    <form class="form" id="addAccountForm">
      <label class="field">
        <span>Account label</span>
        <input name="name" id="accountName" placeholder="Claude account 1" maxlength="60" autocomplete="off">
      </label>
      <label class="field">
        <span id="sessionLabel">sessionKey cookie</span>
        <textarea name="sessionKey" id="sessionValue" rows="4" placeholder="sk-ant-sid01-…  (one per line to add several accounts)" required spellcheck="false"></textarea>
        <small id="sessionHelp">DevTools → Application → Cookies → claude.ai → <code>sessionKey</code>. Paste one key per line to add multiple accounts at once. Values are stored only in <code>data/db.json</code> on this machine.</small>
      </label>
      <details class="advanced" id="advancedOptions">
        <summary>Advanced options</summary>
        <label class="field">
          <span>Claude organization ID (optional)</span>
          <input name="orgId" placeholder="Auto-detected from the session" spellcheck="false" autocomplete="off">
        </label>
        <label class="checkline" style="padding:0">
          <input type="checkbox" name="skipVerify">
          Save even if the session check fails
        </label>
      </details>
      <div class="form-error hidden" id="accountError"></div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button type="submit" class="btn primary" id="addAccountSubmit">Connect account</button>
      </div>
    </form>
  `,
    {
      onMount({ root, close }) {
        const form = $('#addAccountForm', root);
        const providerSelect = $('#accountProvider', root);
        const openBrowserWindowBtn = $('#openBrowserWindowBtn', root);
        const title = $('#addAccountTitle', root);
        const subtitle = $('#addAccountSubtitle', root);
        const browserNote = $('#browserLoginNote', root);
        const divider = $('#tokenDivider', root);
        const sessionLabel = $('#sessionLabel', root);
        const sessionValue = $('#sessionValue', root);
        const sessionHelp = $('#sessionHelp', root);
        const nameInput = $('#accountName', root);
        const advanced = $('#advancedOptions', root);

        let provider = 'claude';

        function syncProvider() {
          provider = PROVIDER_META[providerSelect.value] ? providerSelect.value : 'claude';
          const meta = PROVIDER_META[provider];
          const label = meta.label;
          title.textContent = `Add ${label} account`;
          subtitle.textContent = meta.subtitle;
          browserNote.textContent = `Opens a ${label} sign-in window. Sign in and the account is captured and added automatically.`;
          openBrowserWindowBtn.textContent = `Open ${label} sign-in window`;
          divider.textContent = meta.divider;
          sessionLabel.textContent = meta.tokenLabel;
          sessionValue.placeholder = meta.placeholder;
          nameInput.placeholder = `${label} account 1`;
          sessionHelp.innerHTML = `${meta.hint}. Paste one value per line to add multiple accounts. Secrets stay on this machine.`;
          advanced.querySelector('input[name="orgId"]').closest('label').style.display =
            provider === 'claude' ? '' : 'none';
        }

        providerSelect.addEventListener('change', syncProvider);
        syncProvider();

        if (openBrowserWindowBtn) {
          const readAddLogin = wireSavedLoginFields(root, 'al');
          openBrowserWindowBtn.addEventListener('click', async () => {
            const name = $('#addAccountForm [name="name"]', root)?.value || '';
            openBrowserWindowBtn.disabled = true;
            let fill = '';
            try {
              fill = await autofillTicket(readAddLogin());
            } catch (error) {
              toast(error.message, 'error');
            }
            close();
            openSignin(name, provider, fill);
          });
        }
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const submit = $('#addAccountSubmit', root);
          const errorBox = $('#accountError', root);
          const formData = new FormData(form);
          const keys = String(formData.get('sessionKey') || '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          const nameBase = String(formData.get('name') || '').trim();
          const orgId = formData.get('orgId') || undefined;
          const skipVerify = formData.get('skipVerify') === 'on';
          const label = providerName(provider);

          if (keys.length === 0) {
            errorBox.textContent = `Paste at least one ${providerName(provider)} credential.`;
            errorBox.classList.remove('hidden');
            return;
          }

          errorBox.classList.add('hidden');
          submit.disabled = true;
          const original = submit.textContent;
          const added = [];
          const failed = [];

          for (let index = 0; index < keys.length; index += 1) {
            submit.textContent =
              keys.length > 1
                ? `Verifying ${index + 1}/${keys.length}…`
                : 'Verifying session…';
            const name =
              keys.length > 1
                ? `${nameBase || `${label} account`} ${index + 1}`
                : nameBase;

            try {
              const result = await api('/api/accounts', {
                method: 'POST',
                body: {
                  provider,
                  name,
                  sessionKey: keys[index],
                  orgId: provider === 'claude' && keys.length === 1 ? orgId : undefined,
                  skipVerify,
                },
              });
              added.push(result);
            } catch (error) {
              failed.push({ index: index + 1, message: error.message });
            }
          }

          if (added.length === 0) {
            errorBox.textContent = failed
              .slice(0, 3)
              .map((failure) => `Token ${failure.index}: ${failure.message}`)
              .join('\n');
            errorBox.classList.remove('hidden');
            submit.disabled = false;
            submit.textContent = original;
            return;
          }

          close();
          const warned = added.some((result) => result.warning);
          toast(
            `${added.length} account${added.length === 1 ? '' : 's'} connected${
              failed.length ? ` · ${failed.length} failed` : ''
            }`,
            failed.length || warned ? 'warn' : 'success',
          );
          if (failed.length) {
            toast(`Token ${failed[0].index}: ${failed[0].message}`, 'warn');
          } else if (warned) {
            toast('One or more sessions were saved without verification', 'warn');
          }
          await refresh();
        });
      },
    },
  );
}

function openBrowserLoginOptions(prefillName = '') {
  const remote = isRemoteDashboard();
  const featuredTitle = remote ? 'Live sign-in window' : 'Automatic browser window';
  const featuredBody = remote
    ? 'Opens the router\u2019s sign-in window in a small centered popup. Sign in and the session is captured and added to the pool automatically \u2014 no extension, no extra clicks.'
    : 'Opens a Claude, DeepSeek, Z.ai, Qwen, or ChatGPT sign-in window on this machine. Sign in and the session is captured automatically.';
  const featuredNote = remote
    ? 'The router runs headless, so a native window can\u2019t be shown \u2014 this opens a small live sign-in window instead. A fresh temporary Chrome profile is used, so you can add several accounts in a row.'
    : 'Best when the router runs on your PC. A fresh temporary Chrome profile is used, so you can add several accounts in a row.';
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>Connection options</h2>
        <p>Connect a Claude, DeepSeek, Z.ai, Qwen, or ChatGPT browser session.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <label class="field">
      <span>Provider</span>
      <select id="loginProvider">
        <option value="claude">Claude · claude.ai</option>
        <option value="deepseek">DeepSeek · chat.deepseek.com</option>
        <option value="zai">Z.ai · chat.z.ai</option>
        <option value="qwen">Qwen · chat.qwen.ai</option>
        <option value="chatgpt">ChatGPT · chatgpt.com</option>
      </select>
    </label>
    ${savedLoginFieldsHTML({ idPrefix: 'al' })}
    <div class="login-options">
      <div class="login-option featured">
        <h3>${featuredTitle}</h3>
        <p>${featuredBody}</p>
        <div class="option-actions">
          <button class="btn primary" type="button" id="openBrowserWindow">Sign in with browser</button>
        </div>
        <small>${featuredNote}</small>
      </div>

      <div class="login-option">
        <h3>Chrome extension</h3>
        <p>Uses the account already signed in to your regular browser. Good fallback for remote servers, or when the automatic window is blocked.</p>
        <div class="option-actions">
          <a class="btn ghost" href="/zelon-capture-extension.zip" download>Download extension</a>
          ${providerLoginLink('claude')}
          ${providerLoginLink('deepseek')}
          ${providerLoginLink('zai')}
          ${providerLoginLink('qwen')}
          ${providerLoginLink('chatgpt')}
        </div>
        <small>Unzip → <code>chrome://extensions</code> → Developer mode → Load unpacked. After signing in: extension icon → <strong>Send current session</strong>.</small>
      </div>

      <div class="login-option">
        <h3>Remote server window</h3>
        <p>Uses the Chrome running on the router, shown in a new tab. Nothing to install, but Cloudflare may ask for a CAPTCHA and input is slower.</p>
        <div class="option-actions">
          <button class="btn ghost" type="button" id="openRemoteLogin">Open remote login tab</button>
        </div>
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Close</button>
    </div>
  `,
    {
      wide: true,
      onMount({ root, close }) {
        const providerSelect = $('#loginProvider', root);
        const readLogin = wireSavedLoginFields(root, 'al');
        $('#openRemoteLogin', root).addEventListener('click', async () => {
          const provider = PROVIDER_META[providerSelect.value] ? providerSelect.value : 'claude';
          let fill = '';
          try {
            fill = await autofillTicket(readLogin());
          } catch (error) {
            toast(error.message, 'error');
          }
          close();
          openRemoteLoginTab(prefillName, provider, '', fill);
        });
        $('#openBrowserWindow', root).addEventListener('click', async (event) => {
          const provider = PROVIDER_META[providerSelect.value] ? providerSelect.value : 'claude';
          event.currentTarget.disabled = true;
          let fill = '';
          try {
            fill = await autofillTicket(readLogin());
          } catch (error) {
            toast(error.message, 'error');
          }
          close();
          openSignin(prefillName, provider, fill);
        });
      },
    },
  );
}

function savedLoginFieldsHTML({ email = '', hasPassword = false, idPrefix = 'sl' } = {}) {
  return `
    <div class="saved-login">
      <div class="saved-login-head">
        <strong>Saved login <span class="muted">(optional)</span></strong>
        <small>Fills the sign-in form for you. You still solve the captcha / OTP.</small>
      </div>
      <div class="saved-login-grid">
        <label class="field"><span>Email</span>
          <input id="${idPrefix}Email" type="email" autocomplete="off" spellcheck="false" placeholder="name@example.com" value="${esc(email)}">
        </label>
        <label class="field"><span>Password</span>
          <div class="pw-wrap">
            <input id="${idPrefix}Password" type="password" autocomplete="new-password" placeholder="${hasPassword ? '•••••••• saved — leave empty to keep' : 'Account password'}">
            <button class="btn ghost small" type="button" id="${idPrefix}Eye" aria-label="Show password">Show</button>
          </div>
        </label>
      </div>
      <div class="saved-login-foot">
        <label class="check"><input id="${idPrefix}Save" type="checkbox" checked> <span>Save for next time (encrypted on the router)</span></label>
        ${hasPassword ? `<button class="btn ghost small" type="button" id="${idPrefix}Forget">Forget saved password</button>` : ''}
      </div>
    </div>`;
}

function wireSavedLoginFields(root, idPrefix = 'sl') {
  const eye = $(`#${idPrefix}Eye`, root);
  const pw = $(`#${idPrefix}Password`, root);
  eye?.addEventListener('click', () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    eye.textContent = show ? 'Hide' : 'Show';
  });
  return () => ({
    email: $(`#${idPrefix}Email`, root)?.value.trim() || '',
    password: pw?.value || '',
    save: Boolean($(`#${idPrefix}Save`, root)?.checked),
  });
}

async function autofillTicket(details) {
  if (!details || (!details.email && !details.password)) return '';
  const result = await api('/api/login/autofill', { method: 'POST', body: details });
  return result.id;
}

function openReloginModal(account) {
  const provider = providerOf(account);
  const email = account.loginEmail || '';
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>Re-login</h2>
        <p>${esc(account.name)} · ${esc(providerName(provider))}. Only the session is refreshed — settings, stats and chats stay.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    ${savedLoginFieldsHTML({ email, hasPassword: account.hasPassword, idPrefix: 'rl' })}
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="button" id="rlStart">${ICON.refresh}<span>Start re-login</span></button>
    </div>`,
    {
      onMount({ root, close }) {
        const read = wireSavedLoginFields(root, 'rl');
        $('#rlForget', root)?.addEventListener('click', async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            await api(`/api/accounts/${encodeURIComponent(account.id)}`, { method: 'PATCH', body: { clearPassword: true } });
            toast('Saved password removed.', 'success');
            await refresh();
            close();
          } catch (error) {
            toast(error.message, 'error');
            button.disabled = false;
          }
        });
        $('#rlStart', root).addEventListener('click', async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          const details = read();
          try {
            // Saved details are used by the router itself; only new ones need a ticket.
            const changed = (details.email && details.email !== (account.loginEmail || '')) || details.password;
            const fill = changed ? await autofillTicket(details) : '';
            close();
            if (isRemoteDashboard()) openRemoteLoginTab(account.name, provider, account.id, fill);
            else startBrowserLoginFlow(account.name, provider, account.id, fill);
          } catch (error) {
            toast(error.message, 'error');
            button.disabled = false;
          }
        });
      },
    },
  );
}

function openRemoteLoginTab(prefillName = '', provider = 'claude', accountId = '', autofillId = '') {
  const params = new URLSearchParams();
  if (String(prefillName).trim()) params.set('name', String(prefillName).trim());
  if (accountId) params.set('account', accountId);
  // An id for one-time sign-in details kept on the server, never the details themselves.
  if (autofillId) params.set('fill', autofillId);
  params.set('provider', PROVIDER_META[provider] ? provider : 'claude');
  params.set('compact', '1');
  const url = `/remote-login.html?${params.toString()}`;
  // Open as a compact, centered popup window (the VPS equivalent of the local
  // temporary sign-in window) instead of a full-size tab. A real popup needs
  // explicit width/height and correct coordinates; invalid feature tokens make
  // the browser fall back to a normal tab.
  const width = 460;
  const height = 700;
  const left = Math.max(0, Math.round((window.screen.availWidth - width) / 2));
  const top = Math.max(0, Math.round((window.screen.availHeight - height) / 2));
  const features = `left=${left},top=${top},width=${width},height=${height},menubar=no,toolbar=no,location=no,status=no,scrollbars=yes,resizable=yes`;
  const win = window.open(url, '_blank', features);
  if (!win) {
    toast('Allow pop-ups for this site to open the compact sign-in window.', 'error');
  }
}

// Whether the dashboard is talking to a remote/headless router.
// The explicit backend flag wins when present; otherwise infer from the host
// the dashboard is served from (a public VPS host is remote, localhost is local).
function isRemoteDashboard() {
  const flag = state.data?.server?.remoteLogin;
  if (typeof flag === 'boolean') return flag;
  const host = location.hostname || '';
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '') return false;
  return true;
}

// "Sign in with browser": opens the native sign-in window when the dashboard is
// on the same machine as the router (local), or a compact live sign-in popup
// window when the router is headless (VPS / Docker) where a native window is
// invisible.
function openSignin(prefillName = '', provider = 'claude', autofillId = '') {
  if (isRemoteDashboard()) {
    openRemoteLoginTab(prefillName, provider, '', autofillId);
    toast('Router is headless — opening the compact sign-in window.', 'info');
    return;
  }
  startBrowserLoginFlow(prefillName, provider, '', autofillId);
}

function startBrowserLoginFlow(prefillName = '', provider = 'claude', accountId = '', autofillId = '') {
  const label = providerName(provider);
  let loginId = null;
  let poller = null;
  let finished = false;
  let closed = false;

  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>${label} browser login</h2>
        <p>Temporary browser window · session captured automatically</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <div class="login-panel" id="loginPanel" data-state="waiting">
      <div class="login-icon" id="loginIcon"><span class="login-spinner"></span></div>
      <h3 id="loginTitle">Opening a ${label} login window…</h3>
      <p id="loginText">Starting a temporary browser session. This takes a few seconds.</p>
      <div class="login-note" id="loginNote">Keep the ${label} window open until this panel says connected.</div>
    </div>
    <div class="login-steps">
      <span>1 · Sign in to ${label}</span>
      <span>2 · Session verified</span>
      <span>3 · Added to pool</span>
    </div>
    <div class="modal-actions">
      <button class="btn ghost" id="loginCancelBtn">Cancel</button>
    </div>
  `,
    {
      onClose() {
        closed = true;
        if (poller) {
          clearInterval(poller);
          poller = null;
        }
        if (loginId && !finished) {
          api(`/api/login/browser/${encodeURIComponent(loginId)}`, {
            method: 'DELETE',
          }).catch(() => {});
        }
      },
      onMount({ root, close }) {
        const panel = $('#loginPanel', root);
        const iconHost = $('#loginIcon', root);
        const title = $('#loginTitle', root);
        const text = $('#loginText', root);
        const note = $('#loginNote', root);
        const cancelButton = $('#loginCancelBtn', root);

        function setState(kind, heading, body, footnote) {
          panel.dataset.state = kind;
          iconHost.innerHTML =
            kind === 'ready'
              ? ICON.check
              : kind === 'error'
                ? '<span class="login-warn">!</span>'
                : '<span class="login-spinner"></span>';
          title.textContent = heading;
          text.textContent = body;
          if (footnote !== undefined) note.textContent = footnote;
        }

        cancelButton.addEventListener('click', () => close());

        async function poll() {
          if (!loginId || finished) return;
          try {
            const result = await api(
              `/api/login/browser/${encodeURIComponent(loginId)}`,
            );
            if (closed) return;
            const login = result.login;

            if (login.status === 'validating') {
              setState(
                'waiting',
                'Session found — verifying…',
                `Checking the ${label} session…`,
                'This usually takes a few seconds.',
              );
            } else if (login.status === 'ready') {
              finished = true;
              if (poller) {
                clearInterval(poller);
                poller = null;
              }
              const accountLabel = login.account?.name || `${label} account`;
              setState(
                'ready',
                'Account connected',
                `${accountLabel} is now part of your pool.`,
                'Closing this window in a moment…',
              );
              cancelButton.textContent = 'Done';
              toast('Account connected via browser login', 'success');
              setTimeout(() => {
                close();
                refresh();
              }, 1500);
            } else if (login.status === 'error') {
              finished = true;
              if (poller) {
                clearInterval(poller);
                poller = null;
              }
              setState(
                'error',
                'Login failed',
                login.error || 'The session could not be verified.',
                'The temporary browser window was closed. Try again or paste a session token manually.',
              );
              cancelButton.textContent = 'Close';
            } else if (login.status === 'cancelled') {
              finished = true;
              if (poller) {
                clearInterval(poller);
                poller = null;
              }
            }
          } catch {
            // Transient polling error; retry on the next tick.
          }
        }

        (async () => {
          try {
            const result = await api('/api/login/browser', {
              method: 'POST',
              body: { name: prefillName, provider, ...(accountId ? { accountId } : {}), ...(autofillId ? { autofillId } : {}) },
            });
            loginId = result.login.id;

            if (closed) {
              api(`/api/login/browser/${encodeURIComponent(loginId)}`, {
                method: 'DELETE',
              }).catch(() => {});
              return;
            }

            setState(
              'waiting',
              `Waiting for ${result.login.browser || 'Chrome'} sign-in…`,
              `Sign in to ${providerName(provider)} in the window that just opened. Keep it open — this panel detects the session automatically.`,
              'A fresh temporary Chrome profile is used, so you can add several accounts one after another.',
            );
            poll();
            poller = setInterval(poll, 1500);
          } catch (error) {
            setState(
              'error',
              'Could not open the login window',
              error.message,
              'Install Chrome/Edge, set BROWSER_PATH, or paste a session token manually.',
            );
            cancelButton.textContent = 'Close';
          }
        })();
      },
    },
  );
}

function openTestResult(result) {
  const account = result.account || {};
  const provider = providerOf(account);
  const refreshed = result.usageRefreshed === true;
  const subtitle =
    provider !== 'claude'
      ? `${providerName(provider)} session verified · models synced`
      : refreshed
        ? 'Cookies refreshed · organization verified · models synced · usage pinged'
        : 'Cookies refreshed · organization verified · models synced';
  const orgs = Array.isArray(result.organizations) ? result.organizations : [];
  const orgHTML = orgs
    .map(
      (o) => `<div class="test-org">
        <span class="test-org-name">${esc(o.name)}</span>
        <span class="test-org-caps">${(o.capabilities || []).map((c) => `<span class="pill subtle">${esc(String(c).replace(/_/g, ' '))}</span>`).join('')}</span>
      </div>`,
    )
    .join('');
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2 class="test-title">Session test</h2>
        <p class="test-account">${esc(account.name || `${providerName(provider)} account`)}</p>
        <p class="test-sub">${esc(subtitle)}</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <div class="test-body">
      ${result.warning ? `<div class="callout warn">${esc(result.warning)}</div>` : ''}
      ${orgHTML ? `<div class="test-section"><div class="test-label">Organization</div>${orgHTML}</div>` : ''}
      ${
        provider !== 'claude'
          ? `<div class="small-empty">${esc(providerName(provider))} free web accounts do not expose usage windows.</div>`
          : `<div class="usage-account">
        <div class="usage-top">
          <strong>Usage meters</strong>
          <span class="pill subtle">${esc(String(account.usage?.representativeClaim || (account.usage ? account.usage.type || 'within limit' : 'no usage data')).replace(/_/g, ' '))}</span>
        </div>
        ${usageMetersHTML(account, { detail: true })}
      </div>`
      }
    </div>
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Close</button>
    </div>
    `,
    { wide: true },
  );
}

/* ------------------------------------------------------------
   API keys
   ------------------------------------------------------------ */

function keysTable(keys) {
  return `
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Key</th>
            <th>Today</th>
            <th>Tokens</th>
            <th>Memory</th>
            <th>Last used</th>
            <th>Created</th>
            <th class="right">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${keys
            .map(
              (key) => `
            <tr>
              <td data-label="Name"><strong>${esc(key.name)}</strong></td>
              <td data-label="Key" class="mono small">${esc(key.prefix)}</td>
              <td data-label="Today" class="mono">${fmtNum(key.usage?.dayRequests || 0)}${key.limits?.daily ? ` <span class="muted">/ ${fmtNum(key.limits.daily)}</span>` : ''}${key.limits?.models?.length ? ` <span class="mem-pill" title="${esc(key.limits.models.join(', '))}">${key.limits.models.length} model${key.limits.models.length === 1 ? '' : 's'}</span>` : ''}</td>
              <td data-label="Tokens" class="mono small">↑ ${fmtNum(key.usage?.inputTokens || 0)} · ↓ ${fmtNum(key.usage?.outputTokens || 0)}${key.usage?.toolCalls ? ` <span class="muted">· ${fmtNum(key.usage.toolCalls)} tools</span>` : ''}</td>
              <td data-label="Memory">${key.memory === false ? '<span class="muted">off</span>' : `<span class="mem-pill">${fmtNum(key.memoryCount || 0)} saved</span>`}</td>
              <td data-label="Last used" class="muted">${esc(timeAgo(key.lastUsedAt))}</td>
              <td data-label="Created" class="muted">${esc(timeAgo(key.createdAt))}</td>
              <td data-label="Actions">
                <div class="actions">
                  <button class="act-btn" type="button" data-action="key-limits" data-id="${esc(key.id)}" title="Limits and usage" aria-label="Limits and usage">${ICON.sliders || ICON.edit}<span>Limits</span></button>
                  <button class="act-btn" type="button" data-action="key-memory" data-id="${esc(key.id)}" title="Memory and history" aria-label="Memory and history">${ICON.memory}<span>Memory</span></button>
                  <button class="act-btn act-danger" type="button" data-action="delete-key" data-id="${esc(key.id)}" title="Revoke key" aria-label="Revoke key">${ICON.trash}<span>Revoke</span></button>
                </div>
              </td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>`;
}

/* ============================================================
   Combos page
   ============================================================ */

function modelDisplayName(id) {
  const model = catalogModels().find((m) => m.id === id || m.web === id);
  return model?.name || id;
}

function renderCombosPage() {
  const settings = state.data.settings;
  const combos = settings.combos || [];
  const smart = settings.smartFallback !== false;
  $('#view').innerHTML = `
    <div class="page-head">
      <div>
        <h2>Combos <span class="count-chip">${combos.length}</span></h2>
        <p>Named model lists the router tries in order. Pick a combo anywhere you pick a model.</p>
      </div>
      <button class="btn primary" type="button" id="comboCreate">${ICON.plus} New combo</button>
    </div>

    <div class="card route-card">
      <div class="route-top">
        <div>
          <h3>Smart fallback</h3>
          <p>When a model fails on every account, the router moves to the closest model instead of returning an error.</p>
        </div>
        <label class="switch-lg" title="Smart fallback">
          <input type="checkbox" id="smartToggle" role="switch" ${smart ? 'checked' : ''}>
          <span></span>
        </label>
      </div>
      <ol class="route-flow">
        <li><span>1</span><div><strong>Your model, every account</strong><small>Tried on each account that has it.</small></div></li>
        <li><span>2</span><div><strong>Same AI, closest model</strong><small>Same family first, e.g. another Sonnet.</small></div></li>
        <li><span>3</span><div><strong>Other AIs</strong><small>The closest model of another provider.</small></div></li>
        <li class="vision"><span>${ICON.image || '◎'}</span><div><strong>Images</strong><small>Always sent to a model that can see them.</small></div></li>
      </ol>
    </div>

    <div class="combo-grid">
      ${
        combos.length
          ? combos.map(comboCardHTML).join('')
          : `<div class="card empty-combos">
              <h3>No combos yet</h3>
              <p>Example: <strong>Coding</strong> = DeepSeek Expert → Sonnet 5.5 → DeepSeek Chat.</p>
              <button class="btn primary" type="button" data-combo-new>${ICON.plus} Create your first combo</button>
            </div>`
      }
    </div>
  `;

  $('#comboCreate').addEventListener('click', () => openComboEditor(null));
  $('#view').querySelector('[data-combo-new]')?.addEventListener('click', () => openComboEditor(null));
  $('#smartToggle').addEventListener('change', async (event) => {
    try {
      const result = await api('/api/settings', { method: 'PUT', body: { smartFallback: event.target.checked } });
      state.data.settings = result.settings;
      toast(event.target.checked ? 'Smart fallback on' : 'Smart fallback off', 'success');
    } catch (error) {
      event.target.checked = !event.target.checked;
      toast(error.message, 'error');
    }
  });
  $('#view').querySelectorAll('[data-combo-act]').forEach((button) => {
    button.addEventListener('click', async () => {
      const combo = (state.data.settings.combos || []).find((item) => item.id === button.dataset.id);
      if (!combo) return;
      const act = button.dataset.comboAct;
      if (act === 'edit') openComboEditor(combo);
      if (act === 'copy') {
        await copyText(`combo/${combo.id}`);
        toast('Model id copied', 'success');
      }
      if (act === 'try') {
        state.chat.model = `combo/${combo.id}`;
        navigate('playground');
      }
      if (act === 'delete') {
        const ok = await dangerConfirm({
          title: `Delete combo "${combo.name}"?`,
          message: `Apps or chats that use combo/${combo.id} will get an error until they pick another model.`,
          details: combo.models.map((id, i) => `${i + 1}. ${modelDisplayName(id)}`),
          confirmLabel: 'Delete combo',
          run: (password) => api(`/api/combos/${encodeURIComponent(combo.id)}`, { method: 'DELETE', confirm: password }),
        });
        if (ok) {
          toast('Combo deleted', 'success');
          if (state.chat.model === `combo/${combo.id}`) state.chat.model = 'auto';
          await refresh();
        }
      }
    });
  });
}

function comboCardHTML(combo) {
  const steps = combo.models
    .map((id, i) => `<span class="chain-step"><b>${i + 1}</b>${esc(modelDisplayName(id))}<small>${esc(modelProviderLabel(id))}</small></span>`)
    .join('<span class="chain-arrow" aria-hidden="true">→</span>');
  return `
    <article class="card combo-card">
      <header>
        <div>
          <h3>${esc(combo.name)}</h3>
          <button type="button" class="combo-idchip" data-combo-act="copy" data-id="${esc(combo.id)}" title="Copy model id">combo/${esc(combo.id)} ${ICON.copy || ''}</button>
        </div>
        <span class="combo-badge ${combo.fallback !== false ? 'on' : ''}">${combo.fallback !== false ? 'Then smart fallback' : 'Only these models'}</span>
      </header>
      <div class="chain">${steps}</div>
      <footer>
        <button type="button" class="btn ghost tiny" data-combo-act="try" data-id="${esc(combo.id)}">Try in Playground</button>
        <span class="spacer"></span>
        <button type="button" class="act-btn" data-combo-act="edit" data-id="${esc(combo.id)}">${ICON.edit || ''}<span>Edit</span></button>
        <button type="button" class="act-btn act-danger" data-combo-act="delete" data-id="${esc(combo.id)}">${ICON.trash}<span>Delete</span></button>
      </footer>
    </article>`;
}

function openComboEditor(existing) {
  const draft = existing
    ? { name: existing.name, models: [...existing.models], fallback: existing.fallback !== false }
    : { name: '', models: [], fallback: true };
  const models = catalogModels();

  const stepsHTML = () =>
    draft.models.length
      ? draft.models
          .map(
            (id, i) => `<li class="combo-step">
              <span class="combo-num">${i + 1}</span>
              <span class="combo-model"><strong>${esc(modelDisplayName(id))}</strong><small>${esc(modelProviderLabel(id))}${modelLooksVision(id) ? ' · reads images' : ''}${models.some((m) => m.id === id || m.web === id) ? '' : ' · not on any account'}</small></span>
              <span class="combo-tools">
                <button type="button" class="combo-btn" data-op="up" data-i="${i}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
                <button type="button" class="combo-btn" data-op="down" data-i="${i}" aria-label="Move down" ${i === draft.models.length - 1 ? 'disabled' : ''}>↓</button>
                <button type="button" class="combo-btn danger" data-op="remove" data-i="${i}" aria-label="Remove">×</button>
              </span>
            </li>`,
          )
          .join('')
      : '<li class="combo-empty">No models yet — add the first one below.</li>';
  const optionsHTML = () =>
    models
      .filter((m) => !draft.models.includes(m.id))
      .map((m) => `<option value="${esc(m.id)}">${esc(m.name || m.id)} · ${esc(modelProviderLabel(m.id))}</option>`)
      .join('');

  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>${existing ? 'Edit combo' : 'New combo'}</h2>
        <p>Models run top to bottom. Each one is tried on every account that has it before the next.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <form id="comboForm" class="combo-form">
      <label class="field"><span>Name</span><input id="cfName" maxlength="40" placeholder="e.g. Coding" value="${esc(draft.name)}" required></label>
      <div class="cf-id">Model id: <code id="cfId">combo/${esc(comboSlugClient(draft.name) || '…')}</code></div>
      <div class="cf-label">Models in order</div>
      <ol class="combo-steps" id="cfSteps">${stepsHTML()}</ol>
      <div class="combo-add">
        <select id="cfAdd" aria-label="Model to add">${optionsHTML()}</select>
        <button type="button" class="btn ghost" id="cfAddBtn">${ICON.plus} Add</button>
      </div>
      <label class="checkline"><input type="checkbox" id="cfFallback" ${draft.fallback ? 'checked' : ''}> When all of these fail, continue with smart fallback</label>
      <div class="form-error hidden" id="cfError"></div>
    </form>
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="submit" form="comboForm">${existing ? 'Save changes' : 'Create combo'}</button>
    </div>
  `,
    {
      onMount({ root, close }) {
        const steps = $('#cfSteps', root);
        const add = $('#cfAdd', root);
        const redraw = () => {
          steps.innerHTML = stepsHTML();
          add.innerHTML = optionsHTML();
          $('#cfAddBtn', root).disabled = !add.options.length || draft.models.length >= 8;
        };
        redraw();
        $('#cfName', root).addEventListener('input', (event) => {
          draft.name = event.target.value;
          $('#cfId', root).textContent = `combo/${comboSlugClient(draft.name) || '…'}`;
        });
        $('#cfAddBtn', root).addEventListener('click', () => {
          if (add.value && !draft.models.includes(add.value) && draft.models.length < 8) draft.models.push(add.value);
          redraw();
        });
        steps.addEventListener('click', (event) => {
          const button = event.target.closest('[data-op]');
          if (!button) return;
          const i = Number(button.dataset.i);
          if (button.dataset.op === 'up' && i > 0) [draft.models[i - 1], draft.models[i]] = [draft.models[i], draft.models[i - 1]];
          if (button.dataset.op === 'down' && i < draft.models.length - 1) [draft.models[i + 1], draft.models[i]] = [draft.models[i], draft.models[i + 1]];
          if (button.dataset.op === 'remove') draft.models.splice(i, 1);
          redraw();
        });
        $('#comboForm', root).addEventListener('submit', async (event) => {
          event.preventDefault();
          const errorBox = $('#cfError', root);
          errorBox.classList.add('hidden');
          draft.fallback = $('#cfFallback', root).checked;
          if (!draft.name.trim() || !draft.models.length) {
            errorBox.textContent = 'Give the combo a name and at least one model.';
            errorBox.classList.remove('hidden');
            return;
          }
          try {
            await api(existing ? `/api/combos/${encodeURIComponent(existing.id)}` : '/api/combos', {
              method: existing ? 'PUT' : 'POST',
              body: draft,
            });
            close();
            toast(existing ? 'Combo saved' : 'Combo created', 'success');
            await refresh();
          } catch (error) {
            errorBox.textContent = error.message;
            errorBox.classList.remove('hidden');
          }
        });
      },
    },
  );
}

/* ============================================================
   Memory page
   ============================================================ */

function renderMemoryPage() {
  const keys = state.data.keys || [];
  if (!keys.length) {
    $('#view').innerHTML = `
      <div class="card empty-combos">
        <h3>No API keys yet</h3>
        <p>Memory and chat history are kept per API key. Create a key first.</p>
        <button class="btn primary" type="button" data-nav="keys">Go to API keys</button>
      </div>`;
    return;
  }
  if (!keys.some((key) => key.id === state.memoryKey)) state.memoryKey = keys[0].id;
  const key = keys.find((item) => item.id === state.memoryKey);

  $('#view').innerHTML = `
    <div class="memory-layout">
      <aside class="card mem-keys">
        <div class="mem-keys-head">API keys</div>
        <select class="mem-key-select" id="memKeySelect" aria-label="API key">
          ${keys.map((k) => `<option value="${esc(k.id)}" ${k.id === key.id ? 'selected' : ''}>${esc(k.name)} · ${fmtNum(k.memoryCount || 0)} notes</option>`).join('')}
        </select>
        <div class="mem-key-list">
          ${keys
            .map(
              (k) => `<button type="button" class="mem-key ${k.id === key.id ? 'active' : ''}" data-mem-key="${esc(k.id)}">
                <span class="mem-key-name">${esc(k.name)}</span>
                <span class="mem-key-meta">${k.memory === false ? 'memory off' : `${fmtNum(k.memoryCount || 0)} notes`} · ${esc(k.prefix)}</span>
              </button>`,
            )
            .join('')}
        </div>
      </aside>

      <section class="mem-main">
        <div class="card mem-hero">
          <div class="mem-hero-top">
            <div>
              <h3>${esc(key.name)}</h3>
              <p>Only requests made with this key see these notes and this key's chat history.</p>
            </div>
            <label class="switch-lg" title="Use saved memory in replies">
              <input type="checkbox" id="memEnabled" role="switch" ${key.memory !== false ? 'checked' : ''}>
              <span></span>
            </label>
          </div>
          <div class="mem-hero-actions">
            <button class="btn ghost tiny" type="button" id="memClearHistory">Clear chat history</button>
            <button class="btn ghost tiny danger-text" type="button" id="memClearAll">Delete all notes</button>
          </div>
        </div>

        <div class="card mem-card">
          <h3>Add a note</h3>
          <form class="mem-add" id="memAdd">
            <textarea id="memText" rows="2" maxlength="1000" placeholder="Something to remember, e.g. “Reply in Roman Urdu” or “Customer prefers short answers”"></textarea>
            <div class="mem-add-row">
              <input id="memUser" placeholder="User id (optional — empty = everyone on this key)" maxlength="128" autocomplete="off">
              <button class="btn primary" type="submit">Save note</button>
            </div>
          </form>
        </div>

        <div class="card mem-card">
          <div class="mem-list-head">
            <h3>Saved notes</h3>
            <input id="memSearch" class="mem-search" placeholder="Search notes or users" autocomplete="off">
          </div>
          <div id="memList" class="mem-list"><div class="small-empty">Loading…</div></div>
        </div>

        <details class="card mem-card mem-help">
          <summary>Use memory from your app</summary>
          <pre class="mono small">POST /v1/chat/completions
  "user": "customer-42",            ← keeps each person's history apart
  "session_id": "chat-1",           ← one conversation (optional)
  "remember": "Likes short replies" ← save a note while chatting
  "memory": false                   ← skip memory for one request

GET    /v1/memory?user=customer-42
POST   /v1/memory   {"user":"customer-42","content":"..."}
DELETE /v1/memory/&lt;id&gt;?user=customer-42
DELETE /v1/history?user=customer-42   ← forget that user's chats</pre>
        </details>
      </section>
    </div>
  `;

  const base = `/api/keys/${encodeURIComponent(key.id)}`;
  let scopes = [];
  const list = $('#memList');

  const draw = () => {
    const q = ($('#memSearch')?.value || '').trim().toLowerCase();
    const groups = scopes
      .map((scope) => ({
        ...scope,
        items: scope.items.filter((item) => !q || item.content.toLowerCase().includes(q) || String(scope.user || 'everyone').toLowerCase().includes(q)),
      }))
      .filter((scope) => scope.items.length)
      .sort((a, b) => (a.user ? 1 : 0) - (b.user ? 1 : 0));
    if (!groups.length) {
      list.innerHTML = q
        ? '<div class="small-empty">No notes match your search.</div>'
        : '<div class="small-empty">No notes yet. Add one above, or send <code>"remember"</code> in a chat request.</div>';
      return;
    }
    list.innerHTML = groups
      .map(
        (scope) => `<div class="mem-group">
          <div class="mem-group-head">${scope.user ? `User <code>${esc(scope.user)}</code>` : 'Everyone on this key'} <span class="muted">· ${scope.items.length}</span></div>
          ${scope.items
            .map(
              (item) => `<div class="mem-item"><span>${esc(item.content)}</span><small>${esc(item.source || '')} · ${esc(timeAgo(item.created_at))}</small><button type="button" class="combo-btn danger" data-del-mem="${esc(item.id)}" data-user="${esc(scope.user || '')}" aria-label="Delete note">×</button></div>`,
            )
            .join('')}
        </div>`,
      )
      .join('');
  };

  const load = async () => {
    try {
      const data = await api(`${base}/memory`);
      scopes = data.scopes;
      draw();
    } catch (error) {
      list.innerHTML = `<div class="callout warn">${esc(error.message)}</div>`;
    }
  };
  load();

  const pick = (id) => {
    state.memoryKey = id;
    renderMemoryPage();
  };
  $('#view').querySelectorAll('[data-mem-key]').forEach((button) => button.addEventListener('click', () => pick(button.dataset.memKey)));
  $('#memKeySelect').addEventListener('change', (event) => pick(event.target.value));
  $('#memSearch').addEventListener('input', draw);

  $('#memEnabled').addEventListener('change', async (event) => {
    try {
      await api(`${base}/memory`, { method: 'PATCH', body: { memory: event.target.checked } });
      key.memory = event.target.checked;
      toast(event.target.checked ? 'Memory on for this key' : 'Memory off for this key', 'success');
    } catch (error) {
      event.target.checked = !event.target.checked;
      toast(error.message, 'error');
    }
  });

  $('#memAdd').addEventListener('submit', async (event) => {
    event.preventDefault();
    const content = $('#memText').value.trim();
    if (!content) return;
    try {
      await api(`${base}/memory`, { method: 'POST', body: { content, user: $('#memUser').value.trim() } });
      $('#memText').value = '';
      toast('Note saved', 'success');
      load();
      refresh({ background: true });
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  list.addEventListener('click', async (event) => {
    const del = event.target.closest('[data-del-mem]');
    if (!del) return;
    const text = del.closest('.mem-item')?.querySelector('span')?.textContent || '';
    const ok = await dangerConfirm({
      title: 'Delete this note?',
      message: 'The router stops adding it to replies for this key.',
      details: [text.length > 140 ? `${text.slice(0, 140)}…` : text, del.dataset.user ? `User: ${del.dataset.user}` : 'For everyone on this key'],
      confirmLabel: 'Delete note',
      run: (password) => api(`${base}/memory/${encodeURIComponent(del.dataset.delMem)}`, { method: 'DELETE', confirm: password }),
    });
    if (ok) {
      toast('Note deleted', 'success');
      load();
    }
  });

  $('#memClearAll').addEventListener('click', async () => {
    const total = scopes.reduce((sum, scope) => sum + scope.items.length, 0);
    const ok = await dangerConfirm({
      title: `Delete all notes of "${key.name}"?`,
      message: 'Every saved note for this key and all of its users is deleted.',
      details: [`${total} note${total === 1 ? '' : 's'}`, `${scopes.filter((scope) => scope.user).length} user${scopes.filter((scope) => scope.user).length === 1 ? '' : 's'} with their own notes`],
      confirmLabel: 'Delete all notes',
      run: (password) => api(`${base}/memory`, { method: 'DELETE', confirm: password }),
    });
    if (ok) {
      toast('All notes deleted', 'success');
      load();
    }
  });

  $('#memClearHistory').addEventListener('click', async () => {
    const ok = await dangerConfirm({
      title: `Clear chat history of "${key.name}"?`,
      message: 'Remembered conversations are forgotten, so the next requests start fresh chats. Notes are kept.',
      confirmLabel: 'Clear history',
      run: async (password) => {
        const result = await api(`${base}/history`, { method: 'DELETE', confirm: password });
        toast(`Chat history cleared (${result.removed})`, 'success');
      },
    });
    if (!ok) return;
  });
}

function renderKeys() {
  const data = state.data;
  const base = data.server.baseUrl;

  $('#view').innerHTML = `
    <div class="page-head">
      <div>
        <h2>API keys <span class="count-chip">${data.keys.length}</span></h2>
        <p>${data.keys.length ? 'Clients must send a valid bearer token.' : data.server.adminAuth ? 'Create a key to enable client requests.' : 'Local clients can connect without a key.'}</p>
      </div>
      <button class="btn primary" data-action="create-key">${ICON.plus} Create key</button>
    </div>

    <div class="card endpoint-card">
      <div class="endpoint-left">
        <span class="eyebrow"><span class="live-dot"></span> OpenAI base URL</span>
        <div class="endpoint-url mono">${esc(base)}</div>
        <p>OpenAI-compatible (with tool calling) at <code>/v1/chat/completions</code>, and Anthropic-compatible at <code>/v1/messages</code> for Claude Code.</p>
      </div>
      <button class="btn ghost" data-action="copy-base">${ICON.copy} Copy</button>
    </div>

    <div class="card table-card">
      ${
        data.keys.length
          ? keysTable(data.keys)
          : `<div class="empty" style="padding:44px 24px">
              <div class="empty-mark">${ICON.key}</div>
              <h3>No API keys yet</h3>
              <p>Create a key to authenticate clients calling the router.</p>
              <button class="btn primary" data-action="create-key">Create first key</button>
            </div>`
      }
    </div>

    <div class="grid-2">
      <div class="card snippet-card">
        <div class="card-head">
          <div><h3>JavaScript SDK</h3><p>Works with the official OpenAI package.</p></div>
        </div>
        <pre>import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${esc(base)}",
  apiKey: "sk-zr-YOUR_KEY",
});

const reply = await client.chat.completions.create({
  model: "auto",
  messages: [{ role: "user", content: "Hello!" }],
});</pre>
      </div>
      <div class="card snippet-card">
        <div class="card-head">
          <div><h3>Python SDK</h3><p>Point openai-python at the router.</p></div>
        </div>
        <pre>from openai import OpenAI

client = OpenAI(
    base_url="${esc(base)}",
    api_key="sk-zr-YOUR_KEY",
)

reply = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(reply.choices[0].message.content)</pre>
      </div>
    </div>

    <div class="grid-2">
      <div class="card snippet-card">
        <div class="card-head">
          <div><h3>Claude Code</h3><p>Agent mode with tools (read, edit, run). Set these, then run <code>claude</code>.</p></div>
        </div>
        <pre># macOS / Linux
export ANTHROPIC_BASE_URL="${esc(base.replace(/\/v1\/?$/, ''))}"
export ANTHROPIC_AUTH_TOKEN="sk-zr-YOUR_KEY"
export ANTHROPIC_MODEL="claude-sonnet-5-5"
export ANTHROPIC_SMALL_FAST_MODEL="claude-haiku-5-5"
claude

# Windows PowerShell
$env:ANTHROPIC_BASE_URL="${esc(base.replace(/\/v1\/?$/, ''))}"
$env:ANTHROPIC_AUTH_TOKEN="sk-zr-YOUR_KEY"
claude</pre>
      </div>
      <div class="card snippet-card">
        <div class="card-head">
          <div><h3>VS Code &amp; IDEs</h3><p>Cline, Roo Code, Continue, Kilo, Cursor… choose “OpenAI Compatible”.</p></div>
        </div>
        <pre>Provider:  OpenAI Compatible
Base URL:  ${esc(base)}
API key:   sk-zr-YOUR_KEY
Model:     claude-sonnet-5-5   (or auto / a combo)

Tool calling / agent mode: supported
(tools are sent to the model and its calls
 come back as normal tool_calls)</pre>
      </div>
    </div>
  `;
}

function openKeyLimits(key) {
  const models = catalogModels();
  const combos = state.data.settings.combos || [];
  const chosen = new Set(key.limits?.models || []);
  const usage = key.usage || {};
  const option = (id, label, sub) => `<label class="lim-model"><input type="checkbox" value="${esc(id)}" ${chosen.has(id) ? 'checked' : ''}><span><strong>${esc(label)}</strong><small>${esc(sub)}</small></span></label>`;
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>Limits · ${esc(key.name)}</h2>
        <p>Control how much this key can use. Usage resets daily at 00:00 UTC.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <form id="limitsForm" class="lim-form">
      <div class="lim-stats">
        <div><span>Today</span><strong>${fmtNum(usage.dayRequests || 0)}${key.limits?.daily ? ` / ${fmtNum(key.limits.daily)}` : ''}</strong><small>requests</small></div>
        <div><span>Input</span><strong>${fmtNum(usage.inputTokens || 0)}</strong><small>tokens (all time)</small></div>
        <div><span>Output</span><strong>${fmtNum(usage.outputTokens || 0)}</strong><small>tokens (all time)</small></div>
        <div><span>Saved</span><strong>${fmtNum(usage.savedTokens || 0)}</strong><small>by chat reuse</small></div>
        <div><span>Tool calls</span><strong>${fmtNum(usage.toolCalls || 0)}</strong><small>all time</small></div>
        <div><span>Requests</span><strong>${fmtNum(key.requests || 0)}</strong><small>all time</small></div>
      </div>
      <label class="field"><span>Daily request limit (0 = no limit)</span><input type="number" id="limDaily" min="0" max="1000000" value="${esc(key.limits?.daily || 0)}"></label>
      <div class="cf-label">Allowed models <span class="muted">— none ticked = all models</span></div>
      <div class="lim-models">
        ${combos.map((c) => option(`combo/${c.id}`, c.name, 'combo')).join('')}
        ${models.map((m) => option(m.id, m.name || m.id, modelProviderLabel(m.id))).join('')}
      </div>
      <div class="form-error hidden" id="limError"></div>
    </form>
    <div class="modal-actions">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="submit" form="limitsForm">Save limits</button>
    </div>
  `,
    {
      wide: true,
      onMount({ root, close }) {
        $('#limitsForm', root).addEventListener('submit', async (event) => {
          event.preventDefault();
          const picked = [...root.querySelectorAll('.lim-model input:checked')].map((input) => input.value);
          try {
            await api(`/api/keys/${encodeURIComponent(key.id)}`, {
              method: 'PATCH',
              body: { limits: { daily: Number($('#limDaily', root).value) || 0, models: picked } },
            });
            close();
            toast('Limits saved', 'success');
            await refresh();
          } catch (error) {
            const box = $('#limError', root);
            box.textContent = error.message;
            box.classList.remove('hidden');
          }
        });
      },
    },
  );
}

function openCreateKey() {
  openModal(
    `
    <div class="modal-head">
      <div>
        <h2>Create API key</h2>
        <p>Give the key a name so you remember which client uses it.</p>
      </div>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
    </div>
    <form class="form" id="createKeyForm">
      <label class="field">
        <span>Key name</span>
        <input name="name" placeholder="My laptop / app" maxlength="60" autocomplete="off" required>
      </label>
      <div class="form-error hidden" id="keyError"></div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button type="submit" class="btn primary">Create key</button>
      </div>
    </form>
  `,
    {
      onMount({ root, close }) {
        const form = $('#createKeyForm', root);
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const formData = new FormData(form);
          const errorBox = $('#keyError', root);
          const submit = form.querySelector('button[type="submit"]');
          errorBox.classList.add('hidden');
          submit.disabled = true;

          try {
            const result = await api('/api/keys', {
              method: 'POST',
              body: { name: formData.get('name') },
            });
            const modal = $('.modal', root);
            modal.innerHTML = `
              <div class="modal-head">
                <div>
                  <h2 id="dialogTitle">API key created</h2>
                  <p>Copy it now — the full key is shown only once.</p>
                </div>
                <button class="icon-btn" data-close-x aria-label="Close">${ICON.close}</button>
              </div>
              <div class="secret-box">
                <code>${esc(result.secret)}</code>
                <button class="btn tiny ghost" id="copySecret">${ICON.copy} Copy</button>
              </div>
              <div class="modal-actions">
                <button class="btn primary" data-close-x>Done</button>
              </div>`;
            $$('[data-close-x]', modal).forEach((button) => {
              button.addEventListener('click', close);
            });
            $('#copySecret', modal).addEventListener('click', () => {
              copyText(result.secret);
            });
            $('#copySecret', modal).focus();
            toast('API key created', 'success');
            await refresh();
          } catch (error) {
            errorBox.textContent = error.message;
            errorBox.classList.remove('hidden');
            submit.disabled = false;
          }
        });
      },
    },
  );
}

/* ------------------------------------------------------------
   Playground
   ------------------------------------------------------------ */

let chatRenderTimer = null;

function scheduleChatRender(force = false) {
  if (force) {
    renderChatMessages();
    return;
  }
  if (chatRenderTimer) return;
  // Batch stream updates into one paint and only touch the reply being written.
  chatRenderTimer = requestAnimationFrame(() => {
    chatRenderTimer = null;
    if (!patchStreamingBubble()) renderChatMessages();
  });
}

// Update just the last (streaming) reply in place: no list rebuild, no
// replayed animations, and code blocks keep their scroll position.
function patchStreamingBubble() {
  const wrap = $('#pgMessages');
  if (!wrap) return false;
  const index = state.chat.messages.length - 1;
  const message = state.chat.messages[index];
  const node = wrap.lastElementChild;
  if (!message || message.role !== 'assistant' || !node?.classList.contains('assistant')) return false;
  const bubble = node.querySelector('.bubble');
  if (!bubble) return false;

  const nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 160;
  const html = message.content
    ? (message.error ? esc(message.content) : mdLite(message.content))
    : '<span class="typing"><i></i><i></i><i></i></span>';
  if (bubble.dataset.html === html) return true;

  // Remember horizontal scroll of code blocks so long lines don't jump back.
  const scrolls = [...bubble.querySelectorAll('pre')].map((pre) => pre.scrollLeft);
  const template = document.createElement('template');
  template.innerHTML = html;
  morphChildren(bubble, template.content);
  bubble.dataset.html = html;
  bubble.querySelectorAll('pre').forEach((pre, i) => {
    if (scrolls[i]) pre.scrollLeft = scrolls[i];
  });
  if (nearBottom) wrap.scrollTop = wrap.scrollHeight;
  return true;
}

// Minimal DOM morph: keep nodes that did not change, update text in place,
// replace only what differs. Keeps the stream steady on slow phones.
function morphChildren(target, source) {
  const next = [...source.childNodes];
  const current = [...target.childNodes];
  for (let i = 0; i < next.length; i += 1) {
    const want = next[i];
    const have = current[i];
    if (!have) {
      target.appendChild(want);
      continue;
    }
    if (have.nodeType !== want.nodeType || have.nodeName !== want.nodeName) {
      target.replaceChild(want, have);
      continue;
    }
    if (want.nodeType === Node.TEXT_NODE) {
      if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue;
      continue;
    }
    if (want.nodeType === Node.ELEMENT_NODE) {
      if (have.outerHTML === want.outerHTML) continue;
      const sameAttrs =
        have.attributes.length === want.attributes.length &&
        [...want.attributes].every((attr) => have.getAttribute(attr.name) === attr.value);
      if (!sameAttrs) {
        target.replaceChild(want, have);
        continue;
      }
      morphChildren(have, want);
    }
  }
  for (let i = current.length - 1; i >= next.length; i -= 1) {
    if (current[i]) target.removeChild(current[i]);
  }
}

// Light, safe formatting for replies: everything is escaped first, then
// fenced code, inline code, bold, italics, headings and lists are styled.
function mdFormat(text) {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

function mdText(text) {
  const lines = esc(text).split('\n');
  let html = '';
  let list = null;
  const closeList = () => {
    if (list) html += `</${list}>`;
    list = null;
  };
  for (const line of lines) {
    let match = line.match(/^\s*[-*•]\s+(.*)$/);
    if (match) {
      if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      html += `<li>${mdFormat(match[1])}</li>`;
      continue;
    }
    match = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (match) {
      if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
      html += `<li>${mdFormat(match[1])}</li>`;
      continue;
    }
    closeList();
    match = line.match(/^#{1,4}\s+(.*)$/);
    if (match) {
      html += `<h4 class="md-h">${mdFormat(match[1])}</h4>`;
    } else if (line.trim()) {
      html += `<p>${mdFormat(line)}</p>`;
    }
  }
  closeList();
  return html;
}

function mdLite(text) {
  return String(text || '')
    .split('```')
    .map((part, index) => {
      if (index % 2 === 0) return mdText(part);
      const newline = part.indexOf('\n');
      const lang = newline > -1 ? part.slice(0, newline).trim() : '';
      const code = (newline > -1 ? part.slice(newline + 1) : part).replace(/\n$/, '');
      return `<div class="md-code"><div class="md-code-head"><span>${esc(lang || 'code')}</span><button type="button" class="md-copy" data-copy-code>Copy</button></div><pre><code>${esc(code)}</code></pre></div>`;
    })
    .join('');
}

const CHAT_ICON = {
  clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m21.4 11.6-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
};

function missLabel(code) {
  return ({
    new: 'first message',
    expired: 'old chat expired',
    system_changed: 'system prompt changed',
    history_changed: 'history edited',
    reply_changed: 'reply edited by client',
    retry_fresh: 'reuse failed, retried',
  })[code] || code;
}

function routeLabel(route) {
  if (!route) return '';
  const parts = [];
  if (route.combo) parts.push(`combo ${route.combo}`);
  if (route.reason === 'fallback') parts.push(`fallback from ${route.from || 'requested model'}`);
  if (route.reason === 'vision') parts.push(`vision model for images${route.from ? ` (asked ${route.from})` : ''}`);
  return parts.join(' · ');
}

function bubbleHTML(message, index) {
  if (message.role === 'user') {
    const files = (message.files || []).length
      ? `<div class="msg-files">${message.files.map((file) => fileChipHTML(file, false)).join('')}</div>`
      : '';
    return `
      <div class="msg user">
        <div class="msg-user-col">${files}${message.content ? `<div class="bubble">${esc(message.content)}</div>` : ''}</div>
        <div class="msg-avatar user" aria-hidden="true">${CHAT_ICON.user}</div>
      </div>`;
  }

  const streaming = state.chat.busy && index === state.chat.messages.length - 1;
  const chips = [];
  if (message.account) chips.push(`<span class="msg-chip">via ${esc(message.account)}</span>`);
  if (message.model) {
    const modelLabel = modelDisplayName(message.model);
    chips.push(`<span class="msg-chip" title="${esc(message.model)}">${esc(modelLabel)}</span>`);
  }
  if (message.effort) chips.push(`<span class="msg-chip">${esc(message.effort)} effort</span>`);
  if (message.reused) chips.push('<span class="msg-chip">cached chat</span>');
  if (message.compacted) chips.push('<span class="msg-chip route">compacted history</span>');
  const routeChip = routeLabel(message.route);
  if (routeChip) chips.push(`<span class="msg-chip route">${esc(routeChip)}</span>`);

  const body = message.content
    ? (message.error ? esc(message.content) : mdLite(message.content))
    : streaming
      ? '<span class="typing"><i></i><i></i><i></i></span>'
      : '';

  const copy = message.content && !streaming
    ? `<button type="button" class="msg-copy" data-copy-msg="${index}" aria-label="Copy reply" title="Copy reply">${CHAT_ICON.copy}<span>Copy</span></button>`
    : '';

  return `
    <div class="msg assistant ${streaming ? 'streaming' : ''}">
      <div class="msg-avatar bot" aria-hidden="true"><img src="/favicon.svg" width="20" height="20" alt=""></div>
      <div class="msg-body">
        <div class="bubble ${message.error ? 'error' : ''}">${body}</div>
        ${chips.length || copy ? `<div class="msg-foot">${chips.join('')}${copy}</div>` : ''}
      </div>
    </div>`;
}

const PG_SUGGESTIONS = [
  { title: 'Explain routing', hint: 'Round-robin in one sentence', prompt: 'Explain round-robin routing in one sentence.', icon: lineIcon('M4 7h11l-3-3M20 17H9l3 3') },
  { title: 'Write code', hint: 'A small debounce helper', prompt: 'Write a tiny JavaScript debounce function with a comment.', icon: lineIcon('m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14') },
  { title: 'Get ideas', hint: 'Uses for an API gateway', prompt: 'Give me three practical uses for an OpenAI-compatible gateway.', icon: lineIcon('M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z') },
  { title: 'Summarise', hint: 'Why rotate accounts', prompt: 'Summarise the benefits of rotating requests across several accounts, as a short bullet list.', icon: lineIcon('M5 6h14M5 12h10M5 18h7') },
];

// Size the chat to the visible screen (also when the phone keyboard opens).
function fitPlayground() {
  const card = document.querySelector('.playground.pg-v2');
  if (!card || state.page !== 'playground') return;
  const viewport = window.visualViewport;
  const visible = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
  const top = card.getBoundingClientRect().top + (window.scrollY || 0) - (viewport?.offsetTop || 0);
  const gap = window.innerWidth <= 700 ? 0 : 16;
  card.style.height = `${Math.max(360, Math.round(visible - Math.max(top, 0) - gap))}px`;
}
if (!window.__fitPlaygroundBound) {
  window.__fitPlaygroundBound = true;
  window.addEventListener('resize', () => requestAnimationFrame(fitPlayground));
  window.visualViewport?.addEventListener('resize', () => requestAnimationFrame(fitPlayground));
}

function renderChatMessages() {
  const wrap = $('#pgMessages');
  if (!wrap) return;

  if (state.chat.messages.length === 0) {
    wrap.innerHTML = `
      <div class="pg-empty">
        <div class="pg-hero-mark"><img src="/favicon.svg" width="44" height="44" alt=""></div>
        <h3>How can I help today?</h3>
        <p>Each message goes to the next healthy account in your pool. The tag under a reply shows who answered.</p>
        <div class="pg-suggest-grid">
          ${PG_SUGGESTIONS.map(
            (item) => `<button class="pg-suggest" type="button" data-suggestion="${esc(item.prompt)}">
              <span class="pg-suggest-icon" aria-hidden="true">${item.icon}</span>
              <span class="pg-suggest-text"><strong>${esc(item.title)}</strong><small>${esc(item.hint)}</small></span>
            </button>`,
          ).join('')}
        </div>
      </div>`;
    return;
  }

  const nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 140;
  const previous = Number(wrap.dataset.count || 0);
  const grew = previous !== state.chat.messages.length;
  wrap.innerHTML = state.chat.messages.map(bubbleHTML).join('');
  // Only messages that are new get the entrance animation.
  [...wrap.children].forEach((node, i) => {
    if (i >= previous && grew) node.classList.add('enter');
  });
  wrap.dataset.count = String(state.chat.messages.length);
  if (nearBottom || grew) wrap.scrollTop = wrap.scrollHeight;
}

function autoResize(element) {
  if (!element) return;
  element.style.height = 'auto';
  element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
}

function updateSendState() {
  const button = $('#pgSend');
  if (!button) return;
  button.disabled = state.chat.busy;
  button.classList.toggle('busy', state.chat.busy);
  button.setAttribute('aria-label', state.chat.busy ? 'Replying…' : 'Send message');
  button.innerHTML = state.chat.busy ? '<span class="send-spin"></span>' : CHAT_ICON.send;
}

function parseClientEvent(block) {
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n');
  if (raw === '[DONE]') return { type: 'done' };
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function sendChat() {
  if (state.chat.busy) return;
  const input = $('#pgInput');
  if (!input) return;
  const files = state.chat.pending;
  let text = input.value.trim();
  if (!text && files.length === 0) return;
  if (!text) text = files.length === 1 ? 'Please look at the attached file.' : 'Please look at the attached files.';

  // Files are re-sent with their message each turn so the reply keeps their
  // context; the router uses a throwaway chat for them and deletes it after.
  const toWire = (list) =>
    (list || [])
      .filter((file) => file.data)
      .map((file) => ({ name: `file.${file.ext}`, data: file.data }));
  const history = state.chat.messages
    .filter((message) => message.content || (message.files || []).length)
    .map((message) => {
      const item = { role: message.role, content: message.content };
      if (message.role === 'user' && (message.files || []).length) item.attachments = toWire(message.files);
      return item;
    });
  history.push({ role: 'user', content: text, ...(files.length ? { attachments: toWire(files) } : {}) });

  state.chat.busy = true;
  state.chat.messages.push({ role: 'user', content: text, files: [...files] });
  state.chat.pending = [];
  renderPendingFiles();
  const assistant = {
    role: 'assistant',
    content: '',
    account: null,
    model: null,
    effort: null,
    reused: false,
    error: false,
  };
  state.chat.messages.push(assistant);

  input.value = '';
  autoResize(input);
  renderChatMessages();
  updateSendState();

  const route = $('#pgRoute');
  if (route) route.textContent = 'Choosing the next healthy account…';

  try {
    const response = await fetch('/api/playground', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: history,
        model: state.chat.model,
        effort: state.chat.effort,
        sessionId: state.chat.sessionId,
        system: state.chat.system,
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error?.message || `Request failed (${response.status})`);
    }
    if (!response.body) throw new Error('The router returned no stream.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const event = parseClientEvent(block);
        if (!event) continue;

        if (event.type === 'meta') {
          assistant.account = event.account || null;
          assistant.model = event.model || null;
          assistant.effort = event.effort || null;
          assistant.reused = Boolean(event.reused);
          assistant.route = event.route || null;
          assistant.compacted = Boolean(event.compacted);
          if (route) {
            route.textContent = `Streaming via ${event.account || 'the pool'}${
              event.model ? ` · ${event.model}` : ''
            }${event.effort ? ` · ${event.effort} effort` : ''}`;
          }
          scheduleChatRender(true);
        } else if (event.type === 'delta') {
          assistant.content += event.text || '';
          scheduleChatRender();
        } else if (event.type === 'error') {
          throw new Error(event.message || 'Upstream error');
        }
      }
    }

    if (!assistant.content) {
      assistant.content = 'Claude returned an empty response.';
      assistant.error = true;
    }
    if (route) route.textContent = 'Ready · rotates across your pool';
  } catch (error) {
    assistant.error = true;
    assistant.content = assistant.content
      ? `${assistant.content}\n\n[stream error] ${error.message}`
      : error.message || 'Request failed.';
    if (route) route.textContent = 'Error — check the Logs page';
    toast(error.message || 'Playground request failed', 'error');
  } finally {
    state.chat.busy = false;
    renderChatMessages();
    updateSendState();
    const nextInput = $('#pgInput');
    if (nextInput) nextInput.focus();
  }
}

function catalogModels() {
  const models = state.data?.models || [];
  const available = models.filter(
    (model) => model.availableOn === undefined || model.availableOn > 0,
  );
  return available.length ? available : models;
}

function catalogEfforts() {
  const map = new Map();
  for (const option of state.data?.effortOptions || []) {
    map.set(option.id, option);
  }
  for (const model of catalogModels()) {
    for (const option of model.efforts || []) {
      if (!map.has(option.id)) map.set(option.id, option);
    }
  }
  if (map.size === 0) {
    for (const option of [
      { id: 'low', name: 'Low' },
      { id: 'medium', name: 'Medium' },
      { id: 'high', name: 'High' },
      { id: 'xhigh', name: 'Extra' },
      { id: 'max', name: 'Max' },
    ]) {
      map.set(option.id, option);
    }
  }
  return [...map.values()];
}

function effortOptionsForModel(modelId) {
  if (!modelId || modelId === 'auto') return catalogEfforts();
  const model = catalogModels().find(
    (entry) => entry.id === modelId || entry.web === modelId,
  );
  return model?.efforts?.length ? model.efforts : catalogEfforts();
}

function modelOptionsHTML(selected) {
  const models = catalogModels();
  const extra =
    selected &&
    selected !== 'auto' &&
    !models.some((model) => model.id === selected || model.web === selected)
      ? [{ id: selected, name: selected }]
      : [];

  const combos = state.data?.settings?.combos || [];
  const comboGroup = combos.length
    ? `<optgroup label="Combos">${combos
        .map((combo) => `<option value="combo/${esc(combo.id)}" ${selected === `combo/${combo.id}` ? 'selected' : ''}>${esc(combo.name)} · combo</option>`)
        .join('')}</optgroup>`
    : '';
  return [
    `<option value="auto" ${selected === 'auto' ? 'selected' : ''}>Auto (default)</option>`,
    comboGroup,
    combos.length ? '<optgroup label="Models">' : '',
    ...[...models, ...extra.filter((m) => !String(m.id).startsWith('combo/'))].map(
      (model) =>
        `<option value="${esc(model.id)}" ${
          selected === model.id || selected === model.web ? 'selected' : ''
        }>${esc(model.name || model.label || model.id)}</option>`,
    ),
    combos.length ? '</optgroup>' : '',
  ].join('');
}

function effortOptionsHTML(selected, modelId) {
  const options = effortOptionsForModel(modelId);
  const extra =
    selected &&
    selected !== 'auto' &&
    !options.some((option) => option.id === selected)
      ? [{ id: selected, name: selected }]
      : [];

  return [
    `<option value="auto" ${selected === 'auto' ? 'selected' : ''}>Auto · model default</option>`,
    ...[...options, ...extra].map(
      (option) =>
        `<option value="${esc(option.id)}" ${selected === option.id ? 'selected' : ''}>${esc(option.name)}</option>`,
    ),
  ].join('');
}

function renderPlayground() {
  const data = state.data;
  const options = modelOptionsHTML(state.chat.model);
  const effortOptions = effortOptionsHTML(state.chat.effort, state.chat.model);

  $('#view').innerHTML = `
    ${
      data.accounts.length === 0
        ? `<div class="card banner warn">
             <span class="live-dot" style="margin-top:1px;background:var(--amber);box-shadow:0 0 0 3px rgba(255,176,31,.12)"></span>
              <span>No accounts connected yet. Add one to route playground messages.</span>
             <button class="btn tiny ghost" data-goto="accounts">Connect account</button>
           </div>`
        : ''
    }
    <div class="card playground pg-v2">
      <div class="pg-toolbar">
        <div class="pg-title">
          <span class="pg-title-mark"><img src="/favicon.svg" width="18" height="18" alt=""></span>
          <div><strong>Zelon Chat</strong><span id="pgRoute">${state.chat.busy ? 'Replying…' : 'Ready · rotates across your pool'}</span></div>
        </div>
        <div class="pg-controls">
          <label class="pg-select" title="Model">
            <span>Model</span>
            <select id="pgModel" aria-label="Model">${options}</select>
          </label>
          <label class="pg-select" title="Effort">
            <span>Effort</span>
            <select id="pgEffort" aria-label="Effort">${effortOptions}</select>
          </label>
          <button class="pg-icon-btn ${state.chat.showSystem ? 'on' : ''}" id="pgSystemToggle" type="button" aria-label="System prompt" title="System prompt">${CHAT_ICON.sliders}</button>
          <button class="pg-icon-btn" data-action="clear-chat" type="button" aria-label="Clear chat" title="Clear chat">${CHAT_ICON.trash}</button>
        </div>
      </div>
      <div id="pgSystemWrap" class="pg-system ${state.chat.showSystem ? '' : 'hidden'}">
        <label for="pgSystem">System prompt</label>
        <textarea id="pgSystem" rows="3" placeholder="Optional instructions for every reply…">${esc(state.chat.system)}</textarea>
      </div>
      <div id="pgMessages" class="pg-messages"></div>
      <form id="pgForm" class="pg-composer">
        <div class="pg-drop" id="pgDrop" aria-hidden="true"><span>${CHAT_ICON.clip} Drop files to attach</span></div>
        <div class="pg-input-shell">
          <div class="pg-files" id="pgFiles"></div>
          <div class="pg-input-row">
            <button class="pg-attach" type="button" id="pgAttach" aria-label="Attach image or file" title="Attach image or file">${CHAT_ICON.clip}</button>
            <input type="file" id="pgFileInput" multiple hidden accept="${PG_ACCEPT}">
            <textarea id="pgInput" rows="1" placeholder="Message Zelon Chat…" aria-label="Message"></textarea>
            <button class="send-btn" type="submit" id="pgSend" aria-label="Send message" ${state.chat.busy ? 'disabled' : ''}>${CHAT_ICON.send}</button>
          </div>
        </div>
        <div class="pg-hint"><span class="pg-keys"><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · </span><span class="pg-secure">${CHAT_ICON.lock} Files stay in this tab only and are wiped when it closes</span></div>
      </form>
    </div>
  `;

  const input = $('#pgInput');
  const form = $('#pgForm');
  const modelSelect = $('#pgModel');
  const effortSelect = $('#pgEffort');

  modelSelect.addEventListener('change', () => {
    state.chat.model = modelSelect.value;
    localStorage.setItem('zr_pg_model', state.chat.model);
    const allowed = effortOptionsForModel(state.chat.model);
    if (
      state.chat.effort !== 'auto' &&
      !allowed.some((option) => option.id === state.chat.effort)
    ) {
      state.chat.effort = 'auto';
      localStorage.setItem('zr_pg_effort', state.chat.effort);
    }
    effortSelect.innerHTML = effortOptionsHTML(state.chat.effort, state.chat.model);
  });

  effortSelect.addEventListener('change', () => {
    state.chat.effort = effortSelect.value;
    localStorage.setItem('zr_pg_effort', state.chat.effort);
  });

  $('#pgSystemToggle').addEventListener('click', () => {
    state.chat.showSystem = !state.chat.showSystem;
    renderPlayground();
  });

  $('#pgSystem').addEventListener('input', (event) => {
    state.chat.system = event.target.value;
    localStorage.setItem('zr_pg_system', state.chat.system);
  });

  input.addEventListener('input', () => autoResize(input));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendChat();
  });

  const fileInput = $('#pgFileInput');
  $('#pgAttach').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    addPendingFiles(fileInput.files);
    fileInput.value = '';
  });
  input.addEventListener('paste', (event) => {
    const files = [...(event.clipboardData?.files || [])];
    if (files.length) {
      event.preventDefault();
      addPendingFiles(files);
    }
  });
  const card = form.closest('.playground');
  let dragDepth = 0;
  card.addEventListener('dragenter', (event) => {
    if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    card.classList.add('dragging');
  });
  card.addEventListener('dragover', (event) => {
    if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault();
  });
  card.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) card.classList.remove('dragging');
  });
  card.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    card.classList.remove('dragging');
    addPendingFiles(event.dataTransfer?.files || []);
  });
  $('#pgFiles').addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-file]');
    if (!button) return;
    removePendingFile(button.dataset.removeFile);
  });

  renderPendingFiles();
  renderChatMessages();
  updateSendState();
  window.scrollTo(0, 0);
  fitPlayground();
  requestAnimationFrame(fitPlayground);
}

/* ---------- Playground attachments (memory only) ---------- */

const PG_IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const PG_TEXT_EXT = ['txt', 'md', 'csv', 'json', 'js', 'ts', 'py', 'html', 'css', 'xml', 'yaml', 'yml', 'log', 'sql', 'php'];
const PG_ALLOWED_EXT = new Set([...PG_IMAGE_EXT, 'pdf', ...PG_TEXT_EXT]);
const PG_ACCEPT = [...PG_ALLOWED_EXT].map((ext) => `.${ext}`).join(',');
const PG_MAX_FILES = 5;
const PG_MAX_FILE = 10 * 1024 * 1024;
const PG_MAX_TOTAL = 25 * 1024 * 1024;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function chatFiles() {
  return [
    ...state.chat.messages.flatMap((message) => message.files || []),
    ...state.chat.pending,
  ];
}

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

function randomId() {
  try {
    return crypto.randomUUID().slice(0, 12);
  } catch {
    return Math.random().toString(36).slice(2, 14);
  }
}

async function addPendingFiles(fileList) {
  const files = [...(fileList || [])];
  for (const file of files) {
    const ext = String(file.name || '').split('.').pop().toLowerCase();
    const existing = chatFiles();
    if (!PG_ALLOWED_EXT.has(ext)) {
      toast(`${file.name}: this file type is not allowed.`, 'error');
      continue;
    }
    if (existing.length >= PG_MAX_FILES) {
      toast(`You can attach up to ${PG_MAX_FILES} files per chat. Clear the chat to start fresh.`, 'error');
      break;
    }
    if (file.size > PG_MAX_FILE) {
      toast(`${file.name} is larger than 10 MB.`, 'error');
      continue;
    }
    const total = existing.reduce((sum, item) => sum + item.size, 0);
    if (total + file.size > PG_MAX_TOTAL) {
      toast('Attachments in this chat would exceed 25 MB.', 'error');
      continue;
    }
    try {
      const data = await readAsBase64(file);
      const image = PG_IMAGE_EXT.includes(ext);
      state.chat.pending.push({
        id: randomId(),
        // Original name is shown here only; the server receives a random temp name.
        label: String(file.name || `file.${ext}`).slice(0, 80),
        ext: ext === 'jpeg' ? 'jpg' : ext,
        size: file.size,
        kind: image ? 'image' : 'file',
        preview: image ? URL.createObjectURL(file) : '',
        data,
      });
    } catch (error) {
      toast(error.message, 'error');
    }
  }
  renderPendingFiles();
}

function releaseFile(file) {
  if (file?.preview) {
    try {
      URL.revokeObjectURL(file.preview);
    } catch {
      // Ignore.
    }
  }
  if (file) {
    file.data = '';
    file.preview = '';
  }
}

function removePendingFile(id) {
  const index = state.chat.pending.findIndex((file) => file.id === id);
  if (index < 0) return;
  releaseFile(state.chat.pending[index]);
  state.chat.pending.splice(index, 1);
  renderPendingFiles();
}

// Wipe every attached file (pending and already sent) from memory.
function wipeChatFiles() {
  for (const file of state.chat.pending) releaseFile(file);
  for (const message of state.chat.messages) for (const file of message.files || []) releaseFile(file);
  state.chat.pending = [];
}

function fileChipHTML(file, removable) {
  const thumb = file.kind === 'image' && file.preview
    ? `<img src="${esc(file.preview)}" alt="">`
    : `<span class="pg-file-icon">${CHAT_ICON.file}<em>${esc(file.ext.toUpperCase())}</em></span>`;
  return `
    <div class="pg-file ${file.kind}">
      ${thumb}
      <span class="pg-file-meta"><strong title="${esc(file.label)}">${esc(file.label)}</strong><small>${formatBytes(file.size)}</small></span>
      ${removable ? `<button type="button" class="pg-file-x" data-remove-file="${esc(file.id)}" aria-label="Remove ${esc(file.label)}">${CHAT_ICON.x}</button>` : ''}
    </div>`;
}

function renderPendingFiles() {
  const host = $('#pgFiles');
  if (!host) return;
  host.innerHTML = state.chat.pending.map((file) => fileChipHTML(file, true)).join('');
  host.classList.toggle('has-files', state.chat.pending.length > 0);
}

window.addEventListener('pagehide', wipeChatFiles);

/* ------------------------------------------------------------
   Logs & settings
   ------------------------------------------------------------ */

function renderLogs() {
  const data = state.data;
  const logs = state.errorsOnly
    ? data.logs.filter((log) => !log.ok)
    : data.logs;

  $('#view').innerHTML = `
    <div class="page-head">
      <div>
        <h2>Request logs</h2>
        <p>Latest ${data.logs.length} routed attempts, newest first.</p>
      </div>
      <div class="head-actions">
        <button class="btn tiny ${state.errorsOnly ? 'primary' : 'ghost'}" data-action="toggle-errors" aria-pressed="${state.errorsOnly}">Errors only</button>
        <button class="btn tiny ghost" data-action="clear-logs">Clear</button>
      </div>
    </div>
    <div class="card table-card">
      ${logsTable(
        logs,
        state.errorsOnly
          ? 'No errors recorded.'
          : 'No requests yet. Run a chat completion to see traffic here.',
      )}
    </div>
  `;
}

function modelSelectOptions(selected) {
  return modelOptionsHTML(selected);
}

function settingsEffortOptions(selected) {
  const options = catalogEfforts();
  return [
    `<option value="auto" ${selected === 'auto' ? 'selected' : ''}>Auto · follow each model</option>`,
    ...options.map(
      (option) =>
        `<option value="${esc(option.id)}" ${selected === option.id ? 'selected' : ''}>${esc(option.name)}</option>`,
    ),
  ].join('');
}

/* ---------- Combos editor ---------- */

function modelProviderLabel(id) {
  const text = String(id || '').toLowerCase();
  if (text.startsWith('deepseek')) return 'DeepSeek';
  if (text.startsWith('claude')) return 'Claude';
  if (text.startsWith('glm') || text.startsWith('zai')) return 'Z.ai';
  if (text.startsWith('qwen')) return 'Qwen';
  if (text.startsWith('gpt') || text.startsWith('chatgpt') || /^o\d/.test(text)) return 'ChatGPT';
  const head = text.split(/[-/:]/)[0];
  return head ? head[0].toUpperCase() + head.slice(1) : 'Model';
}

function modelLooksVision(id) {
  const text = String(id || '').toLowerCase();
  return text.startsWith('claude') || /(^|[^a-z])(vision|vl)([^a-z]|$)/.test(text);
}

function comboSlugClient(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

function renderSettings() {
  const data = state.data;
  const settings = data.settings;
  const models = catalogModels();
  const syncedAccounts = data.accounts.filter(
    (account) => account.models?.syncedAt,
  ).length;
  const latestSync = Math.max(
    0,
    ...data.accounts.map((account) => toMs(account.models?.syncedAt)),
  );

  $('#view').innerHTML = `
    <div class="settings-grid">
      <form class="card settings-card" id="settingsForm">
        <div class="card-head">
          <div>
            <h3>Routing</h3>
            <p>How requests choose an account, and how failures are handled.</p>
          </div>
        </div>
        <div class="field-grid">
          <label class="field">
            <span>Strategy</span>
            <select name="strategy">
              <option value="round_robin" ${settings.strategy === 'round_robin' ? 'selected' : ''}>Round robin (least recently used)</option>
              <option value="random" ${settings.strategy === 'random' ? 'selected' : ''}>Random</option>
              <option value="least_used" ${settings.strategy === 'least_used' ? 'selected' : ''}>Least used</option>
            </select>
          </label>
          <label class="field">
            <span>Message-limit cooldown (minutes)</span>
            <input type="number" name="cooldownMinutes" min="1" max="1440" value="${Number(settings.cooldownMinutes) || 60}">
          </label>
          <label class="field">
            <span>Default model</span>
            <select name="defaultModel">${modelSelectOptions(settings.defaultModel)}</select>
          </label>
          <label class="field">
            <span>Default effort</span>
            <select name="defaultEffort">${settingsEffortOptions(settings.defaultEffort || 'auto')}</select>
          </label>
          <label class="field">
            <span>Request timeout (seconds)</span>
            <input type="number" name="requestTimeoutSeconds" min="30" max="600" value="${Number(settings.requestTimeoutSeconds) || 180}">
          </label>
        </div>
        <label class="checkline">
          <input type="checkbox" name="reuseConversations" ${settings.reuseConversations !== false ? 'checked' : ''}>
          Reuse Claude conversations per session (Claude accounts only)
        </label>
        <label class="checkline">
          <input type="checkbox" name="deleteConversations" ${settings.deleteConversations ? 'checked' : ''}>
          Delete conversations after each reply when reuse is off
        </label>
        <div class="compact-box">
          <label class="checkline">
            <input type="checkbox" name="compactChats" ${settings.compactChats !== false ? 'checked' : ''}>
            Smart compact — when a long chat must start fresh on an account, send a short AI-written summary of the older messages plus the latest ones instead of everything
          </label>
          <div class="compact-row">
            <label class="field"><span>Compact above (characters)</span><input type="number" name="compactThreshold" min="8000" max="200000" step="1000" value="${esc(settings.compactThreshold ?? 24000)}"></label>
            <label class="field"><span>Keep latest messages word-for-word</span><input type="number" name="compactKeep" min="2" max="20" value="${esc(settings.compactKeep ?? 6)}"></label>
          </div>
        </div>

        <div class="form-error hidden" id="settingsError"></div>
        <div class="card-actions">
          <button class="btn primary" type="submit">Save settings</button>
          <span class="muted small" id="settingsSaved"></span>
        </div>
      </form>

      <div class="stack">
        <div class="card">
          <div class="card-head">
            <div><h3>Server</h3><p>Runtime information.</p></div>
          </div>
          <dl class="kv">
            <div><dt>API base</dt><dd class="mono">${esc(data.server.baseUrl)}</dd></div>
            <div><dt>Version</dt><dd class="mono">v${esc(data.server.version)}</dd></div>
            <div><dt>Uptime</dt><dd class="mono">${esc(fmtUptime(data.server.uptimeSeconds))}</dd></div>
            <div><dt>Started</dt><dd class="mono">${esc(fmtClock(data.server.startedAt))}</dd></div>
            <div><dt>Accounts</dt><dd class="mono">${data.accounts.length}</dd></div>
            <div><dt>API keys</dt><dd class="mono">${data.keys.length}</dd></div>
            <div><dt>Data file</dt><dd class="mono small">${esc(data.server.dataFile)}</dd></div>
          </dl>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>Model catalog</h3><p>Live models reported by the connected accounts.</p></div>
            <button class="btn tiny ghost" type="button" data-action="sync-models">Sync now</button>
          </div>
          <dl class="kv">
            <div><dt>Available models</dt><dd class="mono">${models.length}</dd></div>
            <div><dt>Accounts synced</dt><dd class="mono">${syncedAccounts}/${data.accounts.length}</dd></div>
            <div><dt>Last sync</dt><dd>${latestSync ? esc(timeAgo(latestSync)) : 'never'}</dd></div>
            <div><dt>Effort levels</dt><dd>${catalogEfforts().map((option) => esc(option.name)).join(', ')}</dd></div>
          </dl>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>Access controls</h3><p>Current dashboard and client access.</p></div>
          </div>
          <dl class="kv">
            <div><dt>Admin token</dt><dd>${data.server.adminAuth ? 'Configured' : 'Unset'}</dd></div>
            <div><dt>Client API keys</dt><dd>${data.keys.length ? 'Required' : data.server.adminAuth ? 'Requests blocked until key creation' : 'Open local access'}</dd></div>
            <div><dt>Dashboard connection</dt><dd>${location.protocol === 'https:' ? 'HTTPS' : 'HTTP'}</dd></div>
          </dl>
        </div>

        <div class="card danger-zone">
          <div class="card-head">
            <div><h3>Danger zone</h3><p>Clear the in-memory request history.</p></div>
          </div>
          <div class="card-actions">
            <button class="btn tiny danger" type="button" data-action="clear-logs">Clear logs</button>
          </div>
        </div>
      </div>
    </div>
    <div class="card settings-card moved-card">
      <div class="moved-row">
        <div><h3>Combos & smart fallback</h3><p>Model combos, fallback order and image routing now have their own page.</p></div>
        <button class="btn ghost" type="button" data-nav="combos">Open Combos →</button>
      </div>
    </div>
  `;

  const form = $('#settingsForm');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const errorBox = $('#settingsError');
    const savedLabel = $('#settingsSaved');
    const formData = new FormData(form);
    errorBox.classList.add('hidden');
    submit.disabled = true;

    try {
      const result = await api('/api/settings', {
        method: 'PUT',
        body: {
          strategy: formData.get('strategy'),
          cooldownMinutes: Number(formData.get('cooldownMinutes')),
          defaultModel: formData.get('defaultModel'),
          defaultEffort: formData.get('defaultEffort'),
          requestTimeoutSeconds: Number(formData.get('requestTimeoutSeconds')),
          reuseConversations: formData.get('reuseConversations') === 'on',
          deleteConversations: formData.get('deleteConversations') === 'on',
          compactChats: formData.get('compactChats') === 'on',
          compactThreshold: Number(formData.get('compactThreshold')) || 24000,
          compactKeep: Number(formData.get('compactKeep')) || 6,
        },
      });
      state.data.settings = result.settings;
      toast('Settings saved', 'success');
      if (savedLabel) {
        savedLabel.textContent = 'Saved just now';
        setTimeout(() => {
          if (savedLabel) savedLabel.textContent = '';
        }, 3000);
      }
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.classList.remove('hidden');
    } finally {
      submit.disabled = false;
    }
  });
}

/* ------------------------------------------------------------
   Security
   ------------------------------------------------------------ */

function renderSecurity() {
  const sec = state.security || {};
  const enc = sec.encryption || {};
  const events = Array.isArray(sec.events) ? sec.events : [];
  const blockedIps = Array.isArray(sec.blockedIps) ? sec.blockedIps : [];

  const eventLabel = {
    login_failed: 'login failed',
    login_blocked: 'login blocked (rate)',
    login_ok: 'login ok',
    admin_unauthorized: 'admin unauthorized',
    admin_ip_denied: 'admin IP denied',
    api_key_rejected: 'API key rejected',
    api_key_rate_limited: 'API key rate limited',
    ip_blocked: 'IP blocked (live)',
    ip_blocked_admin: 'IP blocked by admin',
    ip_unblocked_admin: 'IP unblocked by admin',
  };

  const blockedRows = blockedIps
    .map((entry) => {
      const ip = typeof entry === 'string' ? entry : entry.ip;
      const note = typeof entry === 'object' ? entry.note : '';
      return `
        <tr>
          <td class="mono">${esc(ip)}</td>
          <td>${esc(note || '—')}</td>
          <td class="right"><button class="btn tiny ghost" type="button" data-action="unblock-ip" data-ip="${esc(ip)}">Unblock</button></td>
        </tr>`;
    })
    .join('');

  const eventRows = events
    .slice(0, 60)
    .map((event) => {
      const denied = /denied|blocked|rejected|failed/.test(event.type || '');
      const detail = [event.ip, event.path, event.note, event.key, event.message].filter(Boolean).join(' · ');
      return `
        <tr>
          <td class="mono muted">${esc(fmtClock(event.at))}</td>
          <td><span class="badge ${denied ? 'err' : 'ok'}"><i></i>${esc(eventLabel[event.type] || event.type || 'event')}</span></td>
          <td class="mono small">${esc(event.ip || '—')}</td>
          <td class="detail-cell" title="${esc(event.ua || '')}">${esc(detail || '—')}</td>
        </tr>`;
    })
    .join('');

  $('#view').innerHTML = `
    <div class="settings-grid">
      <div class="stack">
        <div class="card">
          <div class="card-head">
            <div><h3>Encryption at rest</h3><p>Secrets stored in <code>data/db.json</code>.</p></div>
          </div>
          <dl class="kv">
            <div><dt>Status</dt><dd>${enc.enabled ? '<span class="badge ok"><i></i>Enabled</span>' : '<span class="badge warn"><i></i>Disabled</span>'}</dd></div>
            <div><dt>Algorithm</dt><dd class="mono">${esc(enc.algorithm || 'none')}</dd></div>
            <div><dt>Key source</dt><dd class="mono">${esc(enc.source || '—')} <small class="muted">${enc.source === 'file' ? '(generated; set DATA_ENCRYPTION_KEY for a stable key)' : ''}</small></dd></div>
          </dl>
          ${!enc.enabled ? `<div class="callout warn">Set <code>DATA_ENCRYPTION_KEY</code> (32-byte hex) and restart to encrypt stored session keys and cookies.</div>` : ''}
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>Block an IP / device</h3><p>Blocked addresses are rejected before anything else, even via proxy/VPN.</p></div>
          </div>
          <div class="field-grid">
            <label class="field"><span>IP or CIDR</span><input id="blockIp" placeholder="203.0.113.40 or 10.0.0.0/8" spellcheck="false" autocomplete="off"></label>
            <label class="field"><span>Note (optional)</span><input id="blockNote" placeholder="e.g. unknown scan" spellcheck="false" autocomplete="off"></label>
          </div>
          <div class="form-error hidden" id="blockError"></div>
          <div class="card-actions">
            <button class="btn primary" type="button" id="blockIpBtn">Block address</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div><h3>Blocked addresses</h3><p>${blockedIps.length} on the list.</p></div>
            <button class="btn tiny ghost" type="button" id="refreshSecurity">Refresh</button>
          </div>
          ${blockedIps.length ? `<div class="table-wrap"><table class="table small">
            <thead><tr><th>Address</th><th>Note</th><th class="right">Action</th></tr></thead>
            <tbody>${blockedRows}</tbody>
          </table></div>` : '<p class="muted">No addresses blocked.</p>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3>Security audit trail</h3><p>Unauthorized access, logins, IP and API-key events.</p></div>
        </div>
        ${events.length ? `<div class="table-wrap"><table class="table small">
          <thead><tr><th>Time</th><th>Event</th><th>IP</th><th>Detail</th></tr></thead>
          <tbody>${eventRows}</tbody>
        </table></div>` : '<p class="muted">No security events recorded yet.</p>'}
        <div class="callout warn" style="margin-top:14px">
          <strong>Tip:</strong> The audit trail is also written to <code>data/security-audit.jsonl</code> for off-dashboard forensics. The <em>live</em> block above uses the real client IP, so it still matches even when the attacker rotates a VPN — as long as <code>TRUST_PROXY</code> is set to your proxy's client-IP header.
        </div>
      </div>
    </div>
  `;

  // Wire up the block / unblock / refresh controls.
  const blockIpBtn = $('#blockIpBtn');
  blockIpBtn?.addEventListener('click', async () => {
    const ip = $('#blockIp').value.trim();
    const note = $('#blockNote').value.trim();
    const errorBox = $('#blockError');
    errorBox?.classList.add('hidden');
    if (!ip) { errorBox.textContent = 'Enter an IP or CIDR.'; errorBox.classList.remove('hidden'); return; }
    try {
      const result = await api('/api/security/block', { method: 'POST', body: { ip, note } });
      toast('Address blocked', 'success');
      await loadSecurityData();
    } catch (error) {
      errorBox.textContent = error.message; errorBox.classList.remove('hidden');
    }
  });
  $('#refreshSecurity')?.addEventListener('click', () => loadSecurityData());
  $$('#view [data-action="unblock-ip"]')?.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ip = btn.dataset.ip;
      const ok = await dangerConfirm({
        title: `Unblock ${ip}?`,
        message: 'This address can reach the router again, including the login page.',
        confirmLabel: 'Unblock',
        run: (password) => api('/api/security/unblock', { method: 'POST', body: { ip }, confirm: password }),
      });
      if (ok) {
        toast('Address unblocked', 'success');
        await loadSecurityData();
      }
    });
  });

  // Initial data load.
  loadSecurityData();
}

async function loadSecurityData() {
  try {
    const data = await api('/api/security/events?limit=100');
    // Stash security payload on state so re-render picks it up.
    state.security = data;
    if (state.page === 'security') renderSecurity();
  } catch { /* dashboard not authenticated; ignore */ }
}

/* ------------------------------------------------------------
   Actions
   ------------------------------------------------------------ */

async function handleAction(action, button) {
  switch (action) {
    case 'add-account':
      openAddAccount();
      return;
    case 'browser-login':
      openBrowserLoginOptions(String(button?.dataset?.name || ''));
      return;
    case 'import-accounts':
      openImportAccounts();
      return;
    case 'export-accounts':
      openExportAccounts();
      return;
    case 'export-selected': {
      const ids = selectedAccountIds();
      if (ids.length === 0) {
        toast('Select at least one account', 'warn');
        return;
      }
      await downloadAccountsExport(ids);
      return;
    }
    case 'clear-selection':
      state.selectedAccounts.clear();
      updateSelectionUI();
      $$('[data-select-account]').forEach((checkbox) => {
        checkbox.checked = false;
      });
      return;
    case 'create-key':
      openCreateKey();
      return;
    case 'copy-base':
      if (state.data) await copyText(state.data.server.baseUrl);
      return;
    case 'copy-curl':
      await copyText(curlSnippet());
      return;
    case 'traffic-range':
      state.trafficHours = Number(button.dataset.hours);
      renderOverview();
      document.querySelector('[data-hours="' + state.trafficHours + '"]').focus();
      return;
    case 'reload':
      window.location.reload();
      return;
    case 'toggle-errors':
      state.errorsOnly = !state.errorsOnly;
      renderLogs();
      return;
    case 'clear-chat':
      wipeChatFiles();
      renderPendingFiles();
      state.chat.messages = [];
      state.chat.sessionId = newChatSessionId();
      localStorage.setItem('zr_pg_session', state.chat.sessionId);
      renderChatMessages();
      return;
    case 'clear-logs': {
      const ok = await dangerConfirm({
        title: 'Clear all request logs?',
        message: 'The request history shown on Logs and Overview is deleted.',
        details: [`${fmtNum(state.data.logs?.length || 0)} log entries`],
        confirmLabel: 'Clear logs',
        run: (password) => api('/api/logs', { method: 'DELETE', confirm: password }),
      });
      if (ok) {
        toast('Logs cleared', 'success');
        await refresh();
      }
      return;
    }
    case 'logout': {
      await api('/api/logout', { method: 'POST' });
      window.location.reload();
      return;
    }
    case 'sync-models': {
      button.classList.add('loading');
      button.disabled = true;
      try {
        const result = await api('/api/models/sync', { method: 'POST' });
        const failed = result.results.filter((entry) => !entry.ok);
        toast(
          failed.length
            ? `Models synced · ${failed.length} account${failed.length === 1 ? '' : 's'} failed`
            : 'Model catalog updated',
          failed.length ? 'warn' : 'success',
        );
        if (failed.length) toast(failed[0].error, 'warn');
        await refresh();
      } finally {
        button.classList.remove('loading');
        button.disabled = false;
      }
      return;
    }
    case 'relogin-account': {
      const account = state.data.accounts.find((item) => item.id === button.dataset.id);
      if (!account) return;
      openReloginModal(account);
      return;
    }
    case 'test-account': {
      const id = button.dataset.id;
      button.classList.add('loading');
      button.disabled = true;
      try {
        const result = await api(`/api/accounts/${encodeURIComponent(id)}/test`, {
          method: 'POST',
        });
        await refresh();
        openTestResult(result);
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        button.classList.remove('loading');
        button.disabled = false;
      }
      return;
    }
    case 'toggle-account': {
      const id = button.dataset.id;
      const account = state.data.accounts.find((item) => item.id === id);
      if (!account) return;
      try {
        await api(`/api/accounts/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: { enabled: !account.enabled },
        });
        toast(account.enabled ? 'Account disabled' : 'Account enabled', 'success');
        await refresh();
      } catch (error) {
        toast(error.message, 'error');
      }
      return;
    }
    case 'delete-account': {
      const id = button.dataset.id;
      const account = state.data.accounts.find((item) => item.id === id);
      if (!account) return;
      const ok = await dangerConfirm({
        title: `Remove ${account.name}?`,
        message: 'This account is disconnected from the router and its saved session is deleted. You would need to sign in again to add it back.',
        details: [`${providerName(account.provider)} account`, account.email ? `Login: ${account.email}` : null].filter(Boolean),
        confirmLabel: 'Remove account',
        run: (password) => api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'DELETE', confirm: password }),
      });
      if (ok) {
        toast('Account removed', 'success');
        await refresh();
      }
      return;
    }
    case 'key-limits': {
      const key = state.data.keys.find((item) => item.id === button.dataset.id);
      if (key) openKeyLimits(key);
      return;
    }
    case 'key-memory': {
      state.memoryKey = button.dataset.id;
      navigate('memory');
      return;
    }
    case 'delete-key': {
      const id = button.dataset.id;
      const key = state.data.keys.find((item) => item.id === id);
      if (!key) return;
      const ok = await dangerConfirm({
        title: `Revoke API key "${key.name}"?`,
        message: 'Apps using this key stop working immediately. Its saved memory and chat history are deleted too.',
        details: [`Key ${key.prefix}`, `${fmtNum(key.requests || 0)} requests so far`, key.memoryCount ? `${key.memoryCount} memory notes` : null].filter(Boolean),
        confirmLabel: 'Revoke key',
        run: (password) => api(`/api/keys/${encodeURIComponent(id)}`, { method: 'DELETE', confirm: password }),
      });
      if (ok) {
        toast('API key revoked', 'success');
        await refresh();
      }
      return;
    }
    default:
  }
}

/* ------------------------------------------------------------
   Boot
   ------------------------------------------------------------ */

function bindGlobalEvents() {
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const nav = target.closest('[data-nav]');
    if (nav) {
      navigate(nav.dataset.nav);
      return;
    }

    const goto = target.closest('[data-goto]');
    if (goto) {
      navigate(goto.dataset.goto);
      return;
    }

    const copyMsg = target.closest('[data-copy-msg]');
    if (copyMsg) {
      const message = state.chat.messages[Number(copyMsg.dataset.copyMsg)];
      if (message?.content) copyText(message.content);
      return;
    }

    const copyCode = target.closest('[data-copy-code]');
    if (copyCode) {
      const code = copyCode.closest('.md-code')?.querySelector('code')?.textContent;
      if (code) copyText(code);
      return;
    }

    const suggestion = target.closest('[data-suggestion]');
    if (suggestion) {
      const input = $('#pgInput');
      if (input) {
        input.value = suggestion.dataset.suggestion;
        input.focus();
        autoResize(input);
        $('#pgForm')?.requestSubmit();
      }
      return;
    }

    if (target.closest('#endpointChip')) {
      if (state.data) copyText(state.data.server.baseUrl);
      return;
    }

    const actionButton = target.closest('[data-action]');
    if (actionButton) {
      handleAction(actionButton.dataset.action, actionButton).catch((error) => {
        toast(error.message || 'Action failed', 'error');
      });
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;

    if (target.id === 'selectAllAccounts') {
      const accounts = state.data?.accounts || [];
      if (target.checked) {
        for (const account of accounts) state.selectedAccounts.add(account.id);
      } else {
        state.selectedAccounts.clear();
      }
      $$('[data-select-account]').forEach((checkbox) => {
        checkbox.checked = target.checked;
      });
      updateSelectionUI();
      return;
    }

    if (target.matches('[data-select-account]')) {
      const id = target.dataset.selectAccount;
      if (!id) return;
      if (target.checked) state.selectedAccounts.add(id);
      else state.selectedAccounts.delete(id);
      updateSelectionUI();
    }
  });

  window.addEventListener('hashchange', () => {
    navigate(location.hash.slice(1) || 'overview');
  });
}

function updateSelectionUI() {
  const accounts = state.data?.accounts || [];
  const count = accounts.filter((account) =>
    state.selectedAccounts.has(account.id),
  ).length;
  const bar = $('#selectionBar');
  if (bar) {
    bar.classList.toggle('hidden', count === 0);
    const strong = bar.querySelector('strong');
    if (strong) strong.textContent = String(count);
  }
  $$('.accounts-table tbody tr').forEach((row) => {
    const checkbox = row.querySelector('[data-select-account]');
    row.classList.toggle('selected', Boolean(checkbox?.checked));
  });
  const all = $('#selectAllAccounts');
  if (all) {
    all.checked =
      accounts.length > 0 &&
      accounts.every((account) => state.selectedAccounts.has(account.id));
  }
}

function selectedAccountIds() {
  return (state.data?.accounts || [])
    .filter((account) => state.selectedAccounts.has(account.id))
    .map((account) => account.id);
}

function boot() {
  initializeNavigation();
  bindGlobalEvents();

  try {
    const loginChannel = new BroadcastChannel('zelon-router-login');
    loginChannel.addEventListener('message', (event) => {
      if (event.data?.type === 'connected') {
        toast(
          event.data.account
            ? `Account connected · ${event.data.account}`
            : 'Account connected via browser login',
          'success',
        );
        refresh();
      }
    });
  } catch {
    // BroadcastChannel is optional.
  }

  localStorage.removeItem('zr_admin_token');
  $('#appRoot')?.classList.add('hidden');
  if (!state.chat.sessionId) {
    state.chat.sessionId = newChatSessionId();
    localStorage.setItem('zr_pg_session', state.chat.sessionId);
  }
  const initial = location.hash.slice(1);
  navigate(Object.hasOwn(PAGES, initial) ? initial : 'overview');

  refresh();

  window.addEventListener('focus', () => {
    if (state.page === 'accounts' && !state.authRequired && !document.hidden) refresh({ background: true });
  });

  setInterval(() => {
    if (document.hidden || state.authRequired) return;
    if (document.body.classList.contains('modal-open')) return;
    refresh({ background: true });
  }, 8000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
