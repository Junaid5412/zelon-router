// Smart compact: keep long chats small when a new upstream chat has to start.
//
// When the router cannot continue an existing chat (first message on an
// account, account switch, fallback, expired chat) it would normally resend the
// whole history. For long histories it instead sends:
//   [system prompt] + [short summary of the older messages] + [recent messages]
// The summary is written by the AI once, cached per conversation, and only
// extended with the messages that became "older" since — so it is not
// regenerated on every request. If summarising fails, a trimmed extract of the
// older messages is used instead, so a reply is never blocked by compaction.
import { sha256 } from './util.js';

const CACHE_MAX = 400;
const CHUNK_CHARS = 22_000; // stays well under DeepSeek's ~40k input cap
const MAX_SUMMARY_CALLS = 6;
const MESSAGE_CLIP = 12_000;
const summaries = new Map(); // chatKey -> { coveredCount, coveredHash, summary, at }

export const DEFAULT_COMPACT = { enabled: true, threshold: 24_000, keep: 6 };

export function compactSettings(settings = {}) {
  const threshold = Number(settings.compactThreshold);
  const keep = Number(settings.compactKeep);
  return {
    enabled: settings.compactChats !== false,
    threshold: Number.isFinite(threshold) ? Math.min(200_000, Math.max(8_000, threshold)) : DEFAULT_COMPACT.threshold,
    keep: Number.isFinite(keep) ? Math.min(20, Math.max(2, Math.round(keep))) : DEFAULT_COMPACT.keep,
  };
}

function messageText(message, toText) {
  const text = toText(message.content).trim();
  return text.length > MESSAGE_CLIP ? `${text.slice(0, MESSAGE_CLIP)}\n…[trimmed]` : text;
}

function transcript(list, toText) {
  return list
    .map((message) => `${message.role === 'assistant' ? 'Assistant' : 'User'}: ${messageText(message, toText)}`)
    .join('\n\n');
}

function remember(chatKey, entry) {
  summaries.delete(chatKey);
  summaries.set(chatKey, { ...entry, at: Date.now() });
  while (summaries.size > CACHE_MAX) summaries.delete(summaries.keys().next().value);
}

function extract(older, toText) {
  // Used only if the AI could not write a summary: first request in full-ish,
  // then a short line per message, newest last, within a budget.
  const lines = [];
  let budget = 6_000;
  const first = older.find((m) => m.role !== 'assistant');
  if (first) {
    const text = messageText(first, toText).slice(0, 1_500);
    lines.push(`- First request: ${text}`);
    budget -= text.length;
  }
  for (const message of older.slice(-24)) {
    const text = messageText(message, toText).replace(/\s+/g, ' ').slice(0, 220);
    if (budget - text.length < 0) break;
    lines.push(`- ${message.role === 'assistant' ? 'Assistant' : 'User'}: ${text}`);
    budget -= text.length;
  }
  return lines.join('\n');
}

const INSTRUCTION = [
  'You are compressing a conversation so it can continue in a new chat without losing context.',
  'Write a compact summary (at most ~500 words) as bullet points covering: the user\'s goals and requirements,',
  'important facts and numbers, decisions made, names of files, functions, products or people,',
  'code or commands that matter (short), and anything still open or promised.',
  'Write only the summary, no introduction or closing line. Keep the language the user wrote in.',
].join(' ');

/**
 * @returns {Promise<null | { prompt: string, summaryChars: number, olderCount: number, recentCount: number, cached: boolean, fallback: boolean }>}
 */
export async function compactConversation({ messages, chatKey, settings, buildPrompt, toText, summarize, limitChars }) {
  const cfg = compactSettings(settings);
  if (!cfg.enabled) return null;

  const system = messages.filter((m) => m && (m.role === 'system' || m.role === 'developer'));
  const convo = messages.filter((m) => m && m.role !== 'system' && m.role !== 'developer' && toText(m.content).trim());
  const full = buildPrompt(messages);
  const threshold = Math.min(cfg.threshold, limitChars || Infinity);
  if (full.length <= threshold || convo.length <= 2) return null;

  // Recent messages stay word-for-word; start them on a user turn.
  let cut = Math.max(1, convo.length - cfg.keep);
  while (cut > 1 && convo[cut].role === 'assistant') cut -= 1;
  const older = convo.slice(0, cut);
  const recent = convo.slice(cut);
  if (!older.length) return null;

  const hashOf = (list) => sha256(transcript(list, toText)).slice(0, 24);
  const saved = summaries.get(chatKey);
  let summary = '';
  let cached = false;
  let fallback = false;
  let start = 0;

  if (saved && saved.coveredCount <= older.length && hashOf(older.slice(0, saved.coveredCount)) === saved.coveredHash) {
    summary = saved.summary;
    start = saved.coveredCount;
    cached = start === older.length;
  }

  if (start < older.length) {
    // Summarise only what is new, in chunks that fit any provider.
    const pending = older.slice(start);
    const chunks = [];
    let current = [];
    let size = 0;
    for (const message of pending) {
      const length = messageText(message, toText).length + 20;
      if (current.length && size + length > CHUNK_CHARS) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      current.push(message);
      size += length;
    }
    if (current.length) chunks.push(current);

    try {
      for (const chunk of chunks.slice(-MAX_SUMMARY_CALLS)) {
        const prompt = [
          INSTRUCTION,
          summary ? `\n[Summary so far]\n${summary}` : '',
          `\n[Conversation to add]\n${transcript(chunk, toText)}`,
        ].join('\n');
        const next = String((await summarize(prompt)) || '').trim();
        if (!next) throw new Error('empty summary');
        summary = next.slice(0, 8_000);
      }
    } catch {
      summary = [summary, extract(pending, toText)].filter(Boolean).join('\n');
      fallback = true;
    }
    if (!fallback) remember(chatKey, { coveredCount: older.length, coveredHash: hashOf(older), summary });
  }

  const prompt = buildPrompt([
    ...system,
    { role: 'system', content: `[Summary of the earlier conversation — continue from here]\n${summary}` },
    ...recent,
  ]);
  if (prompt.length >= full.length) return null;
  return { prompt, summaryChars: summary.length, olderCount: older.length, recentCount: recent.length, cached, fallback };
}

export function compactCacheSize() {
  return summaries.size;
}
