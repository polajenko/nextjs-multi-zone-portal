// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('../lib/registry.js', async (importOriginal) => ({ ...(await importOriginal()), loadApps: vi.fn() }));
vi.mock('../lib/widgets.js', async (importOriginal) => ({ ...(await importOriginal()), fetchWidget: vi.fn() }));

const { loadApps } = await import('../lib/registry.js');
const { fetchWidget } = await import('../lib/widgets.js');
const { default: Home, WidgetTile, dynamic } = await import('./page.jsx');
const { default: Tile } = await import('./Tile.jsx');
const { default: RootLayout, metadata } = await import('./layout.jsx');
const { default: PortalError } = await import('./error.jsx');
const { BAR_SRC } = await import('../lib/portal-bar.js');

const billing = { id: 'billing', name: 'Billing', path: '/billing', origin: 'http://billing:3000' };
const hr = { id: 'hr', name: 'People', path: '/hr', origin: 'http://hr:3000' };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test('Home draws one tile slot per registered app, each in its own Suspense', () => {
  loadApps.mockReturnValue([billing, hr]);
  const tree = Home();
  const tiles = tree.props.children[2].props.children;
  expect(tiles).toHaveLength(2);
  expect(tiles.every((t) => t.type === Suspense)).toBe(true);
  expect(tiles.map((t) => t.props.children.props.app.id)).toEqual(['billing', 'hr']);
  render(tiles[0].props.fallback);
  expect(screen.getByText('Loading…')).toBeTruthy();
  expect(dynamic).toBe('force-dynamic');
});

test('Home with no registered apps draws no tiles', () => {
  loadApps.mockReturnValue([]);
  expect(Home().props.children[2].props.children).toEqual([]);
});

test('WidgetTile fetches the app widget from its internal address', async () => {
  fetchWidget.mockResolvedValue({ ok: false, error: 'x' });
  const el = await WidgetTile({ app: billing });
  expect(fetchWidget).toHaveBeenCalledWith('http://billing:3000/billing/api/widget');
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

test('the layout loads the shared portal menu script and nothing team specific', () => {
  const html = RootLayout({ children: 'page' });
  const [head, body] = html.props.children;
  expect(head.props.children.props).toEqual({ src: BAR_SRC, defer: true });
  expect(BAR_SRC).toMatch(/^\/portal-bar\.js\?v=[0-9a-z]+$/);
  expect(body.props.children.props.children).toBe('page');
  expect(metadata.title).toBe('Company Portal');
});

test('the error page explains the problem and can try again', () => {
  const reset = vi.fn();
  render(<PortalError reset={reset} />);
  expect(screen.getByText('Something went wrong on this page')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(reset).toHaveBeenCalledTimes(1);
});
