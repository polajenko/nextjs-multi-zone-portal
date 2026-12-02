// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { BAR_SCRIPT, BAR_SRC, BAR_TAG, BAR_VERSION, barCacheControl, mountPortalBar } from './portal-bar.js';

const links = [
  { name: 'Home', href: '/' },
  { name: 'Billing', href: '/billing' },
  { name: 'People', href: '/hr' },
];

const ok = (links, user = null) => vi.fn(async () => ({ ok: true, json: async () => ({ user, links }) }));

afterEach(() => {
  document.getElementById('portal-bar')?.remove();
  document.getElementById('portal-footer')?.remove();
  document.body.innerHTML = '';
});

function barLinks() {
  return [...document.getElementById('portal-bar').shadowRoot.querySelectorAll('nav a')];
}

function footer() {
  return document.getElementById('portal-footer').shadowRoot;
}

test('mountPortalBar puts the menu at the top of the page and marks the current app', async () => {
  document.body.innerHTML = '<main>app content</main>';
  const fetch = ok(links);
  await mountPortalBar({ document, fetch, pathname: '/billing/invoices' });
  expect(fetch).toHaveBeenCalledWith('/api/nav');
  expect(document.body.previousElementSibling.id).toBe('portal-bar');
  expect(document.body.querySelector('#portal-bar')).toBeNull();
  expect(barLinks().map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
    ['Home', '/', null],
    ['Billing', '/billing', 'page'],
    ['People', '/hr', null],
  ]);
});

test('Home is marked current only on the home page itself', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/' });
  expect(barLinks().filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)).toEqual(['Home']);
});

test('a path that only starts with the same letters is not marked current', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/hrx' });
  expect(barLinks().some((a) => a.getAttribute('aria-current'))).toBe(false);
});

test('the bar keeps its styles inside a shadow root', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/' });
  const shadow = document.getElementById('portal-bar').shadowRoot;
  expect(shadow.querySelector('style')).not.toBeNull();
  expect(document.head.querySelector('style')).toBeNull();
});

test('mountPortalBar runs only once per page', async () => {
  const fetch = ok(links);
  expect(await mountPortalBar({ document, fetch, pathname: '/' })).toBe(true);
  expect(await mountPortalBar({ document, fetch, pathname: '/' })).toBe(false);
  expect(document.querySelectorAll('#portal-bar')).toHaveLength(1);
  expect(document.querySelectorAll('#portal-footer')).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('when the menu cannot load, the bar still offers a way home', async () => {
  const fetch = vi.fn(async () => ({ ok: false, status: 500 }));
  expect(await mountPortalBar({ document, fetch, pathname: '/billing' })).toBe(false);
  const nav = document.getElementById('portal-bar').shadowRoot.querySelector('nav');
  expect(nav.querySelector('a').getAttribute('href')).toBe('/');
  expect(nav.textContent).toContain('Menu unavailable right now.');
  const footerLinks = [...footer().querySelectorAll('nav a')].map((a) => a.getAttribute('href'));
  expect(footerLinks).toEqual(['/']);
  expect(footer().querySelector('.where').textContent).toBe('');
});

test('mountPortalBar puts the footer after the page body, outside it', async () => {
  document.body.innerHTML = '<main>app content</main>';
  await mountPortalBar({ document, fetch: ok(links), pathname: '/billing' });
  expect(document.body.nextElementSibling.id).toBe('portal-footer');
  expect(document.body.querySelector('#portal-footer')).toBeNull();
  expect(document.documentElement.lastElementChild.id).toBe('portal-footer');
});

test('the footer lists the same links and says which app the reader is in', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/hr/people' });
  const footerLinks = [...footer().querySelectorAll('nav a')];
  expect(footerLinks.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['Home', '/'],
    ['Billing', '/billing'],
    ['People', '/hr'],
  ]);
  expect(footerLinks.find((a) => a.getAttribute('aria-current')).textContent).toBe('People');
  expect(footer().querySelector('.where').textContent).toBe('· You are in People');
});

test('the footer leaves out "You are in" on a page that belongs to no listed app', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/somewhere-else' });
  expect(footer().querySelector('.where').textContent).toBe('');
});

test('the footer keeps its styles inside its own shadow root', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/' });
  expect(footer().querySelector('style')).not.toBeNull();
  expect(footer().querySelector('footer')).not.toBeNull();
});

test('BAR_SCRIPT is a self-contained script that mounts the bar when the browser runs it', async () => {
  const fetch = ok(links);
  vi.stubGlobal('fetch', fetch);
  try {
    // Runs the served text the way a browser would: as a plain script, with no imports.
    new Function(BAR_SCRIPT)();
    await vi.waitFor(() => expect(barLinks()).toHaveLength(3));
    expect(footer().querySelectorAll('nav a')).toHaveLength(3);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the script tag points at the served script with its version, and loads after the page is parsed', () => {
  // Outside a build there is no version, so tests see "dev".
  expect(BAR_VERSION).toBe('dev');
  expect(BAR_SRC).toBe('/portal-bar.js?v=dev');
  expect(BAR_TAG).toBe('<script src="/portal-bar.js?v=dev" defer></script>');
});

test('only a request for this build\'s exact version may be cached for good', () => {
  expect(barCacheControl('abc123', 'abc123')).toBe('public, max-age=31536000, immutable');
  expect(barCacheControl('old999', 'abc123')).toBe('no-cache');
  expect(barCacheControl(null, 'abc123')).toBe('no-cache');
  expect(barCacheControl('', 'abc123')).toBe('no-cache');
  // Without a real build version nothing is cached, even if it matches.
  expect(barCacheControl('dev', 'dev')).toBe('no-cache');
  expect(barCacheControl('dev')).toBe('no-cache');
});

test('mountPortalBar does nothing if the page already has a portal footer', async () => {
  const existing = document.createElement('div');
  existing.id = 'portal-footer';
  document.documentElement.append(existing);
  const fetch = ok(links);
  expect(await mountPortalBar({ document, fetch, pathname: '/' })).toBe(false);
  expect(document.getElementById('portal-bar')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  ['the request fails outright', vi.fn(async () => Promise.reject(new TypeError('offline')))],
  ['the menu data is not a list', vi.fn(async () => ({ ok: true, json: async () => ({ not: 'a list' }) }))],
])('when %s, header and footer fall back to a single Home link', async (_case, fetch) => {
  expect(await mountPortalBar({ document, fetch, pathname: '/billing' })).toBe(false);
  const headerLinks = [...document.getElementById('portal-bar').shadowRoot.querySelectorAll('nav a')];
  expect(headerLinks.map((a) => a.getAttribute('href'))).toEqual(['/']);
  expect([...footer().querySelectorAll('nav a')].map((a) => a.getAttribute('href'))).toEqual(['/']);
});

const auth = () => document.getElementById('portal-bar').shadowRoot.querySelector('.auth');

test('signed out: the header offers "Sign in" that comes back to this exact page', async () => {
  await mountPortalBar({ document, fetch: ok(links), pathname: '/billing', search: '?status=overdue&x=1', hash: '#top' });
  const link = auth().querySelector('a');
  expect(link.textContent).toBe('Sign in');
  expect(link.getAttribute('href')).toBe('/sign-in?next=%2Fbilling%3Fstatus%3Doverdue%26x%3D1#top');
  expect(auth().querySelector('form')).toBeNull();
});

test('signed in: the header offers "Sign out (name)" as a POST form', async () => {
  await mountPortalBar({ document, fetch: ok(links, { name: 'Alice <b>' }), pathname: '/' });
  const form = auth().querySelector('form');
  expect(form.getAttribute('method')).toBe('post');
  expect(form.getAttribute('action')).toBe('/api/sign-out');
  expect(form.querySelector('button').textContent).toBe('Sign out (Alice <b>)');
  expect(form.querySelector('b')).toBeNull(); // the name is text, not HTML
  expect(auth().querySelector('a')).toBeNull();
});

test('open mode: the header says "Demo mode: no sign-in", with no sign-out and no sign-in', async () => {
  await mountPortalBar({ document, fetch: ok(links, { name: 'Guest', open: true }), pathname: '/' });
  expect(auth().textContent).toBe('Demo mode: no sign-in');
  expect(auth().querySelector('.demo-mode').tagName).toBe('STRONG');
  expect(auth().querySelector('form')).toBeNull();
  expect(auth().querySelector('a')).toBeNull();
  // Only exactly true counts.
  document.getElementById('portal-bar').remove();
  document.getElementById('portal-footer').remove();
  await mountPortalBar({ document, fetch: ok(links, { name: 'Bob', open: 'yes' }), pathname: '/' });
  expect(auth().querySelector('button').textContent).toBe('Sign out (Bob)');
});

test('the sign-in page itself shows no sign-in or sign-out control', async () => {
  await mountPortalBar({ document, fetch: ok([{ name: 'Home', href: '/' }]), pathname: '/sign-in' });
  expect(auth().textContent).toBe('');
});

test('when the access check is down, the menu says so but sign out still works', async () => {
  const fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ user: { name: 'Bob' }, links: [{ name: 'Home', href: '/' }] }) }));
  expect(await mountPortalBar({ document, fetch, pathname: '/' })).toBe(false);
  expect(document.getElementById('portal-bar').shadowRoot.querySelector('nav').textContent).toContain('Menu unavailable right now.');
  expect(auth().querySelector('button').textContent).toBe('Sign out (Bob)');
});

test('an answer that is not the menu format, or not JSON, shows the fallback with no auth control', async () => {
  for (const json of [async () => [{ name: 'Home', href: '/' }], async () => { throw new SyntaxError('bad'); }]) {
    document.getElementById('portal-bar')?.remove();
    document.getElementById('portal-footer')?.remove();
    expect(await mountPortalBar({ document, fetch: vi.fn(async () => ({ ok: true, status: 200, json })), pathname: '/' })).toBe(false);
    expect(auth().textContent).toBe('');
  }
});
