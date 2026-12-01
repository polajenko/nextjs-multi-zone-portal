'use client';

import { useEffect, useState } from 'react';
import { BASE_PATH } from '../lib/base.js';
import { formatDollars } from '../lib/format.js';

const STATUSES = ['all', 'unpaid', 'overdue', 'paid'];

// Rendered in the browser: it fetches JSON from this app's own server-side API.
export default function BillingPage() {
  const [invoices, setInvoices] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('all');

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('status');
    if (STATUSES.includes(fromUrl)) setStatus(fromUrl);

    fetch(`${BASE_PATH}/api/invoices`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setInvoices(body);
      })
      .catch((err) => setError(err.message));
  }, []);

  const shown = invoices?.filter((i) => status === 'all' || i.status === status) ?? [];

  return (
    <>
      <h1>Billing</h1>
      <div className="filters" role="group" aria-label="Filter by status">
        {STATUSES.map((s) => (
          <button key={s} aria-pressed={s === status} onClick={() => setStatus(s)}>
            {s}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {!error && invoices === null && <p className="muted">Loading invoices…</p>}
      {invoices && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Invoice</th><th>Customer</th><th>Amount</th><th>Status</th></tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.number}>
                  <td>{i.number}</td>
                  <td>{i.customer}</td>
                  <td>{formatDollars(i.amount)}</td>
                  <td><span className="badge">{i.status}</span></td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={4} className="muted">No {status} invoices.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
