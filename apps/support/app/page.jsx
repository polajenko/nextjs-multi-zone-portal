'use client';

import { useEffect, useState } from 'react';
import { fetchList } from '../lib/api.js';
import { BASE_PATH } from '../lib/base.js';

// Rendered in the browser: it fetches JSON from this app's own server-side API.
export default function SupportPage() {
  const [tickets, setTickets] = useState(null);
  const [error, setError] = useState(null);
  const [showClosed, setShowClosed] = useState(false);

  useEffect(() => {
    fetchList(`${BASE_PATH}/api/tickets`).then(setTickets, (err) => setError(err.message));
  }, []);

  // Widget links point at a ticket (#T-101). The rows only exist once loaded,
  // so the browser can't jump there by itself.
  useEffect(() => {
    if (tickets && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [tickets]);

  const shown = tickets?.filter((t) => showClosed || t.status === 'open') ?? [];

  return (
    <>
      <h1>Support tickets</h1>
      <div className="filters">
        <button aria-pressed={showClosed} onClick={() => setShowClosed((v) => !v)}>
          {showClosed ? 'Showing closed tickets too' : 'Show closed tickets'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!error && tickets === null && <p className="muted">Loading tickets…</p>}
      {tickets && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Ticket</th><th>Title</th><th>Priority</th><th>Status</th></tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id} id={t.id}>
                  <td>{t.id}</td>
                  <td>{t.title}</td>
                  <td><span className={`badge priority-${t.priority}`}>{t.priority}</span></td>
                  <td>{t.status}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={4} className="muted">No open tickets.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
