// A small in-memory limit on sign-in attempts, per key (a username, or a
// client address). It lives in one portal process: with several portal pods,
// each counts on its own.
//
// Each attempt takes a slot before the password is checked, so many attempts
// sent at once can't slip past the limit. A successful sign-in gives the slot
// back (see `succeeded`), so only failures count.
export const WINDOW_MS = 15 * 60 * 1000;
export const MAX_KEYS = 100000; // keys are at most 128 characters, so a few MB at most

export function createLimiter({ max, windowMs = WINDOW_MS, maxKeys = MAX_KEYS }) {
  const hits = new Map(); // key -> { count, resetAt }
  return {
    // Takes a slot for `key`. False when the key has used up its attempts.
    take(key, now = Date.now()) {
      let entry = hits.get(key);
      if (entry && entry.resetAt <= now) {
        hits.delete(key);
        entry = undefined;
      }
      if (!entry) {
        // Full: drop the keys whose window has ended, then the oldest key
        // that is not locked, so memory stays bounded. A locked key is never
        // dropped (flooding new keys must not unlock it): when every key is
        // locked, a new key is refused.
        if (hits.size >= maxKeys) {
          for (const [k, e] of hits) if (e.resetAt <= now) hits.delete(k);
        }
        if (hits.size >= maxKeys) {
          let dropped = false;
          for (const [k, e] of hits) {
            if (e.count < max) {
              hits.delete(k);
              dropped = true;
              break;
            }
          }
          if (!dropped) return false;
        }
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(key, entry);
      }
      if (entry.count >= max) return false;
      entry.count += 1;
      return true;
    },
    // Gives back the slot of an attempt that succeeded.
    succeeded(key) {
      const entry = hits.get(key);
      if (entry) entry.count = Math.max(0, entry.count - 1);
    },
    size: () => hits.size,
  };
}

// The client address for the per-address limit: the last X-Forwarded-For
// entry. The proxy in front of the portal (an ingress) appends the address it
// saw there; with nothing in front, Next.js fills in the connection's address,
// but keeps a header the client sent itself. So the per-address limit only
// holds behind a proxy; the per-username limit holds either way. Null when
// there is no address, or when LDAP_ADDRESS_LIMIT=false turns the limit off
// (for setups where every user reaches the portal from one shared address,
// where one person's failures would lock everyone out).
export function clientAddress(request, env = process.env) {
  if ((env.LDAP_ADDRESS_LIMIT ?? '').trim().toLowerCase() === 'false') return null;
  const last = (request.headers.get('x-forwarded-for') ?? '').split(',').pop().trim();
  return last || null;
}

// The LDAP sign-in limits (app/api/sign-in/route.js), per username and per
// client address, for this process.
export const MAX_PER_USERNAME = 5;
export const MAX_PER_ADDRESS = 30;
export const TOO_MANY = 'Too many sign-in attempts. Try again in a few minutes.';
export const signInLimits = { username: createLimiter({ max: MAX_PER_USERNAME }), address: createLimiter({ max: MAX_PER_ADDRESS }) };
