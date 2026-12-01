import { NextRequest } from 'next/server';
import { expect, test } from 'vitest';
import { authorize } from './access.js';

const user = (roles) => ({ sub: 'u', name: 'U', roles });
// As at run time: Next knows the basePath, so pathname leaves out /hr.
const at = (path) => new NextRequest(`http://localhost/hr${path}`, { nextConfig: { basePath: '/hr' } });
// Also safe if a request ever arrives with /hr still in the pathname.
const raw = (path) => new NextRequest(`http://localhost${path}`);

test('hr and admin roles may use the app', () => {
  expect(authorize(user(['hr']), at(''))).toEqual({ allow: true });
  expect(authorize(user(['admin']), at('/api/employees'))).toEqual({ allow: true });
});

test('anyone else is refused with a reason', () => {
  for (const roles of [[], ['billing'], ['HR']]) {
    expect(authorize(user(roles), at('/api/employees'))).toEqual({ allow: false, reason: 'People is for people with the hr or admin role.' });
  }
});

test('only admins may call the admin API, with or without /hr in the path', () => {
  for (const request of [at('/api/admin'), at('/api/admin/x'), raw('/hr/api/admin')]) {
    expect(authorize(user(['admin']), request)).toEqual({ allow: true });
    expect(authorize(user(['hr']), request)).toEqual({ allow: false, reason: 'Only admins may use the admin API.' });
  }
});

test('paths that only start like the admin API are ordinary paths', () => {
  expect(authorize(user(['hr']), at('/api/administrators'))).toEqual({ allow: true });
  expect(authorize(user(['hr']), raw('/hr'))).toEqual({ allow: true });
  expect(authorize(user(['hr']), raw('/hrx/api/admin'))).toEqual({ allow: true });
});
