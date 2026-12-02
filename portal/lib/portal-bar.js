import { BAR_THEME, pick, readCookie } from './theme.js';

// The portal's shared page frame: a header with the menu and a footer. It runs
// in the browser on every page the portal serves, including team app pages,
// where the proxy adds a <script> tag for it. Team apps never reference it.
//
// mountPortalBar is sent to the browser as source text (see BAR_SCRIPT), so it
// must be self-contained: no imports and no outside variables.
//
// /api/nav answers { user: { name, open? } | null, links: [{ name, href }] }.
// The header shows "Sign in" (back to this page afterwards), "Sign out (name)",
// or in open mode (no sign-in) "Demo mode: no sign-in".
export function mountPortalBar({ document, fetch, pathname, search = '', hash = '', theme = null, pick, readCookie }) {
  if (document.getElementById('portal-bar') || document.getElementById('portal-footer')) return Promise.resolve(false);

  // The look comes from two cookies the portal sets (see `theme` in lib/theme.js).
  // Unknown values fall back to the defaults. Without `theme` the bar stays plain.
  const look = theme
    ? {
        theme: pick(readCookie(document.cookie, theme.themeCookie), theme.themes.map((t) => t.id), theme.defaultTheme),
        mode: pick(readCookie(document.cookie, theme.modeCookie), theme.modes.map((m) => m.id), theme.defaultMode),
      }
    : { theme: '', mode: '' };

  // Each part lives in its own shadow root, which keeps the portal's styles and
  // the app's styles from affecting each other. The shadow root links the
  // portal's theme variables itself: team pages do not load them. The frame
  // div carries data-theme and data-mode, which the theme CSS selects on.
  const part = (id, html) => {
    const host = document.createElement('div');
    host.id = id;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <link rel="stylesheet" href="/portal-theme.css">
      <style>
        :host { all: initial; display: block; font: 15px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
        .frame { color-scheme: var(--scheme, light); }
        .topbar { height: var(--t-topbar-h, 0); background: var(--t-topbar-bg, transparent); }
        header, footer { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; padding: .5rem 1rem;
                         background: var(--c-header, Canvas); color: var(--c-header-ink, CanvasText);
                         border-bottom: 1px solid var(--c-header-line, #8884); }
        footer { background: var(--c-footer, Canvas); color: var(--c-footer-ink, CanvasText); border: 0;
                 margin-top: 2rem; font-size: 14px; justify-content: space-between; }
        .brand { font-size: 17px; font-weight: 600; border-left: var(--t-marker-w, 0) solid var(--c-brand, transparent); padding-left: .5rem; }
        nav { display: flex; flex-wrap: wrap; gap: 0 .25rem; }
        a { color: inherit; text-decoration: none; display: inline-flex; align-items: center; min-height: 44px; padding: 0 .6rem;
            border-bottom: 3px solid transparent; }
        header nav a { color: var(--c-header-muted, inherit); }
        header nav a:hover, header nav a[aria-current='page'] { color: var(--c-header-ink, inherit); }
        header nav a[aria-current='page'] { border-bottom-color: var(--c-brand, currentColor); }
        footer a { border-bottom: 0; text-decoration: underline; }
        footer a[aria-current='page'] { font-weight: 600; }
        .muted { color: var(--c-header-muted, inherit); }
        footer .muted { color: inherit; opacity: .85; }
        .end { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .75rem; }
        .prefs { display: flex; flex-wrap: wrap; gap: .25rem .75rem; margin: 0; }
        .prefs label { display: flex; align-items: center; gap: .35rem; font-size: 13px; color: var(--c-header-muted, inherit); }
        select, .auth button { font: inherit; min-height: 44px; color: var(--c-header-ink, inherit); background: transparent;
                       border: 1px solid var(--c-header-line, #8888); border-radius: var(--t-radius-button, 6px); padding: 0 .75rem; cursor: pointer; }
        select { padding-right: .4rem; }
        select option { color: var(--c-ink, CanvasText); background: var(--c-surface, Canvas); }
        a:focus-visible, select:focus-visible, button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
        .auth form { margin: 0; }
        .demo-mode { display: inline-flex; align-items: center; min-height: 32px; padding: 0 .6rem; border-radius: var(--t-radius-button, 6px);
                     border: 2px solid var(--c-brand, currentColor); font-size: 14px; }
      </style>
      <div class="frame" data-theme="${look.theme}" data-mode="${look.mode}">${html}</div>`;
    return { host, shadow };
  };

  const header = part(
    'portal-bar',
    '<div class="topbar"></div><header><strong class="brand">Company Portal</strong><nav aria-label="Portal"><span class="muted">Loading menu…</span></nav><div class="end"><form class="prefs" aria-label="Appearance"></form><span class="auth"></span></div></header>',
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
  const prefs = header.shadow.querySelector('.prefs');

  // Applies a look to the bar, and to the page itself when the portal rendered
  // it (its <html> already has data-theme). On a team page only the mode goes
  // further, through the standard CSS color-scheme on its <html>: an app that
  // follows light and dark (`color-scheme: light dark`) then follows the
  // chosen mode, and "system" hands it back to the device setting. The app's
  // own colours and the rest of its page stay its own. An app that picks colours
  // with @media (prefers-color-scheme) still follows the device, not this.
  const applyLook = () => {
    for (const { shadow } of [header, footer]) {
      const frame = shadow.querySelector('.frame');
      frame.setAttribute('data-theme', look.theme);
      frame.setAttribute('data-mode', look.mode);
    }
    const root = document.documentElement;
    if (root.hasAttribute('data-theme')) {
      root.setAttribute('data-theme', look.theme);
      root.setAttribute('data-mode', look.mode);
    } else {
      root.style.colorScheme = look.mode === 'light' || look.mode === 'dark' ? look.mode : '';
    }
  };

  // Two labelled selects. A change is remembered for a year in a cookie the
  // server reads on the next page, so the first paint is already right.
  const addChoice = (label, options, key, cookie) => {
    const wrap = document.createElement('label');
    wrap.append(`${label} `);
    const select = document.createElement('select');
    for (const option of options) {
      const o = document.createElement('option');
      o.value = option.id;
      o.textContent = option.label;
      select.append(o);
    }
    select.value = look[key];
    select.addEventListener('change', () => {
      look[key] = select.value;
      document.cookie = `${cookie}=${encodeURIComponent(select.value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
      applyLook();
    });
    wrap.append(select);
    prefs.append(wrap);
  };
  if (theme) {
    addChoice('Theme', theme.themes, 'theme', theme.themeCookie);
    addChoice('Mode', theme.modes, 'mode', theme.modeCookie);
    applyLook();
  }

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
  // here, keeping the query and #fragment. Open mode: a plain marker, no
  // sign-out. Nothing on the sign-in page itself.
  const showAuth = (user) => {
    if (pathname === '/sign-in') return;
    if (user && user.open === true) {
      const marker = document.createElement('strong');
      marker.className = 'demo-mode';
      marker.textContent = 'Demo mode: no sign-in';
      auth.append(marker);
    } else if (user && typeof user.name === 'string') {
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
export const BAR_SCRIPT = `(${mountPortalBar.toString()})({ document, fetch: window.fetch.bind(window), pathname: location.pathname, search: location.search, hash: location.hash, theme: ${JSON.stringify(BAR_THEME)}, pick: ${pick.toString()}, readCookie: ${readCookie.toString()} });\n`;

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
