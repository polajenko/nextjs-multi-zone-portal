'use client';

// Last safety net for the portal's own pages. Team app failures are already
// handled per tile and per page, so this should only appear for a portal bug.
export default function PortalError({ reset }) {
  return (
    <section className="card card-urgent p-4">
      <h1 className="display mb-2 text-2xl text-heading">Something went wrong on this page</h1>
      <p className="mb-3">The other parts of the portal still work. You can try again or use the menu above.</p>
      <button className="min-h-11 rounded-button border border-line bg-surface px-4 text-ink hover:border-brand" type="button" onClick={() => reset()}>Try again</button>
    </section>
  );
}
