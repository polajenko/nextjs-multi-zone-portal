import { createHmac, timingSafeEqual } from 'node:crypto';

// Signed user tokens in JWT format (HS256). The portal signs them; team apps
// that check tokens have their own copy of the checking code.
//
// Only the portal holds the master secret (AUTH_TOKEN_SECRET). It never signs
// with it directly: session tokens use a key derived for sessions, and each
// app's tokens use a key derived for that app (see appKey). An app is given
// only its own key, so it can check its own tokens but can't sign a session
// or a token for another app.
//
// Two kinds, told apart by the audience (`aud`):
//   - the session token in the portal's cookie: aud "portal-session", 1 hour.
//     Only the portal accepts it.
//   - a token for one app: aud is that app's id (e.g. "billing"), 5 minutes.
//     The portal makes one for each request it forwards, so an app never
//     holds a token that works as the session or for another app.
export const ISSUER = 'portal-dev-idp';
export const SESSION_AUDIENCE = 'portal-session';
export const MIN_SECRET_LENGTH = 32;
const CLOCK_SKEW_S = 60; // how far clocks may disagree between containers
const MAX_TOKEN_LENGTH = 8192;
const PART = /^[A-Za-z0-9_-]+$/;

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const hmac = (data, secret) => createHmac('sha256', secret).update(data).digest();

// A plain-words problem with the secret, or null when it is usable.
export function secretProblem(secret) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    return `AUTH_TOKEN_SECRET is missing or shorter than ${MIN_SECRET_LENGTH} characters.`;
  }
  return null;
}

// A key derived from the master secret for one purpose, as 64 hex characters.
// Returns null when the master secret is unusable, so nothing can be signed or
// checked with it (signToken throws, verifyToken refuses).
export function deriveKey(master, label) {
  return secretProblem(master) ? null : createHmac('sha256', master).update(label).digest('hex');
}
export const sessionKey = (master) => deriveKey(master, 'session');
// Only for a registry-style id, so a missing id can never get a key of its own.
export const appKey = (master, appId) =>
  typeof appId === 'string' && /^[a-z0-9-]+$/.test(appId) ? deriveKey(master, `app-token:${appId}`) : null;

// Signs claims as an HS256 JWT. Throws when the secret is unusable, so a
// token is never signed with a weak or empty key.
export function signToken(claims, secret) {
  const problem = secretProblem(secret);
  if (problem) throw new Error(problem);
  const data = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${data}.${hmac(data, secret).toString('base64url')}`;
}

function decodeJson(part) {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const audienceOk = (aud, audience) => typeof audience === 'string' && audience !== '' && (aud === audience || (Array.isArray(aud) && aud.includes(audience)));

// Returns { sub, name, roles } for a valid token meant for `audience`, or null
// for anything else: a bad signature, another algorithm (including "none"), a
// missing or past expiry, the wrong issuer or audience, or malformed input.
// Never throws.
export function verifyToken(token, secret, { audience, now = Date.now() } = {}) {
  if (secretProblem(secret) || typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((p) => PART.test(p))) return null;
  const [head, body, sig] = parts;

  const header = decodeJson(head);
  if (header?.alg !== 'HS256') return null;
  const given = Buffer.from(sig, 'base64url');
  const expected = hmac(`${head}.${body}`, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  const claims = decodeJson(body);
  if (!claims) return null;
  const nowS = Math.floor(now / 1000);
  if (!Number.isFinite(claims.exp) || nowS > claims.exp + CLOCK_SKEW_S) return null;
  if (claims.nbf !== undefined && !(Number.isFinite(claims.nbf) && nowS + CLOCK_SKEW_S >= claims.nbf)) return null;
  if (claims.iat !== undefined && !(Number.isFinite(claims.iat) && claims.iat <= nowS + CLOCK_SKEW_S)) return null;
  if (claims.iss !== ISSUER || !audienceOk(claims.aud, audience)) return null;
  if (typeof claims.sub !== 'string' || claims.sub === '') return null;
  const roles = claims.roles ?? [];
  if (!Array.isArray(roles) || !roles.every((r) => typeof r === 'string')) return null;
  return { sub: claims.sub, name: typeof claims.name === 'string' ? claims.name : claims.sub, roles };
}
