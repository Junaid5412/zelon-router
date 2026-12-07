import assert from 'node:assert/strict';
import test from 'node:test';
import { listOrganizations } from '../lib/claude.js';
import { accountStatus } from '../lib/router.js';

const account = { enabled: true, deviceId: 'test-device', cooldownUntil: Date.now() + 3600000 };

for (const [status, message, expectedCode, expectedBadge] of [
  [401, 'Unauthorized', 'auth', 'reauth'],
  [403, 'Invalid sessionKey', 'auth', 'reauth'],
  [403, 'Session has expired', 'auth', 'reauth'],
  [403, 'Permission denied for this organization', 'access_denied', 'access_denied'],
  [403, 'Invalid model', 'access_denied', 'access_denied'],
  [403, '', 'access_denied', 'access_denied'],
  [403, 'Cloudflare challenge', 'cloudflare', 'cooldown'],
]) {
  test(`HTTP ${status} ${message || '(empty)'} shows ${expectedBadge}`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message } }, { status }));
    await assert.rejects(listOrganizations(account), (err) => {
      assert.equal(err.code, expectedCode);
      assert.equal(accountStatus({ ...account, lastErrorCode: err.code, lastError: err.message }).state, expectedBadge);
      return true;
    });
  });
}

test('existing 403 records distinguish revoked sessions from unspecified denials', () => {
  const stored = { ...account, lastErrorCode: 'auth' };
  const prefix = 'Could not open a conversation: Claude returned HTTP 403 — ';
  assert.equal(accountStatus({ ...stored, lastError: prefix + 'Forbidden' }).state, 'access_denied');
  assert.equal(accountStatus({ ...stored, lastError: prefix + 'Session has been revoked' }).state, 'reauth');
});
