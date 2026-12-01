// The portal's shared page frame: a header with the menu and a footer. It runs
// in the browser on every page the portal serves, including team app pages,
// where the proxy adds a <script> tag for it. Team apps never reference it.
//
// mountPortalBar is sent to the browser as source text (see BAR_SCRIPT), so it
// must be self-contained: no imports and no outside variables.
//
// /api/nav answers { user: { name } | null, links: [{ name, href }] }. The
// header shows "Sign in" (back to this page afterwards) or "Sign out (name)".
export function mountPortalBar({ document, fetch, pathname, search = '', hash = '' }) {
  if (document.getElementById('portal-bar') || document.getElementById('portal-footer')) return Promise.resolve(false);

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
        .auth { margin-left: auto; }
        .auth form { margin: 0; }
        .auth button { font: inherit; color: inherit; background: none; border: 1px solid #8888; border-radius: 6px;
                       padding: .2rem .6rem; cursor: pointer; }
      </style>
      ${html}`;
    return { host, shadow };
  };

  const header = part(
    'portal-bar',
    '<header><strong>Company Portal</strong><nav aria-label="Portal"><span class="muted">Loading menu…</span></nav><span class="auth"></span></header>',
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
  const auth = header.shadow.querySelector('.auth');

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

  // Signed in: a sign-out button. Signed out: a link to sign in that returns
  // here, keeping the query and #fragment. Nothing on the sign-in page itself.
  const showAuth = (user) => {
    if (pathname === '/sign-in') return;
    if (user && typeof user.name === 'string') {
      const form = document.createElement('form');
      form.method = 'post';
      form.action = '/api/sign-out';
      const button = document.createElement('button');
      button.type = 'submit';
      button.textContent = `Sign out (${user.name})`;
      form.append(button);
      auth.append(form);
    } else {
      const a = document.createElement('a');
      a.href = `/sign-in?next=${encodeURIComponent(pathname + search)}${hash}`;
      a.textContent = 'Sign in';
      auth.append(a);
    }
  };

  return (async () => {
    let body = null;
    try {
      const res = await fetch('/api/nav');
      body = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(body?.links)) throw new Error(`HTTP ${res.status}`);
      const { links } = body;
      showAuth(body.user);
      fill(headerNav, links);
      fill(footerNav, links);
      const current = links.find((link) => isCurrent(link.href));
      where.textContent = current ? `· You are in ${current.name}` : '';
      return true;
    } catch {
      headerNav.innerHTML = '<a href="/">Home</a><span class="muted">Menu unavailable right now.</span>';
      footerNav.innerHTML = '<a href="/">Home</a>';
      if (body && 'user' in body) showAuth(body.user);
      return false;
    }
  })();
}

// The script the browser downloads from /portal-bar.js. Built once: it only
// changes when the portal itself is redeployed.
export const BAR_SCRIPT = `(${mountPortalBar.toString()})({ document, fetch: window.fetch.bind(window), pathname: location.pathname, search: location.search, hash: location.hash });\n`;

// The script's version, set once at build time in next.config.mjs. Outside a
// build (tests, plain node) it is "dev".
export const BAR_VERSION = process.env.PORTAL_BAR_VERSION ?? 'dev';

// How long browsers may keep the script. Only a request for exactly this build's
// version may be cached for good; anything else (an old or made-up version, or a
// request answered by an older copy of the portal mid-deploy) is not cached, so
// a wrong script can never stick under a URL.
export function barCacheControl(requested, version = BAR_VERSION) {
  return version !== 'dev' && requested === version ? 'public, max-age=31536000, immutable' : 'no-cache';
}

// The tag the proxy adds to team app pages, and the portal adds to its own.
export const BAR_SRC = `/portal-bar.js?v=${BAR_VERSION}`;
export const BAR_TAG = `<script src="${BAR_SRC}" defer></script>`;
