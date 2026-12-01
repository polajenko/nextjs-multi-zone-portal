// THIS APP'S ACCESS HOOK (optional). Replace it with your team's own rules.
//
// proxy.js calls it for every request under /billing once the user's token is
// checked. `user` is { sub, name, roles }; `request` is the incoming request.
// Return { allow: true }, or { allow: false, reason } to answer 403 with that
// reason. It may be async (for example to look something up in the database).
//
// Example: people with the billing or admin role may use Billing.
export function authorize(user) {
  if (user.roles.includes('billing') || user.roles.includes('admin')) return { allow: true };
  return { allow: false, reason: 'Billing is for people with the billing or admin role.' };
}
