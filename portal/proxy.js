import { NextResponse } from 'next/server';
import { accessFor } from './lib/access.js';
import { forwardPage, htmlHeaders, portalPage, wantsFullPage } from './lib/forward.js';
import { loadApps, matchApp } from './lib/registry.js';
import { SESSION_COOKIE, appToken, headersForApp, readSession } from './lib/session.js';

// Multi-Zones, decided per request. The browser only talks to the portal; this
// sends each app's path to that app's container. Because it reads the registry
// at runtime, a new entry in config/apps.json is routed at once, with no rebuild.
//
// Every request under an app path is checked first:
//   not signed in        -> page loads go to /sign-in, anything else gets 401
//   access check failed  -> 503 "try again" (never let through)
//   app not allowed      -> 403
//   allowed              -> forwarded without the portal's session cookie, with a
//                           5-minute token for this app only as "Authorization: Bearer"
//
// Full page loads go through forwardPage, which adds the portal menu script.
// Everything else (API calls, JS files, client-side navigation) is a plain rewrite.
export async function proxy(request) {
  const { pathname, search } = request.nextUrl;
  const apps = loadApps();
  const app = matchApp(apps, pathname);
  if (!app) return NextResponse.next();
  const page = wantsFullPage(request.method, request.headers);

  const session = readSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    if (!page) return NextResponse.json({ error: 'Sign in to use this app.' }, { status: 401 });
    const signIn = new URL('/sign-in', request.url);
    signIn.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(signIn, 307);
  }

  const access = await accessFor(session.user, apps);
  if (!access.ok) {
    return refuse(page, 503, 'Access check unavailable', 'The access check is unavailable right now. Try again in a moment.', request.headers.get('cookie'));
  }
  if (!access.apps.some((allowed) => allowed.id === app.id)) {
    return refuse(page, 403, 'No access', `You don't have access to ${app.name}. Ask its team if you need it.`, request.headers.get('cookie'));
  }

  const target = new URL(`${pathname}${search}`, app.origin);
  const requestHeaders = headersForApp(request.headers, appToken(session.user, app.id));
  if (page) return forwardPage(request, target, { requestHeaders });
  const response = NextResponse.rewrite(target, { request: { headers: requestHeaders } });
  // Everything here was served after the access check, so no shared cache (a
  // CDN or company proxy) may keep it for other users.
  response.headers.set('cache-control', rewriteCacheControl(pathname));
  return response;
}

// Build files under /_next/static have content-hashed names, so the browser may
// keep them for a year, privately. Anything else (API answers, in-app
// navigation data) must be checked again each time.
export function rewriteCacheControl(pathname) {
  return /\/_next\/static\//.test(pathname) ? 'private, max-age=31536000, immutable' : 'private, no-cache';
}

function refuse(page, status, title, message, cookieHeader) {
  if (!page) return NextResponse.json({ error: message }, { status });
  return new NextResponse(portalPage(title, title, message, cookieHeader), { status, headers: htmlHeaders() });
}

export const config = {
  // The portal's own files, menu script and nav API never belong to a team app.
  matcher: ['/((?!_next/|api/nav$|portal-bar\\.js$|portal-theme\\.css$|favicon\\.ico$).+)'],
};
