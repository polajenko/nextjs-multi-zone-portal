import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// One version for the header/footer script, taken from its source file at build
// time and baked into every bundle (pages, route and proxy.js alike). It goes in
// the script's URL, so a build that changes the script changes the URL.
const PORTAL_BAR_VERSION = createHash('sha256')
  .update(readFileSync(new URL('./lib/portal-bar.js', import.meta.url)))
  .digest('hex')
  .slice(0, 12);

// Routing to team apps lives in proxy.js, which reads config/apps.json on each
// request. Nothing about the team apps is fixed at build time.
export default {
  output: 'standalone',
  env: { PORTAL_BAR_VERSION },
  experimental: {
    // API calls, JS files and in-app navigation are forwarded by Next itself.
    // A team app that stops answering gets cut off after 10s instead of 30s.
    proxyTimeout: 10000,
  },
};
