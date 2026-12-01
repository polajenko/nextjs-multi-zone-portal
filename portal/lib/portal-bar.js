// The portal's menu bar. It runs in the browser on every page the portal serves,
// including team app pages, where the proxy adds a <script> tag for it. Team apps
// never reference it.
//
// mountPortalBar is sent to the browser as source text (see BAR_SCRIPT), so it
// must be self-contained: no imports and no outside variables.
export function mountPortalBar({ document, fetch, pathname }) {
  if (document.getElementById('portal-bar')) return Promise.resolve(false);

  const host = document.createElement('div');
  host.id = 'portal-bar';
  // A shadow root keeps the bar's styles and the app's styles from affecting each other.
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; display: block; font: 15px/1.5 system-ui, sans-serif; color-scheme: light dark; }
      header { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; padding: .75rem 1rem;
               border-bottom: 1px solid #8884; background: Canvas; color: CanvasText; }
      nav { display: flex; flex-wrap: wrap; gap: .75rem; }
      a { color: inherit; text-decoration: none; padding: .25rem .5rem; border-radius: 6px; }
      a[aria-current='page'] { background: #2563eb; color: white; }
      .muted { opacity: .7; }
    </style>
    <header><strong>Company Portal</strong><nav aria-label="Portal"><span class="muted">Loading menu…</span></nav></header>`;
  // Placed beside <body>, not inside it. React owns everything in <body> and
  // throws away unexpected elements it finds there while hydrating. It leaves
  // the <html> element's other children alone.
  document.documentElement.insertBefore(host, document.body);
  const nav = shadow.querySelector('nav');

  const isCurrent = (href) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  return (async () => {
    try {
      const res = await fetch('/api/nav');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const links = await res.json();
      nav.textContent = '';
      for (const link of links) {
        const a = document.createElement('a');
        a.href = link.href;
        a.textContent = link.name;
        if (isCurrent(link.href)) a.setAttribute('aria-current', 'page');
        nav.append(a);
      }
      return true;
    } catch {
      nav.innerHTML = '<a href="/">Home</a><span class="muted">Menu unavailable right now.</span>';
      return false;
    }
  })();
}

// The script the browser downloads from /portal-bar.js. Built once: it only
// changes when the portal itself is redeployed.
export const BAR_SCRIPT = `(${mountPortalBar.toString()})({ document, fetch: window.fetch.bind(window), pathname: location.pathname });\n`;

// The tag the proxy adds to team app pages, and the portal adds to its own.
export const BAR_SRC = '/portal-bar.js';
export const BAR_TAG = `<script src="${BAR_SRC}" defer></script>`;
