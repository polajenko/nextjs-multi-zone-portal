// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { BAR_SCRIPT, mountPortalBar } from './portal-bar.js';
import { BAR_THEME, pick, readCookie } from './theme.js';
import { portalPage } from './forward.js';

// Theme and mode: the bar reads two cookies and writes them back when changed.
const links = [{ name: 'Home', href: '/' }];
const ok = () => vi.fn(async () => ({ ok: true, json: async () => ({ user: null, links }) }));
const barRoot = () => document.getElementById('portal-bar').shadowRoot;
const footerRoot = () => document.getElementById('portal-footer').shadowRoot;
const prefs = () => [...barRoot().querySelectorAll('.prefs select')];
const frame = (root) => root.querySelector('.frame');
const change = (select, value) => {
  select.value = value;
  select.dispatchEvent(new Event('change'));
};
const mountThemed = (extra = {}) =>
  mountPortalBar({ document, fetch: ok(), pathname: '/', theme: BAR_THEME, pick, readCookie, ...extra });

afterEach(() => {
  document.getElementById('portal-bar')?.remove();
  document.getElementById('portal-footer')?.remove();
  for (const name of ['portal_theme', 'portal_mode']) document.cookie = `${name}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-mode');
  document.documentElement.style.colorScheme = '';
});

test('the bar reads the theme and mode cookies and links the theme variables itself', async () => {
  document.cookie = 'portal_theme=quiet; Path=/';
  document.cookie = 'portal_mode=dark; Path=/';
  await mountThemed();
  for (const root of [barRoot(), footerRoot()]) {
    expect(frame(root).getAttribute('data-theme')).toBe('quiet');
    expect(frame(root).getAttribute('data-mode')).toBe('dark');
    expect(root.querySelector('link[rel=stylesheet]').getAttribute('href')).toBe('/portal-theme.css');
  }
});

test('unknown cookie values give Navy and System', async () => {
  document.cookie = 'portal_theme=neon; Path=/';
  document.cookie = 'portal_mode=dusk; Path=/';
  await mountThemed();
  expect(frame(footerRoot()).getAttribute('data-theme')).toBe('navy');
  expect(frame(footerRoot()).getAttribute('data-mode')).toBe('system');
  expect(prefs().map((s) => s.value)).toEqual(['navy', 'system']);
});

test('the switcher has labelled selects for every theme and mode', async () => {
  await mountThemed();
  const labels = [...barRoot().querySelectorAll('.prefs label')].map((l) => l.textContent.trim().split(/\s+/)[0]);
  expect(labels).toEqual(['Theme', 'Mode']);
  expect([...prefs()[0].options].map((o) => o.value)).toEqual(['navy', 'signature', 'quiet']);
  expect([...prefs()[1].options].map((o) => o.value)).toEqual(['light', 'dark', 'system']);
});

test('choosing a theme or mode writes the cookie and restyles the bar at once', async () => {
  await mountThemed();
  const [themeSelect, modeSelect] = prefs();
  change(themeSelect, 'signature');
  change(modeSelect, 'light');
  expect(document.cookie).toContain('portal_theme=signature');
  expect(document.cookie).toContain('portal_mode=light');
  for (const root of [barRoot(), footerRoot()]) {
    expect(frame(root).getAttribute('data-theme')).toBe('signature');
    expect(frame(root).getAttribute('data-mode')).toBe('light');
  }
});

test('on the portal\'s own pages the change reaches the page, on team pages it leaves their <html> alone', async () => {
  document.documentElement.setAttribute('data-theme', 'navy');
  document.documentElement.setAttribute('data-mode', 'system');
  await mountThemed();
  change(prefs()[0], 'quiet');
  expect(document.documentElement.getAttribute('data-theme')).toBe('quiet');
  document.getElementById('portal-bar').remove();
  document.getElementById('portal-footer').remove();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-mode');
  await mountThemed();
  change(prefs()[0], 'signature');
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
});

test('on team pages the mode sets the page\'s color-scheme, so apps that follow light and dark switch too', async () => {
  document.cookie = 'portal_mode=light; Path=/';
  await mountThemed();
  const root = document.documentElement;
  expect(root.style.colorScheme).toBe('light');
  change(prefs()[1], 'dark');
  expect(root.style.colorScheme).toBe('dark');
  change(prefs()[1], 'system');
  expect(root.style.colorScheme).toBe('');
  expect(root.hasAttribute('data-mode')).toBe(false);
});

test('on the portal\'s own pages the mode stays with data-mode, not an inline color-scheme', async () => {
  document.documentElement.setAttribute('data-theme', 'navy');
  document.documentElement.setAttribute('data-mode', 'system');
  await mountThemed();
  change(prefs()[1], 'dark');
  expect(document.documentElement.getAttribute('data-mode')).toBe('dark');
  expect(document.documentElement.style.colorScheme).toBe('');
});

test('without theme settings the page\'s color-scheme is left alone', async () => {
  document.documentElement.style.colorScheme = 'dark';
  await mountPortalBar({ document, fetch: ok(), pathname: '/' });
  expect(document.documentElement.style.colorScheme).toBe('dark');
});

test('the switcher still works when the menu cannot load', async () => {
  await mountThemed({ fetch: vi.fn(async () => { throw new Error('down'); }) });
  expect(prefs()).toHaveLength(2);
});

test('without theme settings the bar has no switcher', async () => {
  await mountPortalBar({ document, fetch: ok(), pathname: '/' });
  expect(prefs()).toHaveLength(0);
});

test('the served script runs on its own and carries the theme settings', async () => {
  expect(BAR_SCRIPT).toContain('"themeCookie":"portal_theme"');
  document.cookie = 'portal_theme=signature; Path=/';
  vi.stubGlobal('fetch', ok());
  try {
    new Function(BAR_SCRIPT)();
    await vi.waitFor(() => expect(document.getElementById('portal-bar')).not.toBeNull());
    expect(frame(barRoot()).getAttribute('data-theme')).toBe('signature');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('portalPage renders in the visitor\'s theme and mode, and ignores unknown values', () => {
  const themed = portalPage('T', 'H', 'x', 'portal_theme=quiet; portal_mode=dark');
  expect(themed).toContain('<html lang="en" data-theme="quiet" data-mode="dark">');
  expect(themed).toContain('href="/portal-theme.css"');
  expect(portalPage('T', 'H', 'x', 'portal_theme="><b>; portal_mode=zzz')).toContain('data-theme="navy" data-mode="system"');
  expect(portalPage('T', 'H', 'x')).toContain('data-theme="navy"');
});
