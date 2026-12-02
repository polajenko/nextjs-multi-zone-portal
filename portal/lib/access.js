import { allowedApps } from '../access/policy.js';
import { getDb } from './db.js';

// Runs the access hook (access/policy.js) safely and remembers each answer
// briefly, so one page view (a page, its scripts, its API calls) checks once.
//
// Fails closed: if the hook throws, returns something that is not a list, the
// database is down, or no answer comes within TIME_LIMIT_MS, the answer is
// { ok: false } and the caller refuses with "try again". A failure is never
// cached, so the next request retries.
export const CACHE_TTL_MS = 60_000;
export const CACHE_MAX = 1000;
export const TIME_LIMIT_MS = 3000;

const cache = new Map(); // key -> { expires, promise }

export function resetAccessForTests() {
  cache.clear();
}

// The same user (id, name and roles) and the same registry get the same answer.
function cacheKey(user, apps) {
  return JSON.stringify([user.sub, user.name, user.roles, apps.map((a) => [a.id, a.roles ?? null])]);
}

async function check(user, apps, { policy, db, log }) {
  try {
    const result = await policy(user, apps, { db: await db() });
    if (!Array.isArray(result)) throw new Error('the access hook did not return a list of apps');
    const allowed = new Set(result.map((app) => app?.id));
    return { ok: true, apps: apps.filter((app) => allowed.has(app.id)) };
  } catch (err) {
    log('Access check failed, refusing access:', err?.message ?? err);
    return { ok: false };
  }
}

// Whichever comes first: the check's answer, or { ok: false } after `ms`. A
// check that never settles can't keep a request waiting past the limit.
function withTimeLimit(answer, ms, log) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => {
      log(`Access check took longer than ${ms} ms, refusing access.`);
      resolve({ ok: false });
    }, ms);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

// Returns { ok: true, apps } (the apps this user may open) or { ok: false }.
// Never throws, and answers within timeoutMs.
export function accessFor(
  user,
  apps,
  { policy = allowedApps, db = getDb, log = console.error, now = Date.now(), timeoutMs = TIME_LIMIT_MS } = {},
) {
  // No apps (the empty shell): nothing to decide, so no hook and no database.
  if (apps.length === 0) return Promise.resolve({ ok: true, apps: [] });
  const key = cacheKey(user, apps);
  const hit = cache.get(key);
  if (hit && hit.expires > now) return hit.promise;
  if (hit) cache.delete(key);

  const promise = withTimeLimit(check(user, apps, { policy, db, log }), timeoutMs, log).then((answer) => {
    if (!answer.ok && cache.get(key)?.promise === promise) cache.delete(key);
    return answer;
  });
  // The oldest entry goes first when the cache is full (a Map keeps insert order).
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { expires: now + CACHE_TTL_MS, promise });
  return promise;
}
