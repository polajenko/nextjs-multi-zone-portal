import { NextResponse } from 'next/server';
import { authorize } from './access.js';
import { userFromRequest } from './lib/auth.js';

// Checks every request to this app (pages, API routes, the widget), also when
// the app is opened directly on its own port. Only the built static files
// (/_next/static) stay public.
//   no valid token     -> 401
//   access.js says no  -> 403 with its reason
//   access.js fails    -> 503, never let through
//
// Optional: an app without proxy.js and access.js still works behind the
// portal, which checks access itself. This adds a second, app-owned check.
export async function proxy(request) {
  if (request.nextUrl.pathname.startsWith('/_next/static/')) return NextResponse.next();
  // Next.js client-side navigation (an rsc header) asks for data, not a page.
  const page = request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html') && !request.headers.has('rsc');

  const user = userFromRequest(request);
  if (!user) return refuse(page, 401, 'Sign in through the portal to use this app.');
  let decision;
  try {
    decision = await authorize(user, request);
  } catch (err) {
    console.error('access check failed:', err);
    return refuse(page, 503, 'The access check is unavailable right now. Try again in a moment.');
  }
  if (decision?.allow !== true) {
    const reason = typeof decision?.reason === 'string' && decision.reason ? decision.reason : 'You do not have access to this.';
    return refuse(page, 403, reason);
  }
  return NextResponse.next();
}

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function refuse(page, status, message) {
  if (!page) return NextResponse.json({ error: message }, { status });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>No access</title></head>
<body><main style="font-family:system-ui;max-width:40rem;margin:2rem auto;padding:0 1rem">
<h1>${status === 401 ? 'Please sign in' : 'No access'}</h1><p>${escapeHtml(message)}</p></main></body></html>`;
  return new NextResponse(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
