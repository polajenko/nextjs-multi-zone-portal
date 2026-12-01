// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { BAR_SCRIPT, BAR_SRC, BAR_TAG, mountPortalBar } from './portal-bar.js';

const links = [
  { name: 'Home', href: '/' },
  { name: 'Billing', href: '/billing' },
  { name: 'People', href: '/hr' },
];

const ok = (body) => vi.fn(async () => ({ ok: true, json: async () => body }));

afterEach(() => {
  document.getElementById('portal-bar')?.remove();
  document.body.innerHTML = '';
});

function barLinks() {
  return [...document.getElementById('portal-bar').shadowRoot.querySelectorAll('nav a')];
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
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('when the menu cannot load, the bar still offers a way home', async () => {
  const fetch = vi.fn(async () => ({ ok: false, status: 500 }));
  expect(await mountPortalBar({ document, fetch, pathname: '/billing' })).toBe(false);
  const nav = document.getElementById('portal-bar').shadowRoot.querySelector('nav');
  expect(nav.querySelector('a').getAttribute('href')).toBe('/');
  expect(nav.textContent).toContain('Menu unavailable right now.');
});

test('BAR_SCRIPT is a self-contained script that mounts the bar when the browser runs it', async () => {
  const fetch = ok(links);
  vi.stubGlobal('fetch', fetch);
  try {
    // Runs the served text the way a browser would: as a plain script, with no imports.
    new Function(BAR_SCRIPT)();
    await vi.waitFor(() => expect(barLinks()).toHaveLength(3));
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the script tag points at the served script and loads after the page is parsed', () => {
  expect(BAR_SRC).toBe('/portal-bar.js');
  expect(BAR_TAG).toBe('<script src="/portal-bar.js" defer></script>');
});
