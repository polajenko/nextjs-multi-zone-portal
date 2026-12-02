import { cookies } from 'next/headers';
import { Suspense } from 'react';
import { accessFor } from '../lib/access.js';
import { loadApps, widgetUrl } from '../lib/registry.js';
import { SESSION_COOKIE, appToken, readSession } from '../lib/session.js';
import { fetchWidget } from '../lib/widgets.js';
import Tile from './Tile.jsx';

// Built on every request: widgets show live data from each team app.
export const dynamic = 'force-dynamic';

// Fetches the widget as the signed-in user (with a token for this app only),
// so the app can check who is asking.
export async function WidgetTile({ app, user }) {
  const result = await fetchWidget(widgetUrl(app), { headers: { authorization: `Bearer ${appToken(user, app.id)}` } });
  return <Tile app={app} result={result} />;
}

export default async function Home() {
  const apps = loadApps();
  // The empty shell: no apps to sign in for, so no sign-in prompt and no access check.
  if (apps.length === 0) {
    return (
      <>
        <h1 className="display mb-4 text-4xl text-heading">Home</h1>
        <p>No apps are set up in this portal yet.</p>
      </>
    );
  }
  const session = readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) {
    return (
      <>
        <h1 className="display mb-4 text-4xl text-heading">Home</h1>
        <p>
          <a className="text-brand-text underline" href="/sign-in">Sign in</a> to see your apps.
        </p>
      </>
    );
  }
  const access = await accessFor(session.user, apps);
  if (!access.ok) {
    return (
      <>
        <h1 className="display mb-4 text-4xl text-heading">Home</h1>
        <p className="text-brand-text">The access check is unavailable right now, so no apps are shown. Try again in a moment.</p>
      </>
    );
  }
  return (
    <>
      <h1 className="display mb-4 text-4xl text-heading">Home</h1>
      <p className="mb-4 text-muted">Each tile comes from a different team&apos;s app. A slow or broken app only affects its own tile.</p>
      {access.apps.length === 0 && <p className="mb-4">You don&apos;t have access to any apps yet.</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        {access.apps.map((app) => (
          // One Suspense per tile: each tile streams in on its own.
          <Suspense key={app.id} fallback={<section className="card p-4"><h2 className="display mb-3 text-xl text-heading">{app.name}</h2><p className="text-muted">Loading…</p></section>}>
            <WidgetTile app={app} user={session.user} />
          </Suspense>
        ))}
      </div>
    </>
  );
}
