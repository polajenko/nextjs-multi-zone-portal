import { BAR_SCRIPT } from '../../lib/portal-bar.js';

// Serves the portal menu script at /portal-bar.js. Browsers may reuse it for
// five minutes; it only changes when the portal is redeployed.
export function GET() {
  return new Response(BAR_SCRIPT, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' },
  });
}
