// Smart model routing: combos, automatic fallback and image-aware model choice.
//
// The router no longer thinks in "one model, one provider". For every request
// it builds an ordered plan of models to try:
//   1. the model you asked for (or every model of a combo you picked),
//   2. if a request carries images and that model cannot see images, the best
//      vision model of the same AI is used in its place,
//   3. when smart fallback is on, similar models follow: same family first
//      (e.g. a newer/older Sonnet), then other models of the same AI closest in
//      strength, then the closest models of other AIs.
// Each model is tried on every account that can serve it before moving on.
//
// Nothing here is hard-wired to Claude or DeepSeek: models are discovered from
// the accounts' own model catalogs, so a new AI or a new model is picked up
// automatically. Family, strength and vision are read from the catalog when the
// provider reports them, otherwise guessed from the model name.

import { parsePublicModel } from './models.js';
import { normalizeProvider } from './provider-specs.js';

const MAX_TARGETS = 8;
const MODEL_BLOCK_MINUTES = 30;
// account id + model -> until (ms). Kept in memory: a model that an account
// refused is skipped on that account for a while, the account stays usable.
const modelBlocks = new Map();

export function blockModel(account, model, minutes = MODEL_BLOCK_MINUTES) {
  if (!account?.id || !model || model === 'auto') return;
  modelBlocks.set(`${account.id}|${model}`, Date.now() + minutes * 60_000);
}

export function isModelBlocked(account, model) {
  const key = `${account?.id}|${model}`;
  const until = modelBlocks.get(key);
  if (!until) return false;
  if (until < Date.now()) {
    modelBlocks.delete(key);
    return false;
  }
  return true;
}

// Public alias -> the id accounts list in their catalogs.
export function canonicalModel(id) {
  const text = String(id || '').trim();
  return parsePublicModel(text)?.web || text;
}
const MAX_PER_OTHER_PROVIDER = 2;

// Matched against whole words of the model id (so "gemini" is not "mini").
const FAMILY_RULES = [
  { words: ['fable', 'mythos'], family: 'fable', strength: 5 },
  { words: ['opus'], family: 'opus', strength: 4.5 },
  { words: ['sonnet'], family: 'sonnet', strength: 3.6 },
  { words: ['haiku'], family: 'haiku', strength: 2.5 },
  { words: ['expert'], family: 'expert', strength: 3.9 },
  { words: ['reasoner', 'reasoning', 'r1', 'thinking', 'o1', 'o3', 'o4'], family: 'reasoner', strength: 3.7 },
  { words: ['vision', 'vl'], family: 'vision', strength: 2.9 },
  { words: ['chat', 'v3'], family: 'chat', strength: 3.2 },
  { words: ['mini', 'lite', 'nano', 'flash', 'small', 'tiny'], family: 'lite', strength: 2.3 },
  { words: ['pro', 'large', 'ultra', 'max', 'plus'], family: 'large', strength: 4.2 },
];

export function accountProvider(account) {
  return normalizeProvider(account?.provider);
}

export function providerFromModelId(id) {
  const text = String(id || '').toLowerCase();
  if (text.startsWith('deepseek')) return 'deepseek';
  if (text.startsWith('claude')) return 'claude';
  if (text.startsWith('glm') || text.startsWith('zai')) return 'zai';
  if (text.startsWith('qwen')) return 'qwen';
  if (text.startsWith('gpt') || text.startsWith('chatgpt') || /^o\d/.test(text)) return 'chatgpt';
  const head = text.split(/[-/:]/)[0];
  return head || 'unknown';
}

function parseVersion(id) {
  const text = String(id || '').toLowerCase().replace(/\d{8}/g, '');
  const match = /(\d+)(?:[-.](\d+))?/.exec(text);
  if (!match) return 0;
  return Number(match[1]) + (match[2] ? Number(`0.${match[2]}`) : 0);
}

export function describeModel(id, entry = null) {
  const text = String(id || '').toLowerCase();
  const words = text.split(/[^a-z0-9]+/).filter(Boolean);
  const rule = FAMILY_RULES.find((item) => item.words.some((word) => words.includes(word)));
  const provider = entry?.provider || providerFromModelId(id);
  let vision;
  if (typeof entry?.vision === 'boolean') vision = entry.vision;
  else if (provider === 'claude') vision = true; // Claude web models read images and PDFs.
  else vision = /vision|\bvl\b|-vl|omni|4o|gemini|gpt-4\.1|gpt-5|pixtral|llava/.test(text);
  return {
    id,
    provider,
    family: rule?.family || 'general',
    strength: rule?.strength ?? 3,
    version: parseVersion(id),
    vision,
  };
}

// All models that at least one enabled account can serve right now.
export function routingCatalog(accounts) {
  const map = new Map();
  for (const account of accounts || []) {
    if (!account?.enabled) continue;
    const provider = accountProvider(account);
    for (const model of account?.modelConfig?.models || []) {
      if (!model?.id || model.disabled_reason) continue;
      let entry = map.get(model.id);
      if (!entry) {
        const vision =
          typeof model.vision === 'boolean'
            ? model.vision
            : Array.isArray(model.capabilities)
              ? model.capabilities.includes('vision') || model.capabilities.includes('image')
              : undefined;
        entry = { ...describeModel(model.id, { provider, vision }), name: model.name || model.id, accounts: 0 };
        map.set(model.id, entry);
      }
      entry.accounts += 1;
    }
  }
  return map;
}

function closeness(base, other) {
  return Math.abs(base.strength - other.strength) - other.version * 0.01;
}

function sortedAlternatives(base, pool, hasImages = false) {
  // Without images, image-only models are a last resort within each AI.
  const visionLast = (list) =>
    hasImages ? list : [...list.filter((m) => m.family !== 'vision'), ...list.filter((m) => m.family === 'vision')];
  const sameFamily = pool
    .filter((m) => m.provider === base.provider && m.family === base.family)
    .sort((a, b) => b.version - a.version);
  const sameProvider = pool
    .filter((m) => m.provider === base.provider && m.family !== base.family)
    .sort((a, b) => closeness(base, a) - closeness(base, b));
  const perProvider = new Map();
  const others = [];
  for (const model of pool
    .filter((m) => m.provider !== base.provider)
    .sort((a, b) => closeness(base, a) - closeness(base, b))) {
    const count = perProvider.get(model.provider) || 0;
    if (count >= MAX_PER_OTHER_PROVIDER) continue;
    perProvider.set(model.provider, count + 1);
    others.push(model);
  }
  return [...sameFamily, ...visionLast(sameProvider), ...visionLast(others)];
}

function bestVisionFor(base, catalog) {
  const pool = [...catalog.values()].filter((m) => m.vision && m.id !== base.id);
  const same = pool.filter((m) => m.provider === base.provider);
  const list = (same.length ? same : pool).sort((a, b) => closeness(base, a) - closeness(base, b));
  return list[0] || null;
}

export function comboSlug(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function findCombo(settings, requested) {
  const raw = String(requested || '').trim().toLowerCase();
  if (!raw) return null;
  const combos = Array.isArray(settings?.combos) ? settings.combos : [];
  const key = raw.startsWith('combo/') ? raw.slice(6) : raw.startsWith('combo:') ? raw.slice(6) : null;
  return (
    combos.find((combo) => combo.id === key) ||
    combos.find((combo) => `combo/${combo.id}` === raw) ||
    combos.find((combo) => String(combo.name || '').toLowerCase() === raw) ||
    null
  );
}

// Clean up combos sent from the dashboard.
export function sanitizeCombos(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input.slice(0, 20)) {
    const name = String(raw?.name || '').trim().slice(0, 40);
    const id = comboSlug(raw?.id || name);
    if (!name || !id || seen.has(id)) continue;
    const models = [];
    for (const model of Array.isArray(raw?.models) ? raw.models : []) {
      const value = String(model || '').trim().slice(0, 80);
      if (value && /^[a-z0-9._:/-]+$/i.test(value) && !models.includes(value) && !value.startsWith('combo')) {
        models.push(value);
      }
      if (models.length >= 8) break;
    }
    if (!models.length) continue;
    seen.add(id);
    out.push({ id, name, models, fallback: raw?.fallback !== false });
  }
  return out;
}

// Build the ordered list of models to try for one request.
export function buildModelPlan({ requested, hasImages = false, settings = {}, accounts = [] }) {
  const catalog = routingCatalog(accounts);
  const smart = settings.smartFallback !== false;
  const raw = String(requested || '').trim();
  const combo = findCombo(settings, raw);

  if (!combo && (!raw || ['auto', 'default'].includes(raw.toLowerCase()))) {
    return { combo: null, targets: [{ model: 'auto', reason: 'requested' }] };
  }

  const wanted = (combo ? combo.models : [raw]).map(canonicalModel);
  const targets = [];
  const add = (model, reason, from = null) => {
    if (!model || targets.some((t) => t.model === model) || targets.length >= MAX_TARGETS) return;
    targets.push({ model, reason, ...(from ? { from } : {}) });
  };

  for (const id of wanted) {
    const entry = catalog.get(id) || describeModel(id);
    if (hasImages && !entry.vision) {
      const vision = bestVisionFor(entry, catalog);
      if (vision) add(vision.id, 'vision', id);
      continue;
    }
    add(id, combo ? 'combo' : 'requested');
  }

  if (smart && (!combo || combo.fallback !== false)) {
    const base = catalog.get(wanted[0]) || describeModel(wanted[0]);
    const pool = [...catalog.values()].filter(
      (m) => !targets.some((t) => t.model === m.id) && (!hasImages || m.vision),
    );
    for (const alt of sortedAlternatives(base, pool, hasImages)) add(alt.id, 'fallback', targets[0]?.model || wanted[0]);
  }

  return { combo, targets };
}

// Can this account serve this model right now?
export function accountServes(account, model) {
  if (model === 'auto') return true;
  if (isModelBlocked(account, model)) return false;
  const provider = accountProvider(account);
  const list = account?.modelConfig?.models;
  if (Array.isArray(list) && list.length) {
    const found = list.find((m) => m.id === model);
    if (found) return !found.disabled_reason;
  }
  // Not in this account's (possibly unsynced) catalog: go by the model's AI.
  return providerFromModelId(model) === provider;
}

// Errors that are about the model, not the account (so the account stays usable).
export function isModelSpecificError(error) {
  const text = `${error?.message || ''} ${error?.detail || ''}`;
  if (error?.code === 'model_unavailable') return true;
  if (/subscription_required|upgrade to plus|work_subscription|work only/i.test(text)) return true;
  return /model/i.test(text) && /(not available|isn.?t available|unavailable|not allowed|invalid model|not supported|does not support|unsupported|no access)/i.test(text);
}

// Clients like Claude Code ask for exact versions ("claude-sonnet-4-5-2025…").
// If no account has that exact model, use the newest available model of the
// same family (e.g. the account's Sonnet) instead of failing first.
export function mapClientModel(requested, accounts) {
  const raw = String(requested || '').trim();
  if (!raw || ['auto', 'default'].includes(raw.toLowerCase()) || raw.startsWith('combo')) return raw;
  const catalog = routingCatalog(accounts);
  const canonical = canonicalModel(raw);
  if (catalog.has(raw) || catalog.has(canonical)) return catalog.has(canonical) ? canonical : raw;
  const want = describeModel(canonical);
  if (want.family === 'general') return raw;
  const same = [...catalog.values()]
    .filter((m) => m.provider === want.provider && m.family === want.family)
    .sort((a, b) => b.version - a.version);
  return same[0]?.id || raw;
}
