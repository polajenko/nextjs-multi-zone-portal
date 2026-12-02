import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

// Runs the init script the way mongosh does: a plain script with `db`,
// `process` and `print` in scope.
const file = new URL('./init/create-app-users.js', import.meta.url);
const source = readFileSync(file, 'utf8');

// `existing` lists users already in the database (getUser returns null for others, as mongosh does).
function run(env, existing = []) {
  const users = [];
  const printed = [];
  const db = {
    getSiblingDB: (name) => ({
      getUser: (user) => (existing.includes(user) && user === name ? { user, db: name } : null),
      createUser: (spec) => users.push({ db: name, ...spec }),
    }),
  };
  vm.runInNewContext(source, { db, process: { env }, print: (m) => printed.push(m) }, { filename: file.pathname });
  return { users: JSON.parse(JSON.stringify(users)), printed };
}

test('creates one user per database, with readWrite on its own database only', () => {
  const { users, printed } = run({ PORTAL_DB_PASSWORD: 'p', BILLING_DB_PASSWORD: 'b', HR_DB_PASSWORD: 'h', SUPPORT_DB_PASSWORD: 's' });
  assert.deepEqual(users, [
    { db: 'portal', user: 'portal', pwd: 'p', roles: [{ role: 'readWrite', db: 'portal' }] },
    { db: 'billing', user: 'billing', pwd: 'b', roles: [{ role: 'readWrite', db: 'billing' }] },
    { db: 'hr', user: 'hr', pwd: 'h', roles: [{ role: 'readWrite', db: 'hr' }] },
    { db: 'support', user: 'support', pwd: 's', roles: [{ role: 'readWrite', db: 'support' }] },
  ]);
  assert.deepEqual(printed, []);
});

test('a missing or empty password skips that user with a message, never creates it without one', () => {
  const { users, printed } = run({ BILLING_DB_PASSWORD: 'b', HR_DB_PASSWORD: '' });
  assert.deepEqual(users.map((u) => u.user), ['billing']);
  assert.equal(printed.length, 3);
  assert.match(printed[0], /no PORTAL_DB_PASSWORD, so no "portal" user was created/);
});

test('users that exist are left alone, so running it again on a shell only adds the new ones', () => {
  const all = { PORTAL_DB_PASSWORD: 'p', BILLING_DB_PASSWORD: 'b', HR_DB_PASSWORD: 'h', SUPPORT_DB_PASSWORD: 's' };
  const { users, printed } = run(all, ['portal']);
  assert.deepEqual(users.map((u) => u.user), ['billing', 'hr', 'support']);
  assert.deepEqual(printed, ['create-app-users: "portal" user exists, left as it is.']);
  assert.deepEqual(run(all, ['portal', 'billing', 'hr', 'support']).users, []);
});

test('a user made at the same moment by another run counts as existing; other errors stop the script', () => {
  const printed = [];
  const failWith = (code) => ({
    getSiblingDB: () => ({ getUser: () => null, createUser: () => { throw Object.assign(new Error('x'), { code }); } }),
  });
  vm.runInNewContext(source, { db: failWith(51003), process: { env: { HR_DB_PASSWORD: 'h' } }, print: (m) => printed.push(m) }, { filename: file.pathname });
  assert.ok(printed.includes('create-app-users: "hr" user exists, left as it is.'));
  assert.throws(() => vm.runInNewContext(source, { db: failWith(13), process: { env: { HR_DB_PASSWORD: 'h' } }, print: () => {} }, { filename: file.pathname }), /x/);
});

// The shell (compose.yaml) and the demo add-on (compose.apps.yaml) together.
const compose = ['../compose.yaml', '../compose.apps.yaml'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');

test('the shell gives mongo only the portal password, and has no team app in it', () => {
  const shell = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
  assert.match(shell, /PORTAL_DB_PASSWORD: /);
  assert.doesNotMatch(shell, /\b(billing|hr|support)\b/i);
});

test('the compose files give the mongo container a password for every app database', () => {
  for (const name of ['PORTAL', 'BILLING', 'HR', 'SUPPORT']) assert.match(compose, new RegExp(`${name}_DB_PASSWORD: `));
  assert.match(compose, /\.\/mongo\/init:\/docker-entrypoint-initdb\.d:ro,z/);
});

test('each service connects as its own user, with the password the init script gives that user', () => {
  for (const name of ['portal', 'billing', 'hr', 'support']) {
    // Both the mongo container and the service read the same .env variable.
    const variable = `\\$\\{${name.toUpperCase()}_DB_PASSWORD:\\?[^}]*\\}`;
    assert.match(compose, new RegExp(`${name.toUpperCase()}_DB_PASSWORD: ${variable}`));
    assert.match(compose, new RegExp(`MONGO_URL: mongodb://${name}:${variable}@mongo:27017/\\?authSource=${name}\\n`));
  }
});
