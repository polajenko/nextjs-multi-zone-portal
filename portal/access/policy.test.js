import { expect, test, vi } from 'vitest';
import { allowedApps } from './policy.js';

const billing = { id: 'billing', roles: ['billing', 'admin'] };
const hr = { id: 'hr', roles: ['hr', 'admin'] };
const open = { id: 'wiki' };
const emptyRoles = { id: 'news', roles: [] };
const support = { id: 'support', roles: ['support', 'admin'] };
const apps = [billing, hr, open, emptyRoles, support];
const NOW = new Date('2026-12-01T12:00:00Z');

function dbWith(grants) {
  const find = vi.fn(() => ({ toArray: async () => grants }));
  return { db: { collection: vi.fn(() => ({ find })) }, find };
}
const ids = async (user, grants = []) => (await allowedApps(user, apps, { db: dbWith(grants).db, now: NOW })).map((a) => a.id);
const user = (sub, roles) => ({ sub, name: sub, roles });

test('apps with no roles are open to every signed-in user; roles open the rest', async () => {
  expect(await ids(user('dave', []))).toEqual(['wiki', 'news']);
  expect(await ids(user('bob', ['billing']))).toEqual(['billing', 'wiki', 'news']);
  expect(await ids(user('alice', ['admin']))).toEqual(['billing', 'hr', 'wiki', 'news', 'support']);
});

test('an active grant in the database opens an app the roles do not', async () => {
  expect(await ids(user('dave', []), [{ userId: 'dave', appId: 'support', active: true }])).toContain('support');
});

test('the database is asked only for this user\'s active grants, in app_access', async () => {
  const { db, find } = dbWith([]);
  await allowedApps(user('dave', []), apps, { db, now: NOW });
  expect(db.collection).toHaveBeenCalledWith('app_access');
  expect(find).toHaveBeenCalledWith({ userId: 'dave', active: true });
});

test('an expired grant, or one with an unreadable expiry, opens nothing', async () => {
  for (const expiresAt of [new Date('2026-12-01T11:59:59Z'), new Date('2026-12-01T12:00:00Z'), 'not a date', {}]) {
    expect(await ids(user('dave', []), [{ userId: 'dave', appId: 'support', active: true, expiresAt }])).not.toContain('support');
  }
});

test('a grant that has not expired yet, or has no expiry, opens the app', async () => {
  for (const expiresAt of [new Date('2026-12-02T00:00:00Z'), '2027-01-01T00:00:00Z', null, undefined]) {
    expect(await ids(user('dave', []), [{ userId: 'dave', appId: 'support', active: true, expiresAt }])).toContain('support');
  }
});

test('a grant for an app not in the registry adds nothing', async () => {
  expect(await ids(user('dave', []), [{ userId: 'dave', appId: 'ghost', active: true }])).toEqual(['wiki', 'news']);
});

test('a database failure is passed on (the caller fails closed)', async () => {
  const db = { collection: () => ({ find: () => ({ toArray: async () => { throw new Error('down'); } }) }) };
  await expect(allowedApps(user('dave', []), apps, { db })).rejects.toThrow('down');
});

test('uses the current time when none is given', async () => {
  const grants = [{ userId: 'dave', appId: 'support', active: true, expiresAt: new Date(Date.now() + 60_000) }];
  expect((await allowedApps(user('dave', []), [support], { db: dbWith(grants).db })).map((a) => a.id)).toEqual(['support']);
});
