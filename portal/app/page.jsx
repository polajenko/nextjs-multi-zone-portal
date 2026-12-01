import { Suspense } from 'react';
import { loadApps, widgetUrl } from '../lib/registry.js';
import { fetchWidget } from '../lib/widgets.js';
import Tile from './Tile.jsx';

// Built on every request: widgets show live data from each team app.
export const dynamic = 'force-dynamic';

export async function WidgetTile({ app }) {
  const result = await fetchWidget(widgetUrl(app));
  return <Tile app={app} result={result} />;
}

export default function Home() {
  return (
    <>
      <h1>Home</h1>
      <p className="muted">Each tile comes from a different team&apos;s app. A slow or broken app only affects its own tile.</p>
      <div className="tiles">
        {loadApps().map((app) => (
          // One Suspense per tile: each tile streams in on its own.
          <Suspense key={app.id} fallback={<section className="tile"><h2>{app.name}</h2><p className="muted">Loading…</p></section>}>
            <WidgetTile app={app} />
          </Suspense>
        ))}
      </div>
    </>
  );
}
