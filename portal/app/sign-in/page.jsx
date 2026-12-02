import { authProvider } from '../../lib/auth-provider.js';
import { listDemoUsers } from '../../lib/dev-idp.js';
import { ldapConfig } from '../../lib/ldap-idp.js';
import { secretProblem } from '../../lib/jwt.js';
import { safeNext } from '../../lib/session.js';
import { CARRY_HASH_SCRIPT } from '../../lib/sign-in-script.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Company Portal' };

// The sign-in page, by AUTH_PROVIDER:
//   dev:  DEVELOPMENT STAND-IN for Microsoft Entra ID sign-in: pick a demo
//         user, no password. Each button posts to /api/sign-in.
//   ldap: a username and password form that posts to /api/sign-in.
//   open: demo mode: says no sign-in is needed, with a link on to `next`.
//   none: says sign-in is not set up.
// Either form keeps `next`, so the user returns where they were going.
export default async function SignIn({ searchParams }) {
  const provider = authProvider();
  if (provider === 'none') {
    return (
      <>
        <h1 className="display mb-4 text-4xl text-heading">Sign in</h1>
        <p>Sign-in is not set up on this portal yet.</p>
      </>
    );
  }
  const params = await searchParams;
  const next = safeNext(typeof params?.next === 'string' ? params.next : '/');
  const problem = secretProblem(process.env.AUTH_TOKEN_SECRET);
  if (provider === 'open') {
    return (
      <>
        <h1 className="display mb-4 text-4xl text-heading">Sign in</h1>
        <p className="mb-4">This portal is in demo mode: there is no sign-in, everyone gets in as Guest.</p>
        {problem ? (
          <p className="mb-4 text-brand-text">The demo is turned off: {problem}</p>
        ) : (
          <a className="text-brand-text underline" href={next}>Continue</a>
        )}
      </>
    );
  }
  if (provider === 'ldap') return <LdapForm next={next} problem={problem ?? ldapConfig().problem} />;
  const users = listDemoUsers();
  return (
    <>
      <h1 className="display mb-4 text-4xl text-heading">Sign in</h1>
      <p className="mb-4 rounded-card border border-brand-text bg-surface px-3 py-2">
        Development stand-in. This is not real sign-in: anyone can pick any user below. It will be replaced by Microsoft Entra ID.
      </p>
      {problem && <p className="mb-4 text-brand-text">Sign-in is turned off: {problem}</p>}
      {!problem && users.length === 0 && <p className="mb-4 text-brand-text">No demo users are set up (DEMO_USERS_FILE).</p>}
      {!problem && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {users.map((user) => (
            <li key={user.id}>
              <form method="post" action="/api/sign-in">
                <input type="hidden" name="user" value={user.id} />
                <input type="hidden" name="next" value={next} />
                <button className="min-h-11 rounded-button border border-line bg-surface px-4 text-ink hover:border-brand" type="submit">Sign in as {user.name}</button>{' '}
                <span className="text-muted">{user.roles.length ? `roles: ${user.roles.join(', ')}` : 'no roles'}</span>
              </form>
            </li>
          ))}
        </ul>
      )}
      <script dangerouslySetInnerHTML={{ __html: CARRY_HASH_SCRIPT }} />
    </>
  );
}

const field = 'min-h-11 w-full rounded-button border border-line bg-surface px-3 text-ink';

function LdapForm({ next, problem }) {
  return (
    <>
      <h1 className="display mb-4 text-4xl text-heading">Sign in</h1>
      {problem ? (
        <p className="mb-4 text-brand-text">Sign-in is turned off: {problem}</p>
      ) : (
        <form method="post" action="/api/sign-in" className="grid max-w-sm gap-3">
          <label className="grid gap-1">
            Username
            <input className={field} name="username" autoComplete="username" autoCapitalize="none" spellCheck="false" required />
          </label>
          <label className="grid gap-1">
            Password
            <input className={field} name="password" type="password" autoComplete="current-password" required />
          </label>
          <input type="hidden" name="next" value={next} />
          <button className="min-h-11 rounded-button border border-line bg-surface px-4 text-ink hover:border-brand" type="submit">Sign in</button>
        </form>
      )}
      <script dangerouslySetInnerHTML={{ __html: CARRY_HASH_SCRIPT }} />
    </>
  );
}
