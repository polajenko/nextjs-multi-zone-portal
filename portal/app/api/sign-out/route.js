import { crossSite, isHttps, sessionCookie } from '../../../lib/session.js';

export const dynamic = 'force-dynamic';

// POST /api/sign-out: clears the session cookie and goes to the home page.
export function POST(request) {
  if (crossSite(request)) return new Response('Sign out from the portal.', { status: 403 });
  return new Response(null, {
    status: 303,
    headers: {
      location: '/',
      'set-cookie': sessionCookie('', { secure: isHttps(request), maxAge: 0 }),
      'cache-control': 'no-store',
    },
  });
}
