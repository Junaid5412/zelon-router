// Password confirmation for destructive dashboard actions.
//
// Deleting or clearing anything from the dashboard needs the admin password
// again (header X-Confirm-Password), checked on the server so a stolen session
// cookie alone cannot wipe accounts, keys, combos, memory, history or logs.
// Wrong passwords are slowed down and locked out after repeated failures, and
// every attempt is written to the security audit log.
import { safeEqual } from './auth.js';
import { recordSecurityEvent } from './security.js';
import { RouterError } from './util.js';

const MAX_FAILS = 5;
const WINDOW_MS = 10 * 60_000;
const LOCK_MS = 10 * 60_000;
const failures = new Map(); // ip -> { count, first, lockedUntil }

function ipOf(req) {
  return String(req.zelonIp || req.socket?.remoteAddress || 'unknown');
}

export async function requireDangerConfirm(req, action) {
  const ip = ipOf(req);
  const now = Date.now();
  const record = failures.get(ip);
  if (record?.lockedUntil && record.lockedUntil > now) {
    const minutes = Math.ceil((record.lockedUntil - now) / 60_000);
    throw new RouterError(`Too many wrong passwords. Try again in ${minutes} min.`, { status: 429, code: 'confirm_locked' });
  }

  const adminToken = String(process.env.ADMIN_TOKEN || '').trim();
  const given = String(req.headers['x-confirm-password'] || '');

  // Without an admin password (local only) an explicit confirmation is still required.
  const ok = adminToken ? safeEqual(given, adminToken) : given.length > 0;
  if (ok) {
    failures.delete(ip);
    recordSecurityEvent({ type: 'danger_confirmed', action, ip });
    return;
  }

  const fresh = !record || now - record.first > WINDOW_MS;
  const next = fresh ? { count: 1, first: now, lockedUntil: 0 } : { ...record, count: record.count + 1 };
  if (next.count >= MAX_FAILS) next.lockedUntil = now + LOCK_MS;
  failures.set(ip, next);
  recordSecurityEvent({ type: 'danger_confirm_failed', action, ip, attempts: next.count });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  throw new RouterError(
    given ? 'Wrong password. Nothing was deleted.' : 'Enter your admin password to confirm.',
    { status: 403, code: 'confirm_failed' },
  );
}
