import { expect, test } from 'vitest';
import { MAX_KEYS, MAX_PER_ADDRESS, MAX_PER_USERNAME, TOO_MANY, WINDOW_MS, clientAddress, createLimiter, signInLimits } from './rate-limit.js';

test('a key gets `max` attempts in its window, then none until the window ends', () => {
  const limiter = createLimiter({ max: 3, windowMs: 1000 });
  expect([1, 2, 3, 4].map(() => limiter.take('a', 0))).toEqual([true, true, true, false]);
  expect(limiter.take('a', 999)).toBe(false);
  expect(limiter.take('b', 999)).toBe(true); // another key has its own count
  expect(limiter.take('a', 1000)).toBe(true); // a new window
});

test('a successful attempt gives its slot back, so only failures count', () => {
  const limiter = createLimiter({ max: 2 });
  for (let i = 0; i < 10; i += 1) {
    expect(limiter.take('a', 0)).toBe(true);
    limiter.succeeded('a');
  }
  limiter.succeeded('a');
  limiter.succeeded('never-seen'); // nothing to give back
  expect([limiter.take('a', 0), limiter.take('a', 0), limiter.take('a', 0)]).toEqual([true, true, false]);
});

test('when full, keys whose window has ended go first, so a locked key is kept', () => {
  const limiter = createLimiter({ max: 1, windowMs: 100, maxKeys: 2 });
  limiter.take('old', 0);
  limiter.take('locked', 50);
  expect(limiter.take('locked', 60)).toBe(false);
  limiter.take('new', 120); // "old" has ended, so it is the one dropped
  expect(limiter.size()).toBe(2);
  expect(limiter.take('locked', 130)).toBe(false);
});

test('memory stays bounded: when full, the oldest key that is not locked is dropped', () => {
  const limiter = createLimiter({ max: 2, maxKeys: 2 });
  limiter.take('locked', 0);
  limiter.take('locked', 0);
  limiter.take('b', 0);
  expect(limiter.take('c', 0)).toBe(true); // "b" goes, not the older but locked key
  expect(limiter.size()).toBe(2);
  expect(limiter.take('locked', 0)).toBe(false);
  expect(limiter.take('b', 0)).toBe(true); // "b" starts again
});

test('a flood of new keys never unlocks a locked one: when every key is locked, new keys are refused', () => {
  const limiter = createLimiter({ max: 1, maxKeys: 2 });
  expect(limiter.take('victim', 0)).toBe(true);
  expect(limiter.take('junk1', 0)).toBe(true);
  for (let i = 2; i < 50; i += 1) expect(limiter.take(`junk${i}`, 0)).toBe(false);
  expect(limiter.take('victim', 0)).toBe(false);
  expect(limiter.size()).toBe(2);
});

test('the client address is the last X-Forwarded-For entry, the one the nearest proxy added', () => {
  const at = (xff) => clientAddress(new Request('http://x/', { headers: xff === undefined ? {} : { 'x-forwarded-for': xff } }));
  expect(at('203.0.113.9')).toBe('203.0.113.9');
  expect(at('1.2.3.4, 10.0.0.7')).toBe('10.0.0.7');
  expect(at('1.2.3.4,')).toBeNull();
  expect(at(undefined)).toBeNull();
});

test('LDAP_ADDRESS_LIMIT=false turns the per-address limit off (no address)', () => {
  const request = new Request('http://x/', { headers: { 'x-forwarded-for': '203.0.113.9' } });
  expect(clientAddress(request, { LDAP_ADDRESS_LIMIT: ' FALSE ' })).toBeNull();
  for (const LDAP_ADDRESS_LIMIT of [undefined, '', 'true', 'no']) expect(clientAddress(request, { LDAP_ADDRESS_LIMIT })).toBe('203.0.113.9');
});

test('the sign-in limits are 5 per username and 30 per address in 15 minutes', () => {
  expect([MAX_PER_USERNAME, MAX_PER_ADDRESS, WINDOW_MS, MAX_KEYS]).toEqual([5, 30, 900000, 100000]);
  expect(TOO_MANY).toBe('Too many sign-in attempts. Try again in a few minutes.');
  expect(signInLimits.username.take('x')).toBe(true);
  expect(signInLimits.address.take('y')).toBe(true);
});
