import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectAttachmentRefs,
  resolveAttachments,
} from '../lib/attachments.js';
import { buildPrompt } from '../lib/chat.js';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';

test('collects OpenAI image, Anthropic image, and input_file attachments', async () => {
  const messages = [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Compare these.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_BASE64}` } },
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: PNG_BASE64 },
        },
        {
          type: 'input_file',
          filename: 'notes.txt',
          file_data: Buffer.from('hello file').toString('base64'),
        },
      ],
    },
  ];

  const refs = collectAttachmentRefs(messages);
  assert.equal(refs.length, 3);

  const attachments = await resolveAttachments(refs);
  assert.equal(attachments.length, 2);
  assert.equal(attachments[0].kind, 'image');
  assert.equal(attachments[0].mime, 'image/png');
  assert.equal(attachments[1].kind, 'file');
  assert.equal(attachments[1].mime, 'text/plain');
  assert.equal(attachments[1].bytes.toString(), 'hello file');
});

test('downloads remote attachments and deduplicates identical bytes', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(Buffer.from(PNG_BASE64, 'base64'), {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const attachments = await resolveAttachments([
    { url: 'https://example.com/a.png' },
    { url: 'https://example.com/b.png' },
  ]);

  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].name, 'a.png');
  assert.equal(attachments[0].mime, 'image/png');
});

test('buildPrompt marks attachments instead of dropping them', () => {
  const prompt = buildPrompt([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Read these.' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        { type: 'input_file', filename: 'notes.txt', file_data: 'aGVsbG8=' },
      ],
    },
  ]);

  assert.match(prompt, /Read these\./);
  assert.match(prompt, /\[image attached\]/);
  assert.match(prompt, /\[file: notes\.txt\]/);
});
