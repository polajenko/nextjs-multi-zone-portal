import { authProvider } from '../../lib/auth-provider.js';
import { listDemoUsers } from '../../lib/dev-idp.js';
import { secretProblem } from '../../lib/jwt.js';
import { safeNext } from '../../lib/session.js';
import { CARRY_HASH_SCRIPT } from '../../lib/sign-in-script.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Company Portal' };

// DEVELOPMENT STAND-IN for Microsoft Entra ID sign-in: pick a demo user, no
// password. Each button posts to /api/sign-in, which sets the session cookie.
// Shown only when AUTH_PROVIDER=dev; otherwise the page says sign-in is not set up.
export default async function SignIn({ searchParams }) {
  if (authProvider() !== 'dev') {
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
