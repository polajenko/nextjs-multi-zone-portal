import { createHmac, timingSafeEqual } from 'node:crypto';

// Checks the user token sent as "Authorization: Bearer <token>" (JWT, HS256).
// This app trusts the token issuer and its own key (APP_TOKEN_KEY), not
// whoever forwarded the request. The key is made for this app alone: it checks
// tokens for this app and can't sign anything another app or the issuer would
// accept. Copied into each app that checks tokens, on purpose, like lib/db.js
// and lib/http.js.
export const ISSUER = 'portal-dev-idp';
// Only tokens issued for this app are accepted (with Entra ID: the app's own
// client ID), so a token meant for another app is refused here.
export const AUDIENCE = 'billing';
export const MIN_SECRET_LENGTH = 32;
const CLOCK_SKEW_S = 60; // how far clocks may disagree between containers
const MAX_TOKEN_LENGTH = 8192;
const PART = /^[A-Za-z0-9_-]+$/;

const hmac = (data, secret) => createHmac('sha256', secret).update(data).digest();

export function secretProblem(secret) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    return `APP_TOKEN_KEY is missing or shorter than ${MIN_SECRET_LENGTH} characters.`;
  }
  return null;
}

function decodeJson(part) {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const audienceOk = (aud) => aud === AUDIENCE || (Array.isArray(aud) && aud.includes(AUDIENCE));

// Returns { sub, name, roles } for a valid token, or null for anything else:
// a bad signature, another algorithm (including "none"), a missing or past
// expiry, the wrong issuer or audience, a weak secret, or malformed input.
// Never throws.
export function verifyToken(token, secret, { now = Date.now() } = {}) {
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
  if (claims.iss !== ISSUER || !audienceOk(claims.aud)) return null;
  if (typeof claims.sub !== 'string' || claims.sub === '') return null;
  const roles = claims.roles ?? [];
  if (!Array.isArray(roles) || !roles.every((r) => typeof r === 'string')) return null;
  return { sub: claims.sub, name: typeof claims.name === 'string' ? claims.name : claims.sub, roles };
}

// The token from an "Authorization: Bearer <token>" header, or null.
export function bearerToken(headers) {
  const match = /^Bearer (\S+)$/i.exec(headers.get('authorization') ?? '');
  return match ? match[1] : null;
}

// The signed-in user for a request, or null.
export function userFromRequest(request, { env = process.env, now = Date.now() } = {}) {
  return verifyToken(bearerToken(request.headers), env.APP_TOKEN_KEY, { now });
}
