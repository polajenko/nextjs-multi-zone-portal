import { expect, test } from 'vitest';
import { authorize } from './access.js';

const user = (roles) => ({ sub: 'u', name: 'U', roles });

test('billing and admin roles may use Billing', () => {
  expect(authorize(user(['billing']))).toEqual({ allow: true });
  expect(authorize(user(['admin']))).toEqual({ allow: true });
  expect(authorize(user(['hr', 'billing']))).toEqual({ allow: true });
});

test('anyone else is refused with a reason', () => {
  for (const roles of [[], ['hr'], ['support'], ['Billing'], ['billing-x']]) {
    expect(authorize(user(roles))).toEqual({ allow: false, reason: 'Billing is for people with the billing or admin role.' });
  }
});
