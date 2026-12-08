import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadAttachments as uploadClaudeAttachments, streamCompletion as claudeStream } from '../lib/claude.js';
import {
  streamCompletion as deepSeekStream,
  uploadAttachments as uploadDeepSeekAttachments,
} from '../lib/deepseek.js';
import { hash23Hex } from '../lib/deepseek-pow.js';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
const ATTACHMENT = {
  kind: 'image',
  name: 'image.png',
  mime: 'image/png',
  bytes: Buffer.from(PNG_BASE64, 'base64'),
  sha: 'sha-image',
};

test('Claude uploads attachments and sends file UUIDs with completion', async (t) => {
  const originalFetch = globalThis.fetch;
  let uploaded = false;
  let completionBody = null;
  const sse = [
    'event: content_block_delta',
    `data: ${JSON.stringify({ type: 'content_block_delta', delta: { text: 'Hi' } })}`,
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
  ].join('\n');

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith('/api/org-1/upload')) {
      uploaded = true;
      assert.ok(options.body instanceof FormData);
      assert.equal(options.headers['content-type'], undefined);
      const file = options.body.get('file');
      assert.equal(file.name, 'image.png');
      return Response.json({ file_uuid: 'claude-file-1' });
    }
    if (target.endsWith('/api/organizations/org-1/chat_conversations')) {
      return new Response('{}', { status: 201 });
    }
    if (target.endsWith('/completion')) {
      completionBody = JSON.parse(options.body);
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (target.includes('/chat_conversations/') && options.method === 'DELETE') {
      return new Response('{}', { status: 200 });
    }
    throw new Error(`Unexpected fetch ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const account = {
    id: 'claude-1',
    sessionKey: 'sk-ant-test',
    orgId: 'org-1',
    deviceId: 'device-1',
    userAgent: 'Mozilla/5.0 Chrome/136.0.0.0',
    cookies: {},
  };
  const ids = await uploadClaudeAttachments(account, 'org-1', [ATTACHMENT], undefined);
  assert.deepEqual(ids, ['claude-file-1']);
  assert.equal(uploaded, true);

  const chunks = [];
  for await (const chunk of claudeStream(account, {
    prompt: 'read this [image attached]',
    model: 'claude-sonnet-5-5',
    createConversation: true,
    attachments: [ATTACHMENT],
    signal: AbortSignal.timeout(5000),
  })) {
    chunks.push(chunk);
  }

  assert.equal(chunks.join(''), 'Hi');
  assert.deepEqual(completionBody.files, ['claude-file-1']);
  assert.deepEqual(completionBody.attachments, []);
});

test('DeepSeek uploads attachments with PoW and sends ref_file_ids', async (t) => {
  const originalFetch = globalThis.fetch;
  const salt = 'upload-salt';
  const expireAt = 1_800_000_000;
  const nonce = 2;
  const challenge = hash23Hex(`${salt}_${expireAt}_${nonce}`);
  let uploadCount = 0;
  let completionBody = null;

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('hif-leim') || target.includes('hif-dliq')) {
      return Response.json({ data: { biz_data: { value: 'hif' } } });
    }
    if (target.endsWith('/api/v0/chat/create_pow_challenge')) {
      const body = JSON.parse(options.body);
      assert.ok(
        ['/api/v0/file/upload_file', '/api/v0/chat/completion'].includes(body.target_path),
      );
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
              target_path: body.target_path,
            },
          },
        },
      });
    }
    if (target.endsWith('/api/v0/file/upload_file')) {
      uploadCount += 1;
      assert.ok(options.body instanceof FormData);
      assert.equal(options.headers['x-file-size'], String(ATTACHMENT.bytes.length));
      assert.equal(options.headers['x-model-type'], 'vision');
      assert.ok(options.headers['x-ds-pow-response']);
      assert.equal(options.body.get('file').name, 'image.png');
      return Response.json({ code: 0, data: { biz_data: { id: 'ds-file-1' } } });
    }
    if (target.includes('/api/v0/file/fetch_files?file_ids=ds-file-1')) {
      return Response.json({
        code: 0,
        data: { biz_data: { files: [{ id: 'ds-file-1', status: 'SUCCESS' }] } },
      });
    }
    if (target.endsWith('/api/v0/chat_session/create')) {
      return Response.json({ code: 0, data: { biz_data: { chat_session: { id: 'session-1' } } } });
    }
    if (target.endsWith('/api/v0/chat/completion')) {
      completionBody = JSON.parse(options.body);
      return new Response(
        `data: ${JSON.stringify({ p: 'response/fragments/1/content', o: 'APPEND', v: 'ok' })}\n\ndata: ${JSON.stringify({ p: 'response/status', o: 'SET', v: 'FINISHED' })}\n\nevent: close\ndata: {}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }
    if (target.endsWith('/api/v0/chat_session/delete')) {
      return Response.json({ code: 0 });
    }
    throw new Error(`Unexpected fetch ${target}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const account = {
    id: 'deepseek-1',
    provider: 'deepseek',
    sessionKey: 'token-1234567890',
    deviceId: 'device-1',
  };
  const ids = await uploadDeepSeekAttachments(account, [ATTACHMENT], {
    modelType: 'vision',
    signal: AbortSignal.timeout(5000),
  });
  assert.deepEqual(ids, ['ds-file-1']);
  await uploadDeepSeekAttachments(account, [ATTACHMENT], {
    modelType: 'vision',
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(uploadCount, 1, 'second upload should hit the file cache');

  const chunks = [];
  for await (const chunk of deepSeekStream(account, {
    prompt: 'read this [image attached]',
    attachments: [ATTACHMENT],
    signal: AbortSignal.timeout(5000),
  })) {
    chunks.push(chunk);
  }

  assert.equal(chunks.join(''), 'ok');
  assert.equal(completionBody.model_type, 'vision');
  assert.deepEqual(completionBody.ref_file_ids, ['ds-file-1']);
});
