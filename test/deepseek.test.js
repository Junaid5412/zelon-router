import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEEPSEEK_MODEL_IDS,
  deepSeekModelConfig,
  normalizeDeepSeekToken,
  resolveDeepSeekRequest,
  solvePow,
  solvePowSync,
} from '../lib/deepseek.js';
import { hash23Hex } from '../lib/deepseek-pow.js';

test('normalizeDeepSeekToken accepts raw, Bearer, and localStorage JSON forms', () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.test.signature';
  assert.equal(normalizeDeepSeekToken(token), token);
  assert.equal(normalizeDeepSeekToken(`Bearer ${token}`), token);
  assert.equal(normalizeDeepSeekToken(JSON.stringify({ value: token, __version: '0' })), token);
  assert.equal(normalizeDeepSeekToken(`"${token}"`), token);
});

test('solvePow finds the nonce for a DeepSeekHashV1 challenge', async () => {
  const salt = 'test-salt';
  const expireAt = 1_800_000_000;
  const nonce = 12_345;
  const challenge = `DeepSeekHashV1-${Math.random().toString(36).slice(2)}`;
  const answer = hash23Hex(`${salt}_${expireAt}_${nonce}`);

  const config = {
    algorithm: 'DeepSeekHashV1',
    challenge: answer,
    salt,
    expire_at: expireAt,
    difficulty: 20_000,
    signature: 'signature',
    target_path: '/api/v0/chat/completion',
  };

  assert.equal(solvePowSync(config), nonce);
  assert.equal(await solvePow(config), nonce);
  assert.equal(solvePowSync({ ...config, challenge: challenge.toLowerCase() }), -1);
});

test('resolveDeepSeekRequest maps public models and thinking effort', () => {
  assert.equal(resolveDeepSeekRequest('auto', 'low', {}).id, 'deepseek-chat');
  assert.equal(resolveDeepSeekRequest('auto', 'high', {}).id, 'deepseek-reasoner');
  assert.equal(resolveDeepSeekRequest('deepseek-chat', 'high', {}).thinkingEnabled, false);
  assert.equal(resolveDeepSeekRequest('deepseek-reasoner', 'low', {}).thinkingEnabled, true);
  assert.equal(resolveDeepSeekRequest('deepseek-expert', 'low', {}).modelType, 'expert');
  assert.equal(resolveDeepSeekRequest('deepseek-vl', 'low', {}).modelType, 'vision');
  assert.equal(resolveDeepSeekRequest('auto', 'low', {}, { hasImage: true }).id, 'deepseek-vision');
  assert.equal(resolveDeepSeekRequest('claude-sonnet-5-5', 'auto', {}), null);
});

test('deepSeekModelConfig exposes chat, reasoner, expert, and vision models', () => {
  const config = deepSeekModelConfig();
  const ids = config.models.map((model) => model.id);
  assert.deepEqual(ids, DEEPSEEK_MODEL_IDS);
  assert.ok(ids.includes('deepseek-vision'));
  assert.ok(config.models.every((model) => model.disabled_reason === null));
  assert.ok(config.models.some((model) => Array.isArray(model.thinking?.effort_options)));
});
