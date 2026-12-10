const DEFAULT_WEB_MODEL = 'claude-sonnet-5-5';
const CREATED = 1730000000;

export const EFFORT_OPTIONS = [
  { id: 'low', name: 'Low' },
  { id: 'medium', name: 'Medium' },
  { id: 'high', name: 'High' },
  { id: 'xhigh', name: 'Extra' },
  { id: 'max', name: 'Max' },
  { id: 'ultracode', name: 'Ultracode' },
];

export const MODEL_ALIASES = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', web: 'claude-sonnet-5-5', tier: 'free' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', web: 'claude-haiku-5-5', tier: 'free' },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', web: 'claude-sonnet-5', tier: 'free' },
  { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6', web: 'claude-sonnet-4-6', tier: 'free' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', web: 'claude-opus-5-5', tier: 'pro' },
  { id: 'claude-opus-5', label: 'Opus 5', web: 'claude-opus-5', tier: 'pro' },
  { id: 'claude-opus-4-8', label: 'Opus 4.8', web: 'claude-opus-4-8', tier: 'pro' },
  { id: 'claude-opus-4-7', label: 'Opus 4.7', web: 'claude-opus-4-7', tier: 'pro' },
  { id: 'claude-opus-4-6', label: 'Opus 4.6', web: 'claude-opus-4-6', tier: 'pro' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', web: 'claude-fable-5-2', tier: 'pro' },
  { id: 'claude-fable-5-1', label: 'Fable 5.1', web: 'claude-fable-5-1', tier: 'pro' },
  { id: 'claude-fable-5', label: 'Fable 5', web: 'claude-fable-5', tier: 'pro' },
  { id: 'claude-3-opus-20240229', label: 'Opus 3', web: 'claude-3-opus-20240229', tier: 'pro' },
  {
    id: 'claude-opus-4-5',
    label: 'Opus 4.5',
    web: 'claude-opus-4-5-20251101',
    tier: 'legacy',
  },
  {
    id: 'claude-opus-4-1',
    label: 'Opus 4.1',
    web: 'claude-opus-4-1-20250805-claude-ai',
    tier: 'legacy',
  },
];

const ALIAS_BY_ID = new Map(MODEL_ALIASES.map((alias) => [alias.id, alias]));
const ALIAS_BY_WEB = new Map(MODEL_ALIASES.map((alias) => [alias.web, alias]));

export function listModelIds() {
  return MODEL_ALIASES.map((alias) => ({
    id: alias.id,
    object: 'model',
    created: CREATED,
    owned_by: 'claude-web',
    label: alias.label,
    name: alias.label,
    web: alias.web,
    tier: alias.tier,
  }));
}

export function parsePublicModel(id) {
  return ALIAS_BY_ID.get(String(id || '').trim().toLowerCase()) || null;
}

export function friendlyModelName(webModel) {
  const text = String(webModel || '');
  const alias = ALIAS_BY_WEB.get(text);
  return alias ? alias.id : text;
}

export function aliasFor(webModel) {
  const text = String(webModel || '');
  return ALIAS_BY_WEB.get(text) || ALIAS_BY_ID.get(text) || null;
}

function modelConfig(account, modelId) {
  const models = account?.modelConfig?.models;
  if (!Array.isArray(models)) return null;
  return models.find((model) => model.id === modelId) || null;
}

function stateThinking(account, modelId) {
  const state = account?.modelConfig?.state;
  if (!state) return null;
  const perModel = Array.isArray(state.thinking_by_model)
    ? state.thinking_by_model.find((entry) => entry.id === modelId)
    : null;
  return perModel?.thinking || state.thinking || null;
}

function mergedThinking(account, modelId) {
  const configThinking = modelConfig(account, modelId)?.thinking || null;
  const state = stateThinking(account, modelId);
  if (!configThinking && !state) return null;
  return {
    type: configThinking?.type || state?.type || null,
    effortOptions: Array.isArray(configThinking?.effort_options)
      ? configThinking.effort_options
      : [],
    defaultEffort: state?.effort || null,
    defaultMode: state?.mode || null,
    alwaysOn: Boolean(configThinking?.always_on),
  };
}

// Models this account can use right now, in a sensible order (Sonnet, then Haiku, then the rest).
export function availableAccountModels(account) {
  const models = Array.isArray(account?.modelConfig?.models) ? account.modelConfig.models : [];
  const usable = models.filter((model) => model?.id && !model.disabled_reason).map((model) => model.id);
  const rank = (id) => (/sonnet/i.test(id) ? 0 : /haiku/i.test(id) ? 1 : 2);
  return usable.sort((a, b) => rank(a) - rank(b));
}

export function accountDefaultModel(account, settings = {}) {
  const chosen = pickDefaultModel(account, settings);
  if (isModelAvailable(account, chosen)) return chosen;
  // The preferred model is switched off for this account; use one it can run.
  return availableAccountModels(account)[0] || chosen;
}

function pickDefaultModel(account, settings = {}) {
  if (account?.model) return account.model;

  const preferred = String(settings.defaultModel || '').trim();
  if (
    preferred &&
    preferred !== 'auto' &&
    preferred !== 'default' &&
    !/^(deepseek|qwen|glm|zai|gpt|chatgpt|o\d)/.test(preferred.toLowerCase())
  ) {
    const alias = ALIAS_BY_ID.get(preferred.toLowerCase());
    return alias ? alias.web : preferred;
  }

  const fromClaude = account?.modelConfig?.state?.model;
  if (fromClaude) return fromClaude;

  return DEFAULT_WEB_MODEL;
}

export function resolveModelForAccount(requested, account, settings = {}) {
  const raw = String(requested || '').trim().toLowerCase();

  if (!raw || raw === 'auto' || raw === 'default') {
    return accountDefaultModel(account, settings);
  }

  const alias = ALIAS_BY_ID.get(raw);
  if (alias) return alias.web;

  if (raw.startsWith('claude-')) return raw;

  return accountDefaultModel(account, settings);
}

export function isModelAvailable(account, modelId) {
  const models = account?.modelConfig?.models;
  if (!Array.isArray(models) || models.length === 0) return true;
  const found = models.find((model) => model.id === modelId);
  if (!found) return true;
  return !found.disabled_reason;
}

function normalizeEffort(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'default') return null;
  if (raw === 'extra') return 'xhigh';
  if (raw === 'minimal') return 'low';
  if (raw === 'extra_high' || raw === 'x-high') return 'xhigh';
  return raw;
}

export function resolveEffortForAccount(requested, account, modelId) {
  const thinking = mergedThinking(account, modelId);
  if (!thinking || !thinking.type || thinking.type === 'none') {
    return { effort: null, thinkingMode: null, options: [] };
  }

  const options = thinking.effortOptions.map((option) => option.id);
  const recommended =
    thinking.effortOptions.find((option) => option.recommended)?.id || null;
  const fallback =
    thinking.defaultEffort ||
    recommended ||
    (options.includes('medium') ? 'medium' : options[0]) ||
    null;

  const wanted = normalizeEffort(requested);
  let effort = null;

  if (wanted && (options.length === 0 || options.includes(wanted))) {
    effort = wanted;
  } else if (fallback && (options.length === 0 || options.includes(fallback))) {
    effort = fallback;
  } else if (options.length > 0) {
    effort = options[0];
  }

  let thinkingMode = null;
  if (thinking.type === 'effort_and_mode') {
    thinkingMode = thinking.defaultMode || 'auto';
  }

  return {
    effort,
    thinkingMode,
    options: thinking.effortOptions.map((option) => ({
      id: option.id,
      name: option.name || option.id,
      recommended: Boolean(option.recommended),
    })),
  };
}

function comboEntries(settings) {
  const combos = Array.isArray(settings?.combos) ? settings.combos : [];
  return combos.map((combo) => ({
    id: `combo/${combo.id}`,
    object: 'model',
    created: CREATED,
    owned_by: 'zelon-combo',
    label: `${combo.name} (combo)`,
    name: `${combo.name} (combo)`,
    combo: true,
    models: combo.models,
  }));
}

export function publicModelList(accounts, settings = null) {
  const available = aggregateModels(accounts).filter((model) => model.availableOn > 0);
  if (available.length === 0) return [...comboEntries(settings), ...listModelIds()];

  return [...comboEntries(settings), ...available.map((model) => {
    const alias = aliasFor(model.id);
    const webId = String(model.id).toLowerCase();
    const owner = webId.startsWith('deepseek')
      ? 'deepseek-web'
      : webId.startsWith('qwen')
        ? 'qwen-web'
        : webId.startsWith('glm') || webId.startsWith('zai')
          ? 'zai-web'
          : webId.startsWith('gpt') || webId.startsWith('chatgpt') || /^o\d/.test(webId)
            ? 'openai-web'
            : 'claude-web';
    return {
      id: alias?.id || model.id,
      object: 'model',
      created: CREATED,
      owned_by: owner,
      label: model.name,
      name: model.name,
      web: model.id,
      tier: alias?.tier || null,
      efforts: model.efforts,
    };
  })];
}

export function aggregateModels(accounts) {
  const map = new Map();

  for (const account of accounts) {
    const models = account?.modelConfig?.models;
    if (!Array.isArray(models)) continue;

    for (const model of models) {
      let entry = map.get(model.id);
      if (!entry) {
        entry = {
          id: model.id,
          name: model.name || model.id,
          label: model.name || model.id,
          short_name: model.short_name || model.name || model.id,
          description: model.description || '',
          section: model.section || 'main',
          web: model.id,
          availableOn: 0,
          disabledOn: 0,
          accountCount: 0,
          efforts: [],
        };
        map.set(model.id, entry);
      }

      entry.accountCount += 1;
      if (model.disabled_reason) entry.disabledOn += 1;
      else entry.availableOn += 1;
      if (model.description && !entry.description) entry.description = model.description;

      for (const option of model.thinking?.effort_options || []) {
        if (!entry.efforts.some((item) => item.id === option.id)) {
          entry.efforts.push({
            id: option.id,
            name: option.name || option.id,
            recommended: Boolean(option.recommended),
          });
        }
      }
    }
  }

  const models = [...map.values()];

  const nameGroups = new Map();
  for (const model of models) {
    const key = String(model.name || '').trim().toLowerCase();
    if (!key) continue;
    if (!nameGroups.has(key)) nameGroups.set(key, []);
    nameGroups.get(key).push(model);
  }
  for (const group of nameGroups.values()) {
    if (group.length < 2) continue;
    for (const model of group) {
      model.name = `${model.name} (${model.id})`;
      model.label = model.name;
    }
  }

  models.sort((a, b) => {
    if (a.section === 'main' && b.section !== 'main') return -1;
    if (b.section === 'main' && a.section !== 'main') return 1;
    if (b.availableOn !== a.availableOn) return b.availableOn - a.availableOn;
    return a.name.localeCompare(b.name);
  });

  return models;
}
