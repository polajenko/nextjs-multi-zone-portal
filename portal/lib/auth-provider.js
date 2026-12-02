// Which sign-in the portal offers, chosen with AUTH_PROVIDER:
//   none (the default) - nobody can sign in. The empty shell ships like this.
//   dev                - the development stand-in in lib/dev-idp.js: pick a
//                        demo user, no password. Only for the demo apps.
//   ldap               - a username and password checked against a company
//                        directory (lib/ldap-idp.js, LDAP_* settings).
//   open               - DEMO MODE, no sign-in at all: every visitor is the
//                        guest user, with the roles in OPEN_MODE_ROLES
//                        (default admin). Only for showing the demo apps.
//                        Never on anything with real data.
// Another provider (Microsoft Entra ID) is added as another value here.
// Anything unknown counts as "none", so a typo never opens sign-in.
export const PROVIDERS = ['none', 'dev', 'ldap', 'open'];

export function authProvider(env = process.env, log = console.error) {
  const value = env.AUTH_PROVIDER || 'none';
  if (PROVIDERS.includes(value)) return value;
  log(`AUTH_PROVIDER "${value}" is not one of ${PROVIDERS.join(', ')}, so nobody can sign in.`);
  return 'none';
}

// The visitor in open mode. OPEN_MODE_ROLES is a comma-separated list; unset
// means admin, so the guest can open every app.
export function guestUser(env = process.env) {
  const roles = (env.OPEN_MODE_ROLES ?? 'admin').split(',').map((r) => r.trim()).filter((r) => r !== '');
  return { sub: 'guest', name: 'Guest', roles };
}

// Logged once when the portal starts (instrumentation.js).
export function warnIfOpen(env = process.env, log = console.warn) {
  if (authProvider(env, () => {}) !== 'open') return false;
  log(`WARNING: AUTH_PROVIDER=open (demo mode). Nobody signs in: anyone who can reach this portal gets in as "Guest" with roles: ${guestUser(env).roles.join(', ') || 'none'}. Never use it with real data.`);
  return true;
}
