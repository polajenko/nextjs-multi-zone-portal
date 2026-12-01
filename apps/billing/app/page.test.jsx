// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import BillingPage from './page.jsx';

const rows = [
  { number: 'INV-1', customer: 'Acme', amount: 1200, status: 'unpaid' },
  { number: 'INV-2', customer: 'Globex', amount: 50, status: 'paid' },
  { number: 'INV-3', customer: 'Initech', amount: 75, status: 'overdue' },
];

function stubFetch(status, body) {
  // A real Response, so the page sees exactly what fetch() would give it.
  const fetchMock = vi.fn(async () =>
    typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

test('loads invoices from the billing API in the browser and shows them', async () => {
  const fetchMock = stubFetch(200, rows);
  render(<BillingPage />);
  expect(screen.getByText('Loading invoices…')).toBeTruthy();
  expect(await screen.findByText('INV-1')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledWith('/billing/api/invoices');
  expect(screen.getByText('$1,200')).toBeTruthy();
  expect(screen.getAllByRole('row')).toHaveLength(4); // header + 3 invoices
});

test('a status button filters the table', async () => {
  stubFetch(200, rows);
  render(<BillingPage />);
  await screen.findByText('INV-1');
  fireEvent.click(screen.getByRole('button', { name: 'paid' }));
  expect(screen.queryByText('INV-1')).toBeNull();
  expect(screen.getByText('INV-2')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'paid' }).getAttribute('aria-pressed')).toBe('true');
});

test('starts on the status named in a link (for example from a widget)', async () => {
  window.history.replaceState(null, '', '/billing?status=overdue');
  stubFetch(200, rows);
  render(<BillingPage />);
  expect(await screen.findByText('INV-3')).toBeTruthy();
  expect(screen.queryByText('INV-1')).toBeNull();
});

test('ignores a status in the link that it does not know', async () => {
  window.history.replaceState(null, '', '/billing?status=bogus');
  stubFetch(200, rows);
  render(<BillingPage />);
  expect(await screen.findByText('INV-1')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'all' }).getAttribute('aria-pressed')).toBe('true');
});

test('says so when no invoices match the filter', async () => {
  stubFetch(200, [rows[0]]);
  render(<BillingPage />);
  await screen.findByText('INV-1');
  fireEvent.click(screen.getByRole('button', { name: 'paid' }));
  expect(screen.getByText('No paid invoices.')).toBeTruthy();
});

test('shows the API error message when the server cannot reach Mongo', async () => {
  stubFetch(503, { error: 'Could not reach the database. Try again in a moment.' });
  render(<BillingPage />);
  expect(await screen.findByText('Could not reach the database. Try again in a moment.')).toBeTruthy();
  expect(screen.queryByText('Loading invoices…')).toBeNull();
});

test('explains a plain-text error page from the server instead of failing to parse it', async () => {
  stubFetch(500, 'Internal Server Error');
  render(<BillingPage />);
  expect(await screen.findByText('The server answered with an error (HTTP 500).')).toBeTruthy();
});
