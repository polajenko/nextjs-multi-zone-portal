// The Content-Security-Policy for every page the portal serves: its own pages
// and the team pages it forwards. Only scripts from the portal's own address
// run (inline ones too, which Next.js pages need), nothing can frame the
// portal, and forms post only to the portal.
//
// It limits where code comes from, not what a team's own code does: all zones
// share one address, so a team's script still acts as the signed-in user on
// every zone (see "Known limits" in README.md).
export function contentSecurityPolicy({ dev = false } = {}) {
  return [
    "default-src 'self'",
    // Next.js puts its page data in inline scripts; `next dev` also needs eval.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    // The portal header and footer style themselves inside their shadow roots.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

export const CSP = contentSecurityPolicy();
