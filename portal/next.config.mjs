import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { contentSecurityPolicy } from './lib/csp.js';

// One version for the header/footer script, baked into every bundle (pages,
// route and proxy.js alike) and used in the script's URL. It covers every file
// whose content ends up in the script (its source, the theme list and the theme
// cookie rules) and package-lock.json, which pins the Next.js compiler that
// turns that source into what browsers receive. So a change to any of them,
// such as a new theme or a Next.js upgrade, gives a new URL. Under `next dev`
// it is "dev" (never cached).
export const VERSIONED_FILES = ['./lib/portal-bar.js', './lib/theme.js', './themes/index.js', './package-lock.json'];
export function portalBarVersion(read = (file) => readFileSync(new URL(file, import.meta.url))) {
  const hash = createHash('sha256');
  for (const file of VERSIONED_FILES) hash.update(read(file));
  return hash.digest('hex').slice(0, 12);
}

// Routing to team apps lives in proxy.js, which reads config/apps.json on each
// request. Nothing about the team apps is fixed at build time.
export default {
  output: 'standalone',
  env: { PORTAL_BAR_VERSION: process.env.NODE_ENV === 'production' ? portalBarVersion() : 'dev' },
  // The portal's own pages. Team pages get the same policy from forwardPage.
  async headers() {
    const csp = contentSecurityPolicy({ dev: process.env.NODE_ENV !== 'production' });
    return [{ source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: csp }] }];
  },
  // The theme stylesheet route reads themes/*.css at run time, so the standalone
  // build must carry those files along.
  outputFileTracingIncludes: { '/portal-theme.css': ['./themes/**'] },
  experimental: {
    // API calls, JS files and in-app navigation are forwarded by Next itself.
    // A team app that stops answering gets cut off after 10s instead of 30s.
    proxyTimeout: 10000,
  },
};
