import { RouterError, estimateTokens, sha256, sleep, uuid } from './util.js';
import { getConversation, save, saveConversation, state } from './store.js';
import { acquire, candidateAccounts, markFailure, markSuccess, release } from './router.js';
import {
  getLastAssistantUuid,
  refreshCloudflareCookiesForAccount,
  streamCompletion,
} from './claude.js';
import { resolveDeepSeekRequest, streamCompletion as deepSeekStreamCompletion } from './deepseek.js';
import { getWebProvider } from './web-providers/index.js';
import { isWebProvider, normalizeProvider } from './provider-specs.js';
import { compactConversation } from './compact.js';
import {
  collectAttachmentRefs,
  hasImageAttachments,
  resolveAttachments,
} from './attachments.js';
import {
  accountServes,
  blockModel,
  buildModelPlan,
  isModelSpecificError,
} from './routing.js';
import {
  friendlyModelName,
  isModelAvailable,
  resolveEffortForAccount,
  resolveModelForAccount,
} from './models.js';

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part) return '';
        if (typeof part === 'string') return part;
        if ((part.type === 'text' || part.type === 'input_text') && typeof part.text === 'string') {
          return part.text;
        }
        if (part.type === 'image_url' || part.type === 'image' || part.type === 'input_image') {
          return '[image attached]';
        }
        if (
          part.type === 'input_file' ||
          part.type === 'file' ||
          part.type === 'document'
        ) {
          const name = part.file?.filename || part.filename || part.name || 'attachment';
          return `[file: ${name}]`;
        }
        if (part.type === 'input_audio' || part.type === 'audio') return '[audio attached]';
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') {
    return content.text;
  }
  return '';
}

export function buildPrompt(messages) {
  const systemParts = [];
  const turns = [];

  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    const text = contentToText(message.content).trim();
    if (!text) continue;
    if (message.role === 'system' || message.role === 'developer') {
      systemParts.push(text);
    } else if (message.role === 'assistant') {
      turns.push({ role: 'assistant', text });
    } else {
      turns.push({ role: 'user', text });
    }
  }

  if (turns.length === 0) {
    throw new RouterError('No user message found in "messages".', {
      status: 400,
      code: 'bad_request',
    });
  }

  const system = systemParts.join('\n\n').trim();
  const systemBlock = system ? `[System instructions]\n${system}\n\n` : '';

  if (turns.length === 1 && turns[0].role === 'user') {
    return `${systemBlock}${turns[0].text}`;
  }

  const transcript = turns
    .map((turn) => `${turn.role === 'user' ? 'Human' : 'Assistant'}: ${turn.text}`)
    .join('\n\n');

  return `${systemBlock}${transcript}\n\nAssistant:`;
}

function lastAssistantText(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.role === 'assistant') return contentToText(list[i].content);
  }
  return '';
}

// User-side texts after the last assistant message: what is new in this turn.
function textsAfterLastAssistant(messages) {
  const list = Array.isArray(messages) ? messages : [];
  let last = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.role === 'assistant') {
      last = i;
      break;
    }
  }
  if (last < 0) return [];
  const out = [];
  for (const message of list.slice(last + 1)) {
    if (!message || message.role === 'assistant' || message.role === 'system' || message.role === 'developer') continue;
    const text = contentToText(message.content).trim();
    if (text) out.push(text);
  }
  return out;
}

// Short fingerprints of the system prompt's lines, so a changed system prompt
// can be sent as a small update instead of starting a new chat.
const MAX_SYSTEM_LINES = 4000;
function systemLineHashes(systemTexts) {
  const out = [];
  for (const line of systemTexts.join('\n').split('\n')) {
    const clean = line.trim();
    if (clean) out.push(sha256(clean).slice(0, 8));
    if (out.length >= MAX_SYSTEM_LINES) break;
  }
  return out;
}

function systemDelta(systemTexts, oldHashes) {
  if (!Array.isArray(oldHashes) || !oldHashes.length) return null;
  const known = new Set(oldHashes);
  const lines = systemTexts.join('\n').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const added = lines.filter((line) => !known.has(sha256(line).slice(0, 8)));
  // Mostly a different prompt: a fresh chat is the honest choice.
  if (added.length > Math.max(40, lines.length * 0.5)) return null;
  return added;
}

// Fingerprint of a reply, tolerant to whitespace differences.
function replyHash(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  return clean ? sha256(clean).slice(0, 16) : '';
}

function collectMessageTexts(messages) {
  const userTexts = [];
  const systemTexts = [];

  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    const text = contentToText(message.content).trim();
    if (!text) continue;
    if (message.role === 'system' || message.role === 'developer') {
      systemTexts.push(text);
    } else if (message.role !== 'assistant') {
      userTexts.push(text);
    }
  }

  return { userTexts, systemTexts };
}

function pruneChatSessions(account) {
  const sessions = account.chatSessions;
  if (!sessions || typeof sessions !== 'object') return;

  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const entries = Object.entries(sessions).sort(
    (a, b) => (a[1]?.updatedAt || 0) - (b[1]?.updatedAt || 0),
  );

  for (const [key, value] of entries) {
    if ((value?.updatedAt || 0) < cutoff) delete sessions[key];
  }

  const remaining = Object.keys(sessions);
  if (remaining.length > 40) {
    const sorted = remaining.sort(
      (a, b) => (sessions[a]?.updatedAt || 0) - (sessions[b]?.updatedAt || 0),
    );
    for (const key of sorted.slice(0, sorted.length - 40)) {
      delete sessions[key];
    }
  }
}

function conversationPlan(options) {
  const {
    account,
    sessionKey,
    systemHash,
    userTexts,
    explicitSession,
    fullPrompt,
    reuseEnabled,
    lastAssistantHash,
    maxAgeMs = 0,
    tailTexts = [],
    systemTexts = [],
  } = options;

  const existing = account.chatSessions?.[sessionKey];
  const fresh = !maxAgeMs || !existing?.updatedAt || Date.now() - existing.updatedAt < maxAgeMs;
  const global = getConversation(sessionKey);
  let conversationId = null;
  let parentUuid = null;
  let prompt = fullPrompt;
  let reused = false;
  let miss = null;

  if (!reuseEnabled) miss = 'off';
  else if (!existing?.conversationId || !existing?.parentUuid) miss = 'new';
  else if (!fresh) miss = 'expired';

  if (
    !miss &&
    existing?.systemHash === systemHash
  ) {
    const history = Array.isArray(existing.userHistory) ? existing.userHistory : [];
    const prefixMatches =
      userTexts.length > history.length &&
      history.every((text, index) => userTexts[index] === text);
    const statelessSession = Boolean(explicitSession) && userTexts.length > 0;

    // If the client sent back the previous reply, it must be the reply we
    // stored for this conversation; otherwise this is a different chat that
    // happens to start the same way, so start fresh instead of mixing them.
    const replyMatches =
      !lastAssistantHash || !existing.lastOutputHash || existing.lastOutputHash === lastAssistantHash;

    if ((prefixMatches || statelessSession) && replyMatches) {
      conversationId = existing.conversationId;
      parentUuid = existing.parentUuid;
      const start = prefixMatches ? history.length : userTexts.length - 1;
      prompt = userTexts.slice(start).join('\n\n') || fullPrompt;
      reused = true;
    }
  }

  // The client edited or trimmed earlier messages, or its system prompt /
  // tool list changed, but it is clearly continuing from the reply we gave
  // (same reply fingerprint). The upstream chat still has everything, so
  // send only what is new — plus the changed system lines, if any.
  if (!miss && !reused) {
    const strictReply = Boolean(lastAssistantHash) && existing.lastOutputHash === lastAssistantHash;
    if (!strictReply) miss = lastAssistantHash ? 'reply_changed' : 'history_changed';
    else if (!tailTexts.length) miss = 'history_changed';
    else {
      let update = '';
      if (existing.systemHash !== systemHash) {
        const added = systemDelta(systemTexts, existing.systemLines);
        if (!added) miss = 'system_changed';
        else if (added.length) update = `[Updated instructions — these add to or replace the earlier ones]\n${added.join('\n')}\n\n`;
      }
      if (!miss) {
        conversationId = existing.conversationId;
        parentUuid = existing.parentUuid;
        prompt = update + tailTexts.join('\n\n');
        reused = true;
      }
    }
  }
  if (reused) miss = null;

  if (!conversationId) conversationId = uuid();

  return {
    conversationId,
    parentUuid,
    prompt,
    reused,
    createConversation: !reused,
    keepConversation: reuseEnabled,
    miss,
    ownerAccountId: global?.lastAccountId || account.id,
  };
}

// Ask the account's AI for a summary in a throwaway chat (deleted afterwards).
async function summarizeWith(account, provider, text, signal) {
  const timeout = AbortSignal.timeout(90_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const stream =
    provider === 'deepseek'
      ? deepSeekStreamCompletion(account, { prompt: text, modelType: 'default', thinkingEnabled: false, signal: combined, keepConversation: false, purge: true })
      : isWebProvider(provider)
        ? getWebProvider(provider).stream(account, {
            prompt: text,
            model:
              getWebProvider(provider).resolveRequest('auto', 'auto', account, {})?.id ||
              account.model ||
              'auto',
            signal: combined,
          })
        : streamCompletion(account, {
            prompt: text,
            conversationId: uuid(),
            createConversation: true,
            keepConversation: false,
            model: resolveModelForAccount('auto', account, state().settings),
            signal: combined,
            purge: true,
          });
  let out = '';
  for await (const chunk of stream) {
    out += chunk;
    if (out.length > 9_000) break;
  }
  account.stats = account.stats || { requests: 0, success: 0, errors: 0 };
  account.stats.compactions = (account.stats.compactions || 0) + 1;
  return out;
}

function normalizeError(error) {
  if (error instanceof RouterError) return error;
  return new RouterError(error?.message || 'Upstream error', {
    status: 502,
    code: 'upstream',
  });
}

export async function* generateReply(options) {
  const {
    messages,
    model: requestedModel,
    effort: requestedEffort,
    sessionId,
    source = 'api',
    clientId = null,
    scope = null,
    // Per-provider message variants (e.g. a shorter tool list for DeepSeek).
    altMessages = null,
    // Turns a raw reply into the form clients send back (tool calls), so chat
    // reuse can match the next request.
    canonicalize = null,
    // Models this API key may use (empty = all).
    allowedModels = null,
    signal,
    onStart,
    // Called whenever the model sends data (keeps idle time limits fresh).
    onActivity = null,
  } = options;
  const db = state();
  const attachmentRefs = collectAttachmentRefs(messages);
  const attachments = await resolveAttachments(attachmentRefs, { signal });
  const hasAttachments = attachments.length > 0;
  const hasImages = hasImageAttachments(attachments);
  const prompt = buildPrompt(messages);
  const deepseekMessages = Array.isArray(altMessages?.deepseek) ? altMessages.deepseek : messages;
  const deepseekPrompt = deepseekMessages === messages ? prompt : buildPrompt(deepseekMessages);
  const promptFor = (provider) => (provider === 'deepseek' ? deepseekPrompt : prompt);
  const outputHash = (text) => replyHash(canonicalize ? canonicalize(text) : text);
  const { userTexts, systemTexts } = collectMessageTexts(messages);
  const systemHash = sha256(systemTexts.join('\n\n')).slice(0, 16);
  const explicitSession = String(sessionId || '').trim();
  // Include the caller in both explicit and inferred session identities.
  // The caller's scope (API key + end user) is part of the identity, so
  // conversations never cross keys or users.
  const callerScope = scope || `${source}:${clientId || 'open'}`;
  const sessionKey = sha256(JSON.stringify([
    source, clientId, callerScope, explicitSession ? 'explicit' : 'auto',
    explicitSession || userTexts[0] || '',
  ])).slice(0, 24);
  const lastAssistantHash = replyHash(lastAssistantText(messages));
  const tailTexts = textsAfterLastAssistant(messages);
  const systemLines = systemLineHashes(systemTexts);
  const reuseEnabled = db.settings.reuseConversations !== false && !hasAttachments;
  let candidates = candidateAccounts();

  if (reuseEnabled && candidates.length > 1) {
    const preferred = candidates.filter(
      (account) =>
        account.chatSessions?.[sessionKey]?.conversationId ||
        getConversation(sessionKey)?.lastAccountId === account.id,
    );
    if (preferred.length > 0) {
      const preferredIds = new Set(preferred.map((account) => account.id));
      candidates = [
        ...preferred,
        ...candidates.filter((account) => !preferredIds.has(account.id)),
      ];
    }
  }

  if (candidates.length === 0) {
    const hasEnabledAccounts = db.accounts.some((account) => account.enabled);
    throw new RouterError(
      hasEnabledAccounts
        ? 'Every account is busy or cooling down. Try again in a moment.'
        : 'No accounts connected yet. Open the dashboard and add a session first.',
      { status: 503, code: hasEnabledAccounts ? 'no_capacity' : 'no_accounts' },
    );
  }

  let lastError = null;
  let skippedForModel = 0;

  function routeInfo(target) {
    if (!target) return null;
    const info = { reason: target.reason };
    if (routePlan?.combo) info.combo = routePlan.combo.name;
    if (target.from) info.from = friendlyModelName(target.from);
    if (target.reason === 'requested' && !info.combo) return null;
    return info;
  }

  const maxRateLimitAttempts = 4;
  const retryDelays = [2000, 4000, 7000];

  // Compact, token-cheap handoff context for cross-account resume: when this
  // session is owned by a different account and the account we're about to start
  // on has no live conversation, inject the last exchange so continuity is kept
  // without the client re-sending its whole history.
  function handoffContext(targetAccount) {
    if (!reuseEnabled) return '';
    const record = getConversation(sessionKey);
    if (!record || !record.lastOutput || record.lastAccountId === targetAccount.id) return '';
    const history = Array.isArray(record.userHistory) ? record.userHistory : [];
    const lastUser = history.length ? history[history.length - 1] : '';
    const tail = (text, n) => {
      const s = String(text || '').replace(/\s+/g, ' ').trim();
      return s.length > n ? `${s.slice(0, n - 1)}…` : s;
    };
    return [
      '[Router context — previous turn on another account; continue naturally]',
      `Assistant previously said: ${tail(record.lastOutput, 500)}`,
      lastUser ? `Most recent user request: ${tail(lastUser, 300)}` : '',
    ].filter(Boolean).join('\n') + '\n\n';
  }

  // One compaction per request, whichever account needs it first.
  let compactPromise = null;
  function compactFor(account, provider) {
    if (!compactPromise) {
      compactPromise = compactConversation({
        messages: provider === 'deepseek' ? deepseekMessages : messages,
        chatKey: `${callerScope}|${sessionKey}`,
        settings: db.settings,
        buildPrompt,
        toText: contentToText,
        // DeepSeek takes ~40k characters per message: always stay below.
        limitChars: provider === 'deepseek' ? 32_000 : 0,
        summarize: (text) => summarizeWith(account, provider, text, signal),
      }).catch(() => null);
    }
    return compactPromise;
  }

  // Ordered list of models to try (requested model or combo, vision swap,
  // then smart fallbacks). Each model is tried on every account that can
  // serve it before the router moves on to the next model.
  const routePlan = buildModelPlan({
    requested: requestedModel,
    hasImages,
    settings: db.settings,
    accounts: db.accounts,
  });
  if (Array.isArray(allowedModels) && allowedModels.length) {
    const allowed = new Set(allowedModels.map((id) => String(id)));
    routePlan.targets = routePlan.targets.filter((t) => t.model === 'auto' || allowed.has(t.model));
    if (!routePlan.targets.length) {
      throw new RouterError('This API key is not allowed to use that model.', { status: 403, code: 'model_not_allowed' });
    }
  }
  const deadAccounts = new Set();

  for (const target of routePlan.targets) {
  const targetModel = target.model;
  for (const account of candidates) {
    if (deadAccounts.has(account.id)) continue;
    if (!accountServes(account, targetModel)) {
      skippedForModel += 1;
      continue;
    }
    if (signal?.aborted) {
      throw new RouterError('Client disconnected.', {
        status: 499,
        code: 'aborted',
        retryable: false,
      });
    }

    const provider = normalizeProvider(account.provider);
    const webProvider = isWebProvider(provider) ? getWebProvider(provider) : null;
    let model = null;
    let effortPlan = { effort: null, thinkingMode: null };
    let deepSeekPlan = null;
    let webPlan = null;
    let plan = null;

    if (webProvider) {
      webPlan = webProvider.resolveRequest(
        targetModel,
        requestedEffort ?? db.settings.defaultEffort ?? 'auto',
        account,
        { hasImage: hasImages },
      );
      if (!webPlan) {
        skippedForModel += 1;
        continue;
      }
      model = webPlan.id;
      plan = {
        conversationId: null,
        parentUuid: null,
        prompt: promptFor(provider),
        reused: false,
        createConversation: true,
        keepConversation: false,
      };
    } else if (provider === 'deepseek') {
      deepSeekPlan = resolveDeepSeekRequest(
        targetModel,
        requestedEffort ?? db.settings.defaultEffort ?? 'auto',
        account,
        { hasImage: hasImages },
      );
      if (!deepSeekPlan) {
        skippedForModel += 1;
        continue;
      }
      model = deepSeekPlan.id;
      // DeepSeek chats can be continued too (only the new message is sent).
      // Chats idle for 7 days can't be continued there, so stop at 6.
      plan = conversationPlan({
        account,
        sessionKey,
        systemHash,
        userTexts,
        explicitSession,
        fullPrompt: promptFor(provider),
        reuseEnabled,
        lastAssistantHash,
        maxAgeMs: 6 * 24 * 60 * 60_000,
        tailTexts,
        systemTexts,
      });
      if (!plan.reused) {
        plan.conversationId = null;
        plan.parentUuid = null;
      }
    } else {
      if (String(targetModel || '').trim().toLowerCase().startsWith('deepseek')) {
        skippedForModel += 1;
        continue;
      }
      model = resolveModelForAccount(targetModel, account, db.settings);
      if (!isModelAvailable(account, model)) {
        skippedForModel += 1;
        continue;
      }

      effortPlan = resolveEffortForAccount(
        requestedEffort ?? db.settings.defaultEffort ?? 'auto',
        account,
        model,
      );
      plan = conversationPlan({
        account,
        sessionKey,
        systemHash,
        userTexts,
        explicitSession,
        fullPrompt: promptFor(provider),
        reuseEnabled,
        lastAssistantHash,
        tailTexts,
        systemTexts,
      });

      // If this account has no live conversation for the session but another
      // account does, inject a compact context line so the new account continues
      // naturally without the client re-sending its full history.
      if (!plan.reused && !hasAttachments) {
        const handoff = handoffContext(account);
        if (handoff) {
          plan.prompt = handoff + plan.prompt;
        }
      }
    }

    // Fresh upstream chat + long history: send a summary of the older part
    // plus the recent messages instead of everything.
    let compactInfo = null;
    if (!plan.reused && !hasAttachments) {
      compactInfo = await compactFor(account, provider);
      if (compactInfo) plan.prompt = compactInfo.prompt;
    }
    const freshPrompt = compactInfo ? compactInfo.prompt : promptFor(provider);

    if (!acquire(account)) continue;

    const startedAt = Date.now();
    let emitted = false;
    let output = '';
    let attempt = 0;
    let cloudflareRefreshed = false;
    let freshRetry = false;

    try {
      for (;;) {
        attempt += 1;
        const attemptInputTokens = estimateTokens(plan.prompt);
        // What a fresh chat would have cost minus what was actually sent.
        const savedTokens = plan.reused || compactInfo ? Math.max(0, estimateTokens(promptFor(provider)) - attemptInputTokens) : 0;
        let stream = null;
        const usage = { cachedTokens: 0 };

        try {
          stream =
            webProvider
              ? webProvider.stream(account, {
                  prompt: plan.prompt,
                  model,
                  effort: webPlan.effort || requestedEffort || db.settings.defaultEffort || 'auto',
                  thinkingEnabled: webPlan.thinkingEnabled,
                  attachments,
                  signal,
                  usage,
                })
              : provider === 'deepseek'
              ? deepSeekStreamCompletion(account, {
                  prompt: plan.prompt,
                  modelType: deepSeekPlan.modelType,
                  thinkingEnabled: deepSeekPlan.thinkingEnabled,
                  attachments,
                  signal,
                  purge: hasAttachments,
                  conversationId: plan.reused ? plan.conversationId : null,
                  parentMessageId: plan.reused ? plan.parentUuid : null,
                  keepConversation: plan.keepConversation,
                  usage,
                })
              : streamCompletion(account, {
                  prompt: plan.prompt,
                  conversationId: plan.conversationId,
                  createConversation: plan.createConversation,
                  parentMessageUuid: plan.parentUuid,
                  keepConversation: plan.keepConversation,
                  model,
                  effort: effortPlan.effort,
                  thinkingMode: effortPlan.thinkingMode,
                  attachments,
                  signal,
                  purge: hasAttachments,
                  usage,
                });
          const first = await stream.next();
          if (first.done) {
            throw new RouterError('The upstream account returned an empty response.', {
              status: 502,
              code: 'empty',
            });
          }

          emitted = true;
          output += first.value;
          if (onStart) {
            onStart({
              account,
              model,
              effort: effortPlan.effort,
              thinkingMode: effortPlan.thinkingMode,
              reused: plan.reused,
              compacted: Boolean(compactInfo),
              inputTokens: attemptInputTokens,
              savedTokens,
              route: routeInfo(target),
            });
          }
          onActivity?.();
          yield first.value;

          for await (const chunk of stream) {
            output += chunk;
            onActivity?.();
            yield chunk;
          }

          markSuccess(account, {
            model: friendlyModelName(model),
            effort: effortPlan.effort,
            reused: plan.reused,
            ms: Date.now() - startedAt,
            chars: output.length,
            inputTokens: attemptInputTokens,
            outputTokens: estimateTokens(output),
            cachedTokens: usage.cachedTokens,
            savedTokens,
            compacted: Boolean(compactInfo),
            source,
            route: routeInfo(target),
            miss: plan.reused ? null : (freshRetry ? 'retry_fresh' : plan.miss),
          });

          if (provider === 'deepseek' && reuseEnabled) {
            const ids = usage.deepseek;
            if (ids?.sessionId && ids?.messageId) {
              if (!account.chatSessions) account.chatSessions = {};
              account.chatSessions[sessionKey] = {
                conversationId: ids.sessionId,
                parentUuid: String(ids.messageId),
                userHistory: userTexts,
                systemHash,
                systemLines,
                scope: callerScope,
                lastOutputHash: outputHash(output),
                updatedAt: Date.now(),
              };
              pruneChatSessions(account);
              saveConversation(sessionKey, {
                lastAccountId: account.id,
                scope: callerScope,
                systemHash,
                userHistory: userTexts,
                lastOutput: output,
              });
              save();
            } else if (plan.reused) {
              delete account.chatSessions?.[sessionKey];
              save();
            }
          }

          if (provider === 'claude' && reuseEnabled) {
            let lastUuid = null;
            try {
              lastUuid = await getLastAssistantUuid(
                account,
                plan.conversationId,
                signal,
              );
            } catch {
              // Keep the reply even if the tree could not be re-read.
            }

            if (lastUuid) {
              if (!account.chatSessions) account.chatSessions = {};
              account.chatSessions[sessionKey] = {
                conversationId: plan.conversationId,
                parentUuid: lastUuid,
                userHistory: userTexts,
                systemHash,
                systemLines,
                scope: callerScope,
                lastOutputHash: outputHash(output),
                updatedAt: Date.now(),
              };
              pruneChatSessions(account);
              // Global, cross-account record so a different account can resume this session.
              saveConversation(sessionKey, {
                lastAccountId: account.id,
                scope: callerScope,
                systemHash,
                userHistory: userTexts,
                lastOutput: output,
              });
              save();
            } else if (plan.reused) {
              delete account.chatSessions?.[sessionKey];
              save();
            }
          }
          return;
        } catch (error) {
          const err = normalizeError(error);
          if (err.code === 'aborted' || signal?.aborted) throw err;

          if (!emitted && err.code === 'cloudflare' && !cloudflareRefreshed) {
            cloudflareRefreshed = true;
            try {
              await stream?.return?.();
            } catch {
              // Ignore cleanup failures.
            }
            const refreshed = await refreshCloudflareCookiesForAccount(account);
            if (refreshed) continue;
          }

          if (
            !emitted &&
            plan.reused &&
            !freshRetry &&
            err.code !== 'rate_limit' &&
            err.code !== 'cloudflare' &&
            err.code !== 'auth' &&
            err.code !== 'access_denied' &&
            err.code !== 'aborted'
          ) {
            freshRetry = true;
            if (account.chatSessions) delete account.chatSessions[sessionKey];
            save();
            try {
              await stream?.return?.();
            } catch {
              // Ignore cleanup failures.
            }
            plan.reused = false;
            plan.parentUuid = null;
            if (!compactInfo && !hasAttachments) {
              compactInfo = await compactFor(account, provider);
            }
            plan.prompt = compactInfo ? compactInfo.prompt : promptFor(provider);
            plan.conversationId = provider === 'deepseek' ? null : uuid();
            plan.createConversation = true;
            plan.keepConversation = reuseEnabled;
            continue;
          }

          const canRetry =
            !emitted &&
            err.code === 'rate_limit' &&
            !err.dailyLimit &&
            attempt < maxRateLimitAttempts;

          if (canRetry) {
            try {
              await stream?.return?.();
            } catch {
              // Ignore cleanup failures.
            }
            await sleep(retryDelays[attempt - 1] ?? 7000);
            if (signal?.aborted) {
              throw new RouterError('Client disconnected.', {
                status: 499,
                code: 'aborted',
                retryable: false,
              });
            }
            continue;
          }

          // A model refused by this account (not available / not allowed)
          // is skipped on this account for a while, but the account itself
          // stays usable for the next model. Any other failure (auth, limits,
          // network, Cloudflare) takes the account out for this request.
          const modelProblem = isModelSpecificError(err);
          if (modelProblem) {
            blockModel(account, targetModel);
            if (model && model !== targetModel) blockModel(account, model);
          } else {
            deadAccounts.add(account.id);
          }
          markFailure(account, err, {
            modelSpecific: modelProblem,
            route: routeInfo(target),
            model: friendlyModelName(model),
            effort: effortPlan.effort,
            reused: plan.reused,
            ms: Date.now() - startedAt,
            inputTokens: attemptInputTokens,
            outputTokens: estimateTokens(output),
            cachedTokens: usage.cachedTokens,
            source,
          });
          lastError = err;
          if (emitted) throw err;
          break;
        } finally {
          if (stream) {
            try {
              await stream.return?.();
            } catch {
              // Ignore cleanup failures.
            }
          }
        }
      }
    } finally {
      release(account);
    }
  }
  }

  if (!lastError && skippedForModel > 0) {
    throw new RouterError(
      routePlan.targets.length > 1
        ? `No connected account can serve "${requestedModel}" or its fallback models (${routePlan.targets.map((t) => t.model).join(', ')}).`
        : `Model "${requestedModel}" is not available on the connected accounts. Sync models or pick another model.`,
      { status: 400, code: 'model_unavailable' },
    );
  }

  if (lastError?.code === 'rate_limit') {
    lastError.message = `${lastError.message} Press Test on the account to refresh its session cookies.`;
  }

  throw (
    lastError ||
    new RouterError('All accounts failed. Check the dashboard logs.', {
      status: 502,
      code: 'all_failed',
    })
  );
}

export async function completeReply(options) {
  const { messages, model } = options;
  const chunks = [];
  let meta = null;

  for await (const chunk of generateReply({
    ...options,
    onStart: (info) => {
      meta = info;
    },
  })) {
    chunks.push(chunk);
  }

  const output = chunks.join('');
  const promptTokens = meta?.inputTokens || estimateTokens(buildPrompt(messages));
  const completionTokens = estimateTokens(output);

  return {
    output,
    account: meta?.account?.name || null,
    model: friendlyModelName(meta?.model || model || 'auto'),
    effort: meta?.effort || null,
    reused: Boolean(meta?.reused),
    route: meta?.route || null,
    savedTokens: meta?.savedTokens || 0,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
    },
  };
}
