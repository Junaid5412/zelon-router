export const PROVIDERS = {
  claude: {
    id: 'claude',
    label: 'Claude',
    loginUrl: 'https://claude.ai/login',
    homeUrl: 'https://claude.ai/new',
    cookieDomains: ['claude.ai'],
    tokenLabel: 'sessionKey',
    tokenKind: 'cookie',
    manualHint: 'DevTools → Application → Cookies → claude.ai → sessionKey',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    loginUrl: 'https://chat.deepseek.com/sign_in',
    homeUrl: 'https://chat.deepseek.com/',
    cookieDomains: ['deepseek.com'],
    tokenLabel: 'userToken',
    tokenKind: 'localStorage',
    manualHint: 'DevTools → Application → Local Storage → chat.deepseek.com → userToken.value',
  },
  zai: {
    id: 'zai',
    label: 'Z.ai',
    loginUrl: 'https://chat.z.ai/',
    homeUrl: 'https://chat.z.ai/',
    cookieDomains: ['z.ai'],
    tokenLabel: 'access token',
    tokenKind: 'token',
    manualHint: 'Sign in at chat.z.ai, then use the browser login or paste the Bearer token from /api/v1/auths/.',
  },
  qwen: {
    id: 'qwen',
    label: 'Qwen',
    loginUrl: 'https://chat.qwen.ai/',
    homeUrl: 'https://chat.qwen.ai/',
    cookieDomains: ['qwen.ai'],
    tokenLabel: 'refresh token',
    tokenKind: 'cookie',
    manualHint: 'DevTools → Application → Cookies → qwen.ai → refresh_token',
  },
  chatgpt: {
    id: 'chatgpt',
    label: 'ChatGPT',
    loginUrl: 'https://chatgpt.com/',
    homeUrl: 'https://chatgpt.com/',
    cookieDomains: ['chatgpt.com', 'openai.com'],
    tokenLabel: 'session cookie',
    tokenKind: 'cookie',
    manualHint: 'DevTools → Application → Cookies → chatgpt.com → __Secure-next-auth.session-token',
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS);
export const WEB_PROVIDER_IDS = ['zai', 'qwen', 'chatgpt'];

export function normalizeProvider(value) {
  const id = String(value || '').trim().toLowerCase();
  return PROVIDERS[id] ? id : 'claude';
}

export function isWebProvider(value) {
  return WEB_PROVIDER_IDS.includes(normalizeProvider(value));
}

export function providerSpec(value) {
  return PROVIDERS[normalizeProvider(value)];
}

export function providerLabel(value) {
  return providerSpec(value).label;
}

export function providerCookieDomains(value) {
  return providerSpec(value).cookieDomains;
}

export function providerCookieMatches(cookie, provider) {
  const domain = String(cookie?.domain || '').replace(/^\./, '').toLowerCase();
  if (!domain) return false;
  return providerCookieDomains(provider).some(
    (allowed) => domain === allowed || domain.endsWith(`.${allowed}`),
  );
}
