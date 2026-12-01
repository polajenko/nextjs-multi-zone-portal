import { BAR_SCRIPT, barCacheControl } from '../../lib/portal-bar.js';

// Serves the portal's header and footer script at /portal-bar.js?v=<version>.
// See barCacheControl for when browsers may keep it.
export function GET(request) {
  const requested = new URL(request.url).searchParams.get('v');
  return new Response(BAR_SCRIPT, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': barCacheControl(requested) },
  });
}
