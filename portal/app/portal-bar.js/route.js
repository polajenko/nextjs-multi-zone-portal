import { BAR_SCRIPT } from '../../lib/portal-bar.js';

// Serves the portal's header and footer script at /portal-bar.js. Pages ask for
// it with a fingerprint of its contents in the URL (see BAR_SRC), so browsers
// can keep it for a year: a changed script always arrives under a new URL.
export function GET() {
  return new Response(BAR_SCRIPT, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' },
  });
}
