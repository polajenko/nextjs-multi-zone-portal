import { authProvider, guestUser } from './auth-provider.js';
import { ISSUER, SESSION_AUDIENCE, appKey, secretProblem, sessionKey, signToken, verifyToken } from './jwt.js';
import { isPortalPath } from './widgets.js';

// The signed-in user's token lives in this cookie. Team apps never see it:
// the portal removes it and sends the token as "Authorization: Bearer" instead.
export const SESSION_COOKIE = 'portal_session';

// The user for a cookie value, as { user, token }, or null when there is no
// valid session token. Never throws. With no sign-in provider (the shell),
// nobody is signed in: a cookie left from the demo, signed with the same
// secret, counts for nothing. In open mode (demo, no sign-in) everyone is the
// guest user and any cookie is ignored; token is null. Open mode still needs
// a usable secret, to sign each app's token, so without one nobody gets in.
export function readSession(token, { env = process.env, now = Date.now() } = {}) {
  const provider = authProvider(env, () => {});
  if (provider === 'none') return null;
  if (provider === 'open') return secretProblem(env.AUTH_TOKEN_SECRET) ? null : { user: guestUser(env), token: null };
  const user = verifyToken(token, sessionKey(env.AUTH_TOKEN_SECRET), { audience: SESSION_AUDIENCE, now });
  return user ? { user, token } : null;
}

export const SESSION_TTL_S = 60 * 60;

// Signs a one-hour session token for { sub, name, roles }, whichever sign-in
// found the user. Returns { token } or { status, error }. Refuses (fails
// closed) when the secret is missing or too short.
export function signSession(user, { env = process.env, now = Date.now() } = {}) {
  const problem = secretProblem(env.AUTH_TOKEN_SECRET);
  if (problem) return { status: 503, error: `Sign-in is turned off: ${problem}` };
  const iat = Math.floor(now / 1000);
  const claims = { sub: user.sub, name: user.name, roles: user.roles, iss: ISSUER, aud: SESSION_AUDIENCE, iat, exp: iat + SESSION_TTL_S };
  return { token: signToken(claims, sessionKey(env.AUTH_TOKEN_SECRET)) };
}

export const APP_TOKEN_TTL_S = 5 * 60;

// A short-lived token for one app (aud = the app's id), signed with that app's
// own key and sent instead of the session token. Call only after readSession
// succeeded, so the secret is usable.
export function appToken(user, appId, { env = process.env, now = Date.now() } = {}) {
  const iat = Math.floor(now / 1000);
  const claims = { sub: user.sub, name: user.name, roles: user.roles, iss: ISSUER, aud: appId, iat, exp: iat + APP_TOKEN_TTL_S };
  return signToken(claims, appKey(env.AUTH_TOKEN_SECRET, appId));
}

// True when the browser reached the portal over https (directly or behind a proxy).
export function isHttps(request) {
  return new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
}

// A form post must come from the portal's own pages, so a page elsewhere
// (even a sister subdomain) can't sign a visitor in as someone else, or out.
// Newer browsers say where a request came from in Sec-Fetch-Site; without it,
// the Origin must name the portal's host. Anything else is refused.
export function crossSite(request) {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null) return site !== 'same-origin' && site !== 'none';
  try {
    return new URL(request.headers.get('origin')).host !== request.headers.get('host');
  } catch {
    return true; // no Origin, or "null"
  }
}

export function sessionCookie(token, { secure, maxAge }) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

// Where to send the user after signing in: a path on the portal (query and
// #fragment kept), or "/" for anything that could lead to another site.
export function safeNext(value) {
  return isPortalPath(value) ? value : '/';
}

// Cookie header text without the portal's session cookie (every copy of it).
export function withoutSessionCookie(cookieHeader) {
  return (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && part.split('=')[0].trim() !== SESSION_COOKIE)
    .join('; ');
}

// The request headers a team app receives: the session cookie removed and the
// app's own token (see appToken) sent as a Bearer header, replacing any
// Authorization the browser sent.
export function headersForApp(source, token) {
  const headers = new Headers(source);
  const cookie = withoutSessionCookie(headers.get('cookie'));
  if (cookie) headers.set('cookie', cookie);
  else headers.delete('cookie');
  headers.set('authorization', `Bearer ${token}`);
  return headers;
}
