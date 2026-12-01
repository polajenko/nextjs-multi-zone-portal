// Safe to import from browser code: no server-only dependencies.
export function formatDollars(amount) {
  return `$${amount.toLocaleString('en-US')}`;
}
