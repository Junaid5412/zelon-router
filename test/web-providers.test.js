import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateModels } from '../lib/models.js';
import * as chatgpt from '../lib/web-providers/chatgpt.js';
import * as qwen from '../lib/web-providers/qwen.js';
import * as zai from '../lib/web-providers/zai.js';

process.env.ZAI_CAPTCHA = '0';

test('duplicate display names get their model id appended', () => {
  const models = aggregateModels([
    {
      modelConfig: {
        models: [
          { id: 'gpt-5-6-mini', name: 'GPT-5.6 Luna' },
          { id: 'gpt-5-6-t-mini', name: 'GPT-5.6 Luna' },
        ],
      },
    },
  ]);
  assert.deepEqual(
    models.map((model) => model.name).sort(),
    ['GPT-5.6 Luna (gpt-5-6-mini)', 'GPT-5.6 Luna (gpt-5-6-t-mini)'],
  );
});

function sse(blocks) {
  return new Response(blocks.map((block) => `data: ${JSON.stringify(block)}\n\n`).join('') + 'data: [DONE]\n\n', {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

test('Z.ai verifies a signed-in token and streams answer text', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/api/v1/auths/')) {
      return Response.json({
        id: 'zai-user',
        email: 'zai@example.com',
        name: 'Zai User',
        role: 'user',
        token: 'zai-token',
      });
    }
    if (target.endsWith('/api/models')) {
      return Response.json({ data: [{ id: 'glm-5.2', name: 'GLM 5.2' }] });
    }
    if (target.endsWith('/api/v1/chats/new')) {
      return Response.json({ id: 'zai-chat' });
    }
    if (target.includes('/api/v2/chat/completions')) {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'glm-5.2');
      return sse([
        { type: 'chat:completion', data: { phase: 'answer', delta_content: 'Hello' } },
        { type: 'chat:completion', data: { phase: 'done' } },
      ]);
    }
    if (target.includes('/api/v1/chats/') && options.method === 'DELETE') {
      return Response.json({ ok: true });
    }
    throw new Error(`Unexpected fetch ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const account = {
    id: 'zai-account',
    provider: 'zai',
    sessionKey: 'zai-token',
    deviceId: 'device',
    userAgent: 'Mozilla/5.0 Chrome/136',
  };
  const info = await zai.verify(account);
  assert.equal(info.email, 'zai@example.com');
  assert.equal(account.orgId, 'zai_zai-user');
  const config = await zai.modelConfig(account);
  account.modelConfig = config;
  assert.equal(config.models[0].id, 'glm-5.2');
  assert.equal(zai.resolveRequest('auto', 'low', account).id, 'glm-5.2');

  const chunks = [];
  for await (const chunk of zai.stream(account, {
    prompt: 'hi',
    model: 'glm-5.2',
    signal: AbortSignal.timeout(5000),
  })) {
    chunks.push(chunk);
  }
  assert.equal(chunks.join(''), 'Hello');
});

test('Qwen refreshes the session and parses completion chunks', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('sg-wum.alibaba.com')) {
      return new Response("umx.wu('mid-token')", { status: 200 });
    }
    if (target.includes('auth.qwen.ai/api/v2/auths/refresh')) {
      assert.match(options.headers.cookie, /refresh_token=qwen-refresh/);
      return Response.json({
        success: true,
        data: { access_token: 'qwen-access', expires_at: Math.floor(Date.now() / 1000) + 3600 },
      });
    }
    if (target.endsWith('/api/v1/auths/')) {
      return Response.json({ id: 'qwen-user', email: 'qwen@example.com', name: 'Qwen User' });
    }
    if (target.endsWith('/api/models')) {
      return Response.json({
        data: [{ id: 'qwen3.7-plus', name: 'Qwen3.7-Plus' }],
      });
    }
    if (target.endsWith('/api/v2/chats/new')) {
      return Response.json({ data: { id: 'qwen-chat' } });
    }
    if (target.includes('/api/v2/chat/completions')) {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'qwen3.7-plus');
      return sse([
        { choices: [{ delta: { phase: 'think', content: 'hidden' } }] },
        { choices: [{ delta: { phase: 'answer', content: 'Hi ' } }] },
        { choices: [{ delta: { phase: 'answer', content: 'there' } }] },
        { choices: [{ finish_reason: 'stop', delta: {} }] },
      ]);
    }
    throw new Error(`Unexpected fetch ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const account = {
    id: 'qwen-account',
    provider: 'qwen',
    sessionKey: 'qwen-refresh',
    deviceId: 'device',
    userAgent: 'Mozilla/5.0 Chrome/136',
  };
  const info = await qwen.verify(account);
  assert.equal(info.email, 'qwen@example.com');
  assert.equal(account.orgId, 'qwen_qwen-user');
  const config = await qwen.modelConfig(account);
  account.modelConfig = config;
  assert.equal(config.models[0].id, 'qwen3.7-plus');

  const chunks = [];
  for await (const chunk of qwen.stream(account, {
    prompt: 'hi',
    model: 'qwen3.7-plus',
    signal: AbortSignal.timeout(5000),
  })) {
    chunks.push(chunk);
  }
  assert.equal(chunks.join(''), 'Hi there');
});

test('ChatGPT uses the session cookie, sentinel, and conversation stream', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/api/auth/session')) {
      assert.match(options.headers.cookie, /__Secure-next-auth\.session-token=session-token/);
      return Response.json({
        accessToken: 'chatgpt-access',
        user: { id: 'gpt-user', email: 'gpt@example.com', name: 'GPT User' },
        expires: new Date(Date.now() + 3600_000).toISOString(),
      });
    }
    if (target.endsWith('/backend-api/models')) {
      return Response.json({
        models: [
          { slug: 'gpt-5-2', title: 'GPT-5.2' },
          { slug: 'gpt-5.6-luna-wm', title: 'GPT-5.6 Work' },
          { slug: 'research', title: 'Deep Research' },
          { slug: 'chatgpt_alpha_model_external_access_reserved_gate_12', title: 'Internal' },
        ],
      });
    }
    if (target.endsWith('/backend-api/sentinel/chat-requirements')) {
      assert.equal(options.headers.authorization, 'Bearer chatgpt-access');
      return Response.json({ token: 'requirements-token', proofofwork: { required: false } });
    }
    if (target.endsWith('/backend-api/conversation')) {
      const body = JSON.parse(options.body);
      assert.equal(body.messages[0].content.parts[0], 'hi');
      assert.equal(options.headers['openai-sentinel-chat-requirements-token'], 'requirements-token');
      return sse([
        { v: { message: { author: { role: 'user' }, content: { parts: ['hi'] } } } },
        {
          v: {
            message: {
              author: { role: 'assistant' },
              content: { parts: ['Hi there'] },
            },
          },
        },
        { p: '/message/status', v: 'finished_successfully' },
      ]);
    }
    throw new Error(`Unexpected fetch ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const account = {
    id: 'gpt-account',
    provider: 'chatgpt',
    sessionKey: 'session-token',
    deviceId: 'device',
    userAgent: 'Mozilla/5.0 Chrome/136',
    cookies: {},
  };
  const info = await chatgpt.verify(account);
  assert.equal(info.email, 'gpt@example.com');
  assert.equal(account.orgId, 'chatgpt_gpt-user');
  const config = await chatgpt.modelConfig(account);
  account.modelConfig = config;
  assert.equal(config.models[0].id, 'gpt-5-2');
  assert.equal(config.models.find((model) => model.id === 'gpt-5.6-luna-wm')?.disabled_reason, 'Work subscription required');
  assert.equal(config.models.some((model) => model.id === 'research'), false);
  assert.equal(config.models.some((model) => model.id.startsWith('chatgpt_alpha_')), false);
  assert.equal(chatgpt.resolveRequest('claude-sonnet-5-5', 'auto', account), null);

  const chunks = [];
  for await (const chunk of chatgpt.stream(account, {
    prompt: 'hi',
    model: 'gpt-5-2',
    signal: AbortSignal.timeout(5000),
  })) {
    chunks.push(chunk);
  }
  assert.equal(chunks.join(''), 'Hi there');
});
