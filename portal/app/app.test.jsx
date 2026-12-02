// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../lib/registry.js', async (importOriginal) => ({ ...(await importOriginal()), loadApps: vi.fn() }));
vi.mock('../lib/widgets.js', async (importOriginal) => ({ ...(await importOriginal()), fetchWidget: vi.fn() }));
vi.mock('../lib/access.js', async (importOriginal) => ({ ...(await importOriginal()), accessFor: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));

const { loadApps } = await import('../lib/registry.js');
const { fetchWidget } = await import('../lib/widgets.js');
const { accessFor } = await import('../lib/access.js');
const { cookies } = await import('next/headers');
const { appKey, sessionKey, signToken, verifyToken } = await import('../lib/jwt.js');
const { default: Home, WidgetTile, dynamic } = await import('./page.jsx');
const { default: Tile } = await import('./Tile.jsx');
const { default: RootLayout, metadata } = await import('./layout.jsx');
const { default: PortalError } = await import('./error.jsx');
const { BAR_SRC } = await import('../lib/portal-bar.js');

const billing = { id: 'billing', name: 'Billing', path: '/billing', origin: 'http://billing:3000' };
const hr = { id: 'hr', name: 'People', path: '/hr', origin: 'http://hr:3000' };
const SECRET = 'a-test-secret-that-is-at-least-32-chars';
const t = Math.floor(Date.now() / 1000);
const TOKEN = signToken({ sub: 'bob', name: 'Bob', roles: ['billing'], iss: 'portal-dev-idp', aud: 'portal-session', iat: t, exp: t + 3600 }, sessionKey(SECRET));

const withCookie = (value) => cookies.mockResolvedValue({ get: (name) => (name === 'portal_session' && value ? { value } : undefined) });

beforeEach(() => {
  vi.stubEnv('AUTH_TOKEN_SECRET', SECRET);
  vi.stubEnv('AUTH_PROVIDER', 'dev'); // signed-in tests need a sign-in provider
  loadApps.mockReturnValue([billing, hr]);
  withCookie(TOKEN);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

const tilesOf = (tree) => tree.props.children[3].props.children;

test('Home draws one tile slot per app the user may open, each in its own Suspense', async () => {
  accessFor.mockResolvedValue({ ok: true, apps: [billing] });
  const tree = await Home();
  expect(accessFor.mock.calls[0][0]).toEqual({ sub: 'bob', name: 'Bob', roles: ['billing'] });
  expect(accessFor.mock.calls[0][1]).toEqual([billing, hr]);
  const tiles = tilesOf(tree);
  expect(tiles).toHaveLength(1);
  expect(tiles.every((x) => x.type === Suspense)).toBe(true);
  expect(tiles[0].props.children.props).toEqual({ app: billing, user: { sub: 'bob', name: 'Bob', roles: ['billing'] } });
  render(tiles[0].props.fallback);
  expect(screen.getByText('Loading…')).toBeTruthy();
  expect(dynamic).toBe('force-dynamic');
});

test('Home for a user with no apps says so and draws no tiles', async () => {
  accessFor.mockResolvedValue({ ok: true, apps: [] });
  const tree = await Home();
  expect(tilesOf(tree)).toEqual([]);
  render(tree);
  expect(screen.getByText(/have access to any apps yet/)).toBeTruthy();
});

test('Home signed out (or with a bad session) shows a sign-in prompt and asks nobody', async () => {
  for (const value of [undefined, 'garbage']) {
    cleanup();
    withCookie(value);
    render(await Home());
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
  }
  expect(accessFor).not.toHaveBeenCalled();
  expect(fetchWidget).not.toHaveBeenCalled();
});

test('Home when the access check is down shows no apps and says to try again', async () => {
  accessFor.mockResolvedValue({ ok: false });
  render(await Home());
  expect(screen.getByText(/access check is unavailable right now, so no apps are shown/)).toBeTruthy();
  expect(document.querySelector('.tile')).toBeNull();
});

test('WidgetTile fetches the app widget from its internal address with a token for that app', async () => {
  fetchWidget.mockResolvedValue({ ok: false, error: 'x' });
  const user = { sub: 'bob', name: 'Bob', roles: ['billing'] };
  const el = await WidgetTile({ app: billing, user });
  const [url, { headers }] = fetchWidget.mock.calls[0];
  expect(url).toBe('http://billing:3000/billing/api/widget');
  const token = headers.authorization.replace(/^Bearer /, '');
  expect(token).not.toBe(TOKEN);
  expect(verifyToken(token, appKey(SECRET, 'billing'), { audience: 'billing' })).toEqual(user);
  expect(verifyToken(token, sessionKey(SECRET), { audience: 'billing' })).toBeNull();
  expect(verifyToken(token, appKey(SECRET, 'hr'), { audience: 'billing' })).toBeNull();
  expect(el.type).toBe(Tile);
  expect(el.props.result).toEqual({ ok: false, error: 'x' });
});

test('Tile shows a failed app as a message, not a crash', () => {
  render(<Tile app={billing} result={{ ok: false, error: 'The app could not be reached.' }} />);
  expect(screen.getByText(/Couldn.t load this tile. The app could not be reached./)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Billing' }).getAttribute('href')).toBe('/billing');
});

test('Tile draws a metric list, with and without links', () => {
  const widget = {
    title: 'Billing',
    kind: 'metric-list',
    link: '/billing',
    items: [
      { label: 'Unpaid', value: 2, href: '/billing?status=unpaid' },
      { label: 'Owed', value: '$10' },
    ],
  };
  render(<Tile app={billing} result={{ ok: true, widget }} />);
  expect(screen.getByRole('link', { name: 'Unpaid' }).getAttribute('href')).toBe('/billing?status=unpaid');
  expect(screen.getByText('Owed').tagName).toBe('DT');
  expect(screen.getByText('$10')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Billing' }).getAttribute('href')).toBe('/billing');
});

test('Tile draws a list, with and without links', () => {
  const widget = {
    title: 'Urgent',
    kind: 'list',
    items: [{ label: 'T-1: Down', href: '/support#T-1' }, { label: 'Plain item' }],
  };
  render(<Tile app={billing} result={{ ok: true, widget }} />);
  expect(screen.getByRole('link', { name: 'T-1: Down' })).toBeTruthy();
  expect(screen.getByText('Plain item').tagName).toBe('LI');
  // No link in the widget: the title falls back to the app's own path.
  expect(screen.getByRole('link', { name: 'Urgent' }).getAttribute('href')).toBe('/billing');
});

test('Tile draws items that share a label without mixing them up', () => {
  const widget = { title: 'T', kind: 'list', items: [{ label: 'Same' }, { label: 'Same' }] };
  render(<Tile app={billing} result={{ ok: true, widget }} />);
  expect(screen.getAllByText('Same')).toHaveLength(2);
});

test('Tile shows the widget empty message, or a default one', () => {
  const { rerender } = render(
    <Tile app={billing} result={{ ok: true, widget: { title: 'T', kind: 'list', items: [], empty: 'All clear.' } }} />,
  );
  expect(screen.getByText('All clear.')).toBeTruthy();
  expect(screen.queryByRole('list')).toBeNull();
  rerender(<Tile app={billing} result={{ ok: true, widget: { title: 'T', kind: 'metric-list', items: [] } }} />);
  expect(screen.getByText('Nothing to show.')).toBeTruthy();
});

test('the layout loads the shared portal menu script and nothing team specific', async () => {
  cookies.mockResolvedValue({ get: () => undefined });
  const html = await RootLayout({ children: 'page' });
  const [head, body] = html.props.children;
  expect(head.props.children[1].props).toEqual({ src: BAR_SRC, defer: true });
  expect(BAR_SRC).toMatch(/^\/portal-bar\.js\?v=[0-9a-z]+$/);
  expect(body.props.children.props.children).toBe('page');
  expect(metadata.title).toBe('Company Portal');
});

test('the server renders the theme and mode from the cookies, with defaults for unknown values', async () => {
  const jar = (values) => cookies.mockResolvedValue({ get: (name) => (values[name] ? { value: values[name] } : undefined) });
  jar({ portal_theme: 'quiet', portal_mode: 'dark' });
  let html = await RootLayout({ children: 'page' });
  expect(html.props['data-theme']).toBe('quiet');
  expect(html.props['data-mode']).toBe('dark');
  expect(html.props.children[0].props.children[0].props).toEqual({ rel: 'stylesheet', href: '/portal-theme.css' });
  jar({ portal_theme: 'pink', portal_mode: 'sepia' });
  html = await RootLayout({ children: 'page' });
  expect(html.props['data-theme']).toBe('navy');
  expect(html.props['data-mode']).toBe('system');
});

test('the error page explains the problem and can try again', () => {
  const reset = vi.fn();
  render(<PortalError reset={reset} />);
  expect(screen.getByText('Something went wrong on this page')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(reset).toHaveBeenCalledTimes(1);
});

test('Home with no apps (the empty shell) says so, signed in or not, and asks nobody', async () => {
  loadApps.mockReturnValue([]);
  for (const value of [undefined, TOKEN]) {
    cleanup();
    withCookie(value);
    render(await Home());
    expect(screen.getByText('No apps are set up in this portal yet.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
  }
  expect(accessFor).not.toHaveBeenCalled();
  expect(fetchWidget).not.toHaveBeenCalled();
});
