// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import HrPage from './page.jsx';

const rows = [
  { email: 'ada@x.com', name: 'Ada Lovelace', team: 'Engineering', status: 'active' },
  { email: 'alan@x.com', name: 'Alan Turing', team: 'Research', status: 'on-leave' },
  { email: 'tim@x.com', name: 'Tim Berners-Lee', team: 'Research', status: 'starting' },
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

test('loads people from the HR API in the browser and shows them', async () => {
  const fetchMock = stubFetch(200, rows);
  render(<HrPage />);
  expect(screen.getByText('Loading people…')).toBeTruthy();
  expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledWith('/hr/api/employees');
  expect(screen.getAllByRole('row')).toHaveLength(4);
});

test('a status button filters the directory', async () => {
  stubFetch(200, rows);
  render(<HrPage />);
  await screen.findByText('Ada Lovelace');
  fireEvent.click(screen.getByRole('button', { name: 'on-leave' }));
  expect(screen.getByText('Alan Turing')).toBeTruthy();
  expect(screen.queryByText('Ada Lovelace')).toBeNull();
});

test('search matches name or team, ignoring case and spaces', async () => {
  stubFetch(200, rows);
  render(<HrPage />);
  await screen.findByText('Ada Lovelace');
  const box = screen.getByRole('searchbox', { name: 'Search name or team' });
  fireEvent.change(box, { target: { value: '  RESEARCH ' } });
  expect(screen.getByText('Alan Turing')).toBeTruthy();
  expect(screen.getByText('Tim Berners-Lee')).toBeTruthy();
  expect(screen.queryByText('Ada Lovelace')).toBeNull();
  fireEvent.change(box, { target: { value: 'nobody' } });
  expect(screen.getByText('Nobody matches.')).toBeTruthy();
});

test('starts on the status named in a link', async () => {
  window.history.replaceState(null, '', '/hr?status=starting');
  stubFetch(200, rows);
  render(<HrPage />);
  expect(await screen.findByText('Tim Berners-Lee')).toBeTruthy();
  expect(screen.queryByText('Ada Lovelace')).toBeNull();
});

test('ignores a status in the link that it does not know', async () => {
  window.history.replaceState(null, '', '/hr?status=fired');
  stubFetch(200, rows);
  render(<HrPage />);
  expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
});

test('shows the API error message when the server cannot reach Mongo', async () => {
  stubFetch(503, { error: 'Could not reach the database. Try again in a moment.' });
  render(<HrPage />);
  expect(await screen.findByText(/Could not reach the database/)).toBeTruthy();
});

test('explains a plain-text error page from the server instead of failing to parse it', async () => {
  stubFetch(502, 'Internal Server Error');
  render(<HrPage />);
  expect(await screen.findByText('The server answered with an error (HTTP 502).')).toBeTruthy();
});
