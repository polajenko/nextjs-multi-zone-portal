import { verifyToken } from './jwt.js';
import { isPortalPath } from './widgets.js';

// The signed-in user's token lives in this cookie. Team apps never see it:
// the portal removes it and sends the token as "Authorization: Bearer" instead.
export const SESSION_COOKIE = 'portal_session';

// The user for a cookie value, as { user, token }, or null when there is no
// valid token. Never throws.
export function readSession(token, { env = process.env, now = Date.now() } = {}) {
  const user = verifyToken(token, env.AUTH_TOKEN_SECRET, { now });
  return user ? { user, token } : null;
}

// True when the browser reached the portal over https (directly or behind a proxy).
export function isHttps(request) {
  return new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
}

// A form post from another site is refused, so a page elsewhere can't sign a
// visitor in as someone else, or out.
export function crossSite(request) {
  return request.headers.get('sec-fetch-site') === 'cross-site';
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
// token sent as a Bearer header, replacing any Authorization the browser sent.
export function headersForApp(source, token) {
  const headers = new Headers(source);
  const cookie = withoutSessionCookie(headers.get('cookie'));
  if (cookie) headers.set('cookie', cookie);
  else headers.delete('cookie');
  headers.set('authorization', `Bearer ${token}`);
  return headers;
}
