// Which sign-in the portal offers, chosen with AUTH_PROVIDER:
//   none (the default) - nobody can sign in. The empty shell ships like this.
//   dev                - the development stand-in in lib/dev-idp.js: pick a
//                        demo user, no password. Only for the demo apps.
// A real provider (LDAP, Microsoft Entra ID) is added as another value here.
// Anything unknown counts as "none", so a typo never opens sign-in.
export const PROVIDERS = ['none', 'dev'];

export function authProvider(env = process.env, log = console.error) {
  const value = env.AUTH_PROVIDER || 'none';
  if (PROVIDERS.includes(value)) return value;
  log(`AUTH_PROVIDER "${value}" is not one of ${PROVIDERS.join(', ')}, so nobody can sign in.`);
  return 'none';
}
