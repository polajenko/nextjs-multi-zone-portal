'use client';

import { useEffect, useState } from 'react';
import { BASE_PATH } from '../lib/base.js';

const STATUSES = ['all', 'active', 'on-leave', 'starting'];

// Rendered in the browser: it fetches JSON from this app's own server-side API.
export default function HrPage() {
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('status');
    if (STATUSES.includes(fromUrl)) setStatus(fromUrl);

    fetch(`${BASE_PATH}/api/employees`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setEmployees(body);
      })
      .catch((err) => setError(err.message));
  }, []);

  const needle = search.trim().toLowerCase();
  const shown =
    employees?.filter(
      (e) =>
        (status === 'all' || e.status === status) &&
        (needle === '' || `${e.name} ${e.team}`.toLowerCase().includes(needle)),
    ) ?? [];

  return (
    <>
      <h1>People directory</h1>
      <div className="filters" role="group" aria-label="Filter by status">
        {STATUSES.map((s) => (
          <button key={s} aria-pressed={s === status} onClick={() => setStatus(s)}>
            {s}
          </button>
        ))}
        <input
          type="search"
          placeholder="Search name or team"
          aria-label="Search name or team"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      {!error && employees === null && <p className="muted">Loading people…</p>}
      {employees && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Name</th><th>Team</th><th>Email</th><th>Status</th></tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.email}>
                  <td>{e.name}</td>
                  <td>{e.team}</td>
                  <td>{e.email}</td>
                  <td><span className="badge">{e.status}</span></td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={4} className="muted">Nobody matches.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
