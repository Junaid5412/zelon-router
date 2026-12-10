import * as chatgpt from './chatgpt.js';
import * as qwen from './qwen.js';
import * as zai from './zai.js';

const providers = {
  zai,
  qwen,
  chatgpt,
};

export function getWebProvider(value) {
  return providers[value] || null;
}

export function webProviderIds() {
  return Object.keys(providers);
}
