// The portal's shared page frame: a header with the menu and a footer. It runs
// in the browser on every page the portal serves, including team app pages,
// where the proxy adds a <script> tag for it. Team apps never reference it.
//
// mountPortalBar is sent to the browser as source text (see BAR_SCRIPT), so it
// must be self-contained: no imports and no outside variables.
export function mountPortalBar({ document, fetch, pathname }) {
  if (document.getElementById('portal-bar')) return Promise.resolve(false);

  // Each part lives in its own shadow root, which keeps the portal's styles and
  // the app's styles from affecting each other.
  const part = (id, html) => {
    const host = document.createElement('div');
    host.id = id;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; display: block; font: 15px/1.5 system-ui, sans-serif; color-scheme: light dark; }
        header, footer { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; padding: .75rem 1rem;
                         background: Canvas; color: CanvasText; }
        header { border-bottom: 1px solid #8884; }
        footer { border-top: 1px solid #8884; margin-top: 2rem; font-size: 13px; justify-content: space-between; }
        nav { display: flex; flex-wrap: wrap; gap: .75rem; }
        a { color: inherit; text-decoration: none; padding: .25rem .5rem; border-radius: 6px; }
        header a[aria-current='page'] { background: #2563eb; color: white; }
        footer a[aria-current='page'] { text-decoration: underline; }
        .muted { opacity: .7; }
      </style>
      ${html}`;
    return { host, shadow };
  };

  const header = part(
    'portal-bar',
    '<header><strong>Company Portal</strong><nav aria-label="Portal"><span class="muted">Loading menu…</span></nav></header>',
  );
  const footer = part(
    'portal-footer',
    '<footer><span><strong>Company Portal</strong> <span class="where muted"></span></span><nav aria-label="Portal footer"></nav></footer>',
  );
  // Placed beside <body>, not inside it: the header before it, the footer after
  // it. React owns everything in <body> and throws away unexpected elements it
  // finds there while hydrating. It leaves the <html> element's other children alone.
  document.documentElement.insertBefore(header.host, document.body);
  document.documentElement.append(footer.host);

  const headerNav = header.shadow.querySelector('nav');
  const footerNav = footer.shadow.querySelector('nav');
  const where = footer.shadow.querySelector('.where');

  const isCurrent = (href) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  const fill = (nav, links) => {
    nav.textContent = '';
    for (const link of links) {
      const a = document.createElement('a');
      a.href = link.href;
      a.textContent = link.name;
      if (isCurrent(link.href)) a.setAttribute('aria-current', 'page');
      nav.append(a);
    }
  };

  return (async () => {
    try {
      const res = await fetch('/api/nav');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const links = await res.json();
      fill(headerNav, links);
      fill(footerNav, links);
      const current = links.find((link) => isCurrent(link.href));
      where.textContent = current ? `· You are in ${current.name}` : '';
      return true;
    } catch {
      headerNav.innerHTML = '<a href="/">Home</a><span class="muted">Menu unavailable right now.</span>';
      footerNav.innerHTML = '<a href="/">Home</a>';
      return false;
    }
  })();
}

// The script the browser downloads from /portal-bar.js. Built once: it only
// changes when the portal itself is redeployed.
export const BAR_SCRIPT = `(${mountPortalBar.toString()})({ document, fetch: window.fetch.bind(window), pathname: location.pathname });\n`;

// A short fingerprint of the script's text. It goes in the script's URL, so a
// redeploy that changes the script also changes the URL and browsers fetch the
// new one at once, while an unchanged script can be cached for a long time.
// Next compiles proxy.js and the pages separately, so the two can compute
// different fingerprints. Both still change whenever this file changes; the
// only cost is that browsers cache the same script under two URLs.
export function fingerprint(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

// The tag the proxy adds to team app pages, and the portal adds to its own.
export const BAR_SRC = `/portal-bar.js?v=${fingerprint(BAR_SCRIPT)}`;
export const BAR_TAG = `<script src="${BAR_SRC}" defer></script>`;
