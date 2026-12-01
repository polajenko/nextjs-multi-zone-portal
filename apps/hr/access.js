import { BASE_PATH } from './lib/base.js';

// THIS APP'S ACCESS HOOK (optional). Replace it with your team's own rules.
//
// proxy.js calls it for every request under /hr once the user's token is
// checked. `user` is { sub, name, roles }; `request` is the incoming request.
// Return { allow: true }, or { allow: false, reason } to answer 403 with that
// reason. It may be async (for example to look something up in the database).
//
// Example: people with the hr or admin role may use People, and only admins
// may call the admin API (/hr/api/admin).
const ADMIN_ONLY = '/api/admin';

// The path inside this app, without /hr (Next usually removes it already).
function pathInApp(pathname) {
  return pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`) ? pathname.slice(BASE_PATH.length) || '/' : pathname;
}

export function authorize(user, request) {
  const path = pathInApp(request.nextUrl.pathname);
  if (path === ADMIN_ONLY || path.startsWith(`${ADMIN_ONLY}/`)) {
    return user.roles.includes('admin') ? { allow: true } : { allow: false, reason: 'Only admins may use the admin API.' };
  }
  if (user.roles.includes('hr') || user.roles.includes('admin')) return { allow: true };
  return { allow: false, reason: 'People is for people with the hr or admin role.' };
}
