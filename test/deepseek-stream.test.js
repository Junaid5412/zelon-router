import assert from 'node:assert/strict';
import test from 'node:test';
import { streamCompletion } from '../lib/deepseek.js';
import { hash23Hex } from '../lib/deepseek-pow.js';

test('DeepSeek completion stream is parsed into answer text only', async (t) => {
  const originalFetch = globalThis.fetch;
  const salt = 'stream-salt';
  const expireAt = 1_800_000_000;
  const nonce = 3;
  const challenge = hash23Hex(`${salt}_${expireAt}_${nonce}`);

  const sse = [
    'event: ready',
    `data: ${JSON.stringify({ response_message_id: 'm1' })}`,
    '',
    `data: ${JSON.stringify({ p: 'response/fragments/0/content', o: 'APPEND', v: 'hidden thinking' })}`,
    '',
    `data: ${JSON.stringify({ p: 'response/fragments/1/content', o: 'APPEND', v: 'Hello ' })}`,
    '',
    `data: ${JSON.stringify({ p: 'response/fragments/1/content', o: 'APPEND', v: 'world' })}`,
    '',
    `data: ${JSON.stringify({ p: 'response/status', o: 'SET', v: 'FINISHED' })}`,
    '',
    'event: close',
    'data: {}',
    '',
  ].join('\n');

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('hif-leim') || target.includes('hif-dliq')) {
      return Response.json({ data: { biz_data: { value: 'token' } } });
    }
    if (target.endsWith('/api/v0/chat_session/create')) {
      return Response.json({ code: 0, data: { biz_data: { chat_session: { id: 'session-1' } } } });
    }
    if (target.endsWith('/api/v0/chat/create_pow_challenge')) {
      return Response.json({
        code: 0,
        data: {
          biz_data: {
            challenge: {
              algorithm: 'DeepSeekHashV1',
              challenge,
              salt,
              expire_at: expireAt,
              difficulty: 10,
              signature: 'sig',
              target_path: '/api/v0/chat/completion',
            },
          },
        },
      });
    }
    if (target.endsWith('/api/v0/chat/completion')) {
      assert.equal(options.headers['x-ds-pow-response']?.length > 20, true);
      const payload = JSON.parse(options.body);
      assert.equal(payload.chat_session_id, 'session-1');
      assert.equal(payload.thinking_enabled, true);
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (target.endsWith('/api/v0/chat_session/delete')) {
      return Response.json({ code: 0 });
    }
    throw new Error(`Unexpected fetch ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const chunks = [];
  for await (const chunk of streamCompletion(
    { sessionKey: 'token-1234567890', provider: 'deepseek', deviceId: 'device' },
    { prompt: 'hi', thinkingEnabled: true, signal: AbortSignal.timeout(5000) },
  )) {
    chunks.push(chunk);
  }

  assert.equal(chunks.join(''), 'Hello world');
});
