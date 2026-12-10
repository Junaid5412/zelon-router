import assert from 'node:assert/strict';
import test from 'node:test';
import { compactConversation } from '../lib/compact.js';
import { isDailyLimitMessage, minutesUntilDeepSeekReset } from '../lib/deepseek.js';

const toText = (content) => String(content ?? '');
const buildPrompt = (messages) =>
  messages.map((m) => `${m.role}: ${toText(m.content)}`).join('\n\n');
const long = (n) => Array.from({ length: n }, (_, i) => ({
  role: i % 2 ? 'assistant' : 'user',
  content: `message ${i} ` + 'words '.repeat(400),
}));

test('long chats are compacted into a summary plus recent messages', async () => {
  let calls = 0;
  const messages = [...long(20), { role: 'user', content: 'final question' }];
  const result = await compactConversation({
    messages,
    chatKey: 'chat-a',
    settings: { compactThreshold: 10_000, compactKeep: 4 },
    buildPrompt,
    toText,
    summarize: async () => { calls += 1; return '- the summary'; },
  });
  assert.ok(result);
  assert.ok(result.prompt.length < buildPrompt(messages).length / 3);
  assert.match(result.prompt, /Summary of the earlier conversation/);
  assert.match(result.prompt, /final question/);
  assert.ok(calls >= 1);

  // Same chat again: the cached summary is reused, no new summary call.
  const before = calls;
  const again = await compactConversation({
    messages, chatKey: 'chat-a', settings: { compactThreshold: 10_000, compactKeep: 4 }, buildPrompt, toText,
    summarize: async () => { calls += 1; return '- new'; },
  });
  assert.equal(calls, before);
  assert.equal(again.cached, true);
});

test('short chats and disabled compaction are left alone', async () => {
  const short = [{ role: 'user', content: 'hi' }];
  const args = { chatKey: 'chat-b', buildPrompt, toText, summarize: async () => 'x' };
  assert.equal(await compactConversation({ ...args, messages: short, settings: {} }), null);
  assert.equal(await compactConversation({ ...args, messages: long(30), settings: { compactChats: false } }), null);
});

test('a failed summary falls back to an extract instead of blocking the reply', async () => {
  const result = await compactConversation({
    messages: [...long(20), { role: 'user', content: 'go' }],
    chatKey: 'chat-c',
    settings: { compactThreshold: 10_000 },
    buildPrompt,
    toText,
    summarize: async () => { throw new Error('quota'); },
  });
  assert.ok(result?.fallback);
  assert.match(result.prompt, /First request/);
});

test('DeepSeek daily limit messages are recognised', () => {
  assert.equal(isDailyLimitMessage('Due to server overload, the use limit has been reached.'), true);
  assert.equal(isDailyLimitMessage('Server busy, please try again later'), false);
  const minutes = minutesUntilDeepSeekReset(Date.UTC(2026, 11, 10, 9, 0)); // 17:00 in China
  assert.ok(minutes > 6 * 60 && minutes < 8 * 60);
});
