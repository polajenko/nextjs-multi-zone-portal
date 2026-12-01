import { barScript } from '../../lib/portal-bar.js';

// Serves the portal menu script at /portal-bar.js.
export function GET() {
  return new Response(barScript(), {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' },
  });
}
