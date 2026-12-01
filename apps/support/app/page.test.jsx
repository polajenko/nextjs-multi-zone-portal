// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import SupportPage from './page.jsx';

const rows = [
  { id: 'T-1', title: 'Login broken', priority: 'urgent', status: 'open' },
  { id: 'T-2', title: 'Typo on invoice', priority: 'normal', status: 'closed' },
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

test('explains a plain-text error page from the server instead of failing to parse it', async () => {
  stubFetch(500, 'Internal Server Error');
  render(<SupportPage />);
  expect(await screen.findByText('The server answered with an error (HTTP 500).')).toBeTruthy();
});

test('scrolls to the ticket named in the link once the rows have loaded', async () => {
  window.history.replaceState(null, '', '/support#T-1');
  const scrolled = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = scrolled;
  try {
    stubFetch(200, rows);
    render(<SupportPage />);
    await screen.findByText('Login broken');
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0].id).toBe('T-1');
  } finally {
    delete window.HTMLElement.prototype.scrollIntoView;
    window.history.replaceState(null, '', '/');
  }
});

test('does not scroll when the link names no ticket', async () => {
  const scrolled = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = scrolled;
  try {
    stubFetch(200, rows);
    render(<SupportPage />);
    await screen.findByText('Login broken');
    expect(scrolled).not.toHaveBeenCalled();
  } finally {
    delete window.HTMLElement.prototype.scrollIntoView;
  }
});
