import { accessFor } from '../../../lib/access.js';
import { authProvider } from '../../../lib/auth-provider.js';
import { loadApps, navFor } from '../../../lib/registry.js';
import { SESSION_COOKIE, readSession } from '../../../lib/session.js';

export const dynamic = 'force-dynamic';

// Each answer is for one user, so no browser or proxy may keep it.
const NO_STORE = { 'cache-control': 'private, no-store' };

// The menu for whoever is asking: Home plus the apps they may open.
// Signed out: Home only. Access check down: 503, Home only. In open mode
// (demo, no sign-in) the user carries `open: true`, so the header shows that
// instead of Sign out.
export async function GET(request) {
  const session = readSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return Response.json({ user: null, links: navFor([]) }, { headers: NO_STORE });
  const user = authProvider() === 'open' ? { name: session.user.name, open: true } : { name: session.user.name };
  const access = await accessFor(session.user, loadApps());
  if (!access.ok) {
    return Response.json(
      { user, links: navFor([]), error: 'The access check is unavailable right now. Try again in a moment.' },
      { status: 503, headers: NO_STORE },
    );
  }
  return Response.json({ user, links: navFor(access.apps) }, { headers: NO_STORE });
}
