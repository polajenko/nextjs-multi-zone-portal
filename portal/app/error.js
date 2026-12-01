'use client';

// Last safety net for the portal's own pages. Team app failures are already
// handled per tile and per page, so this should only appear for a portal bug.
export default function PortalError({ reset }) {
  return (
    <section className="tile">
      <h1>Something went wrong on this page</h1>
      <p>The other parts of the portal still work. You can try again or use the menu above.</p>
      <button type="button" onClick={() => reset()}>Try again</button>
    </section>
  );
}
