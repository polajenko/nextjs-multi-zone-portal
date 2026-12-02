import { authProvider } from '../../../lib/auth-provider.js';
import { TOKEN_TTL_S, issueToken } from '../../../lib/dev-idp.js';
import { htmlHeaders, portalPage } from '../../../lib/forward.js';
import { ldapSignIn, usernameOk } from '../../../lib/ldap-idp.js';
import { TOO_MANY, clientAddress, signInLimits as limits } from '../../../lib/rate-limit.js';
import { crossSite, isHttps, safeNext, sessionCookie, signSession } from '../../../lib/session.js';

export const dynamic = 'force-dynamic';

const html = (status, title, text) =>
  new Response(portalPage(title, title, text), { status, headers: htmlHeaders() });

const signedIn = (request, token, next) =>
  new Response(null, {
    status: 303,
    headers: {
      location: safeNext(next),
      'set-cookie': sessionCookie(token, { secure: isHttps(request), maxAge: TOKEN_TTL_S }),
      'cache-control': 'no-store',
    },
  });

// POST /api/sign-in. Refused unless a sign-in provider is set, before anything
// else is read, and refused when posted from another site.
//   dev:  form fields user, next. Signs a token for the chosen demo user.
//   ldap: form fields username, password, next. Checks them against the
//         directory. The password is never logged, shown or put in a URL, and
//         error messages leave out the username too.
//   open: demo mode, nobody signs in. Goes to `next` with no cookie.
// dev and ldap set the session cookie and go to `next`.
export async function POST(request) {
  const provider = authProvider();
  if (provider === 'none') return html(403, 'Sign-in refused', 'Sign-in is not set up on this portal yet.');
  if (crossSite(request)) return html(403, 'Sign-in refused', 'Sign in from the portal sign-in page.');
  let form;
  try {
    form = await request.formData();
  } catch {
    return html(400, 'Sign-in failed', 'The sign-in form was not sent correctly.');
  }
  if (provider === 'open') return new Response(null, { status: 303, headers: { location: safeNext(form.get('next')), 'cache-control': 'no-store' } });
  if (provider === 'dev') {
    const result = issueToken(form.get('user'));
    if (result.error) return html(result.status, 'Sign-in failed', result.error);
    return signedIn(request, result.token, form.get('next'));
  }

  const username = form.get('username');
  const password = form.get('password');
  // Usernames ldapSignIn would refuse anyway share one key, so keys stay
  // short. The key folds what the directory treats as the same name (case,
  // full-width letters, runs of spaces), so variants share one limit.
  const userKey = usernameOk(username) ? username.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : '';
  const address = clientAddress(request);
  // Gives back the slots of an attempt that doesn't count: it succeeded, the
  // other limit refused it, or the directory was down.
  const giveBack = (which) => {
    if (which.address && address !== null) limits.address.succeeded(address);
    if (which.username) limits.username.succeeded(userKey);
  };
  if (address !== null && !limits.address.take(address)) return html(429, 'Sign-in failed', TOO_MANY);
  if (!limits.username.take(userKey)) {
    giveBack({ address: true });
    return html(429, 'Sign-in failed', TOO_MANY);
  }
  const found = await ldapSignIn(username, password);
  // Only a wrong username or password (401) counts.
  if (found.status !== 401) giveBack({ address: true, username: true });
  if (found.error) return html(found.status, 'Sign-in failed', `${found.error} Go back to try again.`);
  const result = signSession(found.user);
  if (result.error) return html(result.status, 'Sign-in failed', result.error);
  return signedIn(request, result.token, form.get('next'));
}
