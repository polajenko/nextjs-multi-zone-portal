import { NextResponse } from 'next/server';
import { forwardPage, wantsFullPage } from './lib/forward.js';
import { loadApps, matchApp } from './lib/registry.js';

// Multi-Zones, decided per request. The browser only talks to the portal; this
// sends each app's path to that app's container. Because it reads the registry
// at runtime, a new entry in config/apps.json is routed at once, with no rebuild.
//
// Full page loads go through forwardPage, which adds the portal menu script.
// Everything else (API calls, JS files, client-side navigation) is a plain rewrite.
export function proxy(request) {
  const { pathname, search } = request.nextUrl;
  const app = matchApp(loadApps(), pathname);
  if (!app) return NextResponse.next();
  const target = new URL(`${pathname}${search}`, app.origin);
  if (wantsFullPage(request.method, request.headers)) return forwardPage(request, target);
  return NextResponse.rewrite(target);
}

export const config = {
  // The portal's own files, menu script and nav API never belong to a team app.
  matcher: ['/((?!_next/|api/nav$|portal-bar\\.js$|favicon\\.ico$).+)'],
};
