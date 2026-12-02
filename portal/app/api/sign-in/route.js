import { authProvider } from '../../../lib/auth-provider.js';
import { TOKEN_TTL_S, issueToken } from '../../../lib/dev-idp.js';
import { htmlHeaders, portalPage } from '../../../lib/forward.js';
import { crossSite, isHttps, safeNext, sessionCookie } from '../../../lib/session.js';

export const dynamic = 'force-dynamic';

const html = (status, title, text) =>
  new Response(portalPage(title, title, text), { status, headers: htmlHeaders() });

// POST /api/sign-in (form fields: user, next). Development stand-in: signs a
// token for the chosen demo user, sets the session cookie and goes to `next`.
// Refused unless AUTH_PROVIDER=dev, before anything else is read.
export async function POST(request) {
  if (authProvider() !== 'dev') return html(403, 'Sign-in refused', 'Sign-in is not set up on this portal yet.');
  if (crossSite(request)) return html(403, 'Sign-in refused', 'Sign in from the portal sign-in page.');
  let form;
  try {
    form = await request.formData();
  } catch {
    return html(400, 'Sign-in failed', 'The sign-in form was not sent correctly.');
  }
  const result = issueToken(form.get('user'));
  if (result.error) return html(result.status, 'Sign-in failed', result.error);
  return new Response(null, {
    status: 303,
    headers: {
      location: safeNext(form.get('next')),
      'set-cookie': sessionCookie(result.token, { secure: isHttps(request), maxAge: TOKEN_TTL_S }),
      'cache-control': 'no-store',
    },
  });
}
