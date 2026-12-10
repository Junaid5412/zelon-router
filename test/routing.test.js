import assert from 'node:assert/strict';
import test from 'node:test';
import { accountServes, buildModelPlan, isModelSpecificError, sanitizeCombos } from '../lib/routing.js';

const claude = (id, models) => ({ id, enabled: true, provider: 'claude', modelConfig: { models: models.map((m) => (typeof m === 'string' ? { id: m } : m)) } });
const deepseek = (id) => ({
  id,
  enabled: true,
  provider: 'deepseek',
  modelConfig: { models: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }, { id: 'deepseek-expert' }, { id: 'deepseek-vision', vision: true }] },
});
const accounts = [
  claude('c1', ['claude-sonnet-5-5', 'claude-haiku-5-5', { id: 'claude-opus-5-5', disabled_reason: 'pro' }]),
  claude('c2', ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5']),
  deepseek('d1'),
];
const ids = (plan) => plan.targets.map((t) => t.model);

test('requested model first, then same AI, then other AIs', () => {
  const plan = ids(buildModelPlan({ requested: 'claude-opus-5-5', accounts }));
  assert.equal(plan[0], 'claude-opus-5-5');
  assert.ok(plan.indexOf('claude-sonnet-5-5') < plan.findIndex((id) => id.startsWith('deepseek')));
});

test('images switch to a vision model of the same AI', () => {
  const plan = buildModelPlan({ requested: 'deepseek-chat', hasImages: true, accounts });
  assert.equal(plan.targets[0].model, 'deepseek-vision');
  assert.equal(plan.targets[0].reason, 'vision');
  assert.ok(!ids(plan).includes('deepseek-chat'));
});

test('without images, vision-only models come last within an AI', () => {
  const plan = ids(buildModelPlan({ requested: 'deepseek-chat', accounts }));
  assert.ok(plan.indexOf('deepseek-reasoner') < plan.indexOf('deepseek-vision'));
});

test('smart fallback can be turned off', () => {
  assert.deepEqual(ids(buildModelPlan({ requested: 'claude-opus-5-5', accounts, settings: { smartFallback: false } })), ['claude-opus-5-5']);
});

test('combos run in order', () => {
  const settings = { combos: sanitizeCombos([{ name: 'Coding', models: ['deepseek-expert', 'claude-sonnet-5-5'], fallback: false }]) };
  assert.deepEqual(ids(buildModelPlan({ requested: 'combo/coding', accounts, settings })), ['deepseek-expert', 'claude-sonnet-5-5']);
});

test('accounts only serve models they have enabled', () => {
  assert.equal(accountServes(accounts[0], 'claude-opus-5-5'), false);
  assert.equal(accountServes(accounts[1], 'claude-opus-5-5'), true);
  assert.equal(accountServes(accounts[2], 'claude-sonnet-5-5'), false);
});

test('model refusals are told apart from account failures', () => {
  assert.equal(isModelSpecificError({ message: "Claude returned HTTP 403 — This model isn't available right now" }), true);
  assert.equal(isModelSpecificError({ message: 'Rate limited', code: 'rate_limit' }), false);
});
