// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import SupportPage from './page.js';

const rows = [
  { id: 'T-1', title: 'Login broken', priority: 'urgent', status: 'open' },
  { id: 'T-2', title: 'Typo on invoice', priority: 'normal', status: 'closed' },
];

function stubFetch(status, body) {
  const fetchMock = vi.fn(async () => ({ ok: status < 300, status, json: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('loads tickets from the support API in the browser and hides closed ones', async () => {
  const fetchMock = stubFetch(200, rows);
  render(<SupportPage />);
  expect(screen.getByText('Loading tickets…')).toBeTruthy();
  expect(await screen.findByText('Login broken')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledWith('/support/api/tickets');
  expect(screen.queryByText('Typo on invoice')).toBeNull();
  expect(screen.getByText('urgent').className).toBe('badge priority-urgent');
});

test('the toggle shows and hides closed tickets', async () => {
  stubFetch(200, rows);
  render(<SupportPage />);
  await screen.findByText('Login broken');
  fireEvent.click(screen.getByRole('button', { name: 'Show closed tickets' }));
  expect(screen.getByText('Typo on invoice')).toBeTruthy();
  const toggle = screen.getByRole('button', { name: 'Showing closed tickets too' });
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(toggle);
  expect(screen.queryByText('Typo on invoice')).toBeNull();
});

test('each row has the ticket id as its anchor, so widget links jump to it', async () => {
  stubFetch(200, rows);
  render(<SupportPage />);
  const cell = await screen.findByText('Login broken');
  expect(cell.closest('tr').id).toBe('T-1');
});

test('says so when there are no open tickets', async () => {
  stubFetch(200, [rows[1]]);
  render(<SupportPage />);
  expect(await screen.findByText('No open tickets.')).toBeTruthy();
});

test('shows the API error message when the server cannot reach Mongo', async () => {
  stubFetch(503, { error: 'Could not reach the database. Try again in a moment.' });
  render(<SupportPage />);
  expect(await screen.findByText(/Could not reach the database/)).toBeTruthy();
});

test('falls back to the HTTP status when the error has no message', async () => {
  stubFetch(500, {});
  render(<SupportPage />);
  expect(await screen.findByText('HTTP 500')).toBeTruthy();
});
