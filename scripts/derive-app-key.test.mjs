import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { deriveAppKey, main } from './derive-app-key.mjs';

const SECRET = 'a-test-secret-that-is-at-least-32-chars';

test('deriveAppKey gives HMAC-SHA256(secret, "app-token:" + appId) as hex, different per app', () => {
  const billing = deriveAppKey('billing', SECRET).key;
  assert.equal(billing, createHmac('sha256', SECRET).update('app-token:billing').digest('hex'));
  assert.notEqual(billing, deriveAppKey('hr', SECRET).key);
  assert.notEqual(billing, SECRET);
});

test('deriveAppKey refuses a bad app id or a missing or short secret', () => {
  for (const id of [undefined, '', 'Billing', 'a/b']) assert.match(deriveAppKey(id, SECRET).error, /app id/);
  for (const secret of [undefined, '', 'x'.repeat(31)]) {
    assert.match(deriveAppKey('billing', secret).error, /AUTH_TOKEN_SECRET is missing or shorter than 32/);
  }
});

test('main prints the key and returns 0, or prints the problem and returns 1', () => {
  const out = [];
  const err = [];
  assert.equal(main({ argv: ['hr'], env: { AUTH_TOKEN_SECRET: SECRET }, out: (l) => out.push(l), err: (l) => err.push(l) }), 0);
  assert.deepEqual(out, [deriveAppKey('hr', SECRET).key]);
  assert.equal(main({ argv: [], env: { AUTH_TOKEN_SECRET: SECRET }, out: (l) => out.push(l), err: (l) => err.push(l) }), 1);
  assert.equal(err.length, 1);
});

test('run from the command line it prints the key', () => {
  const script = fileURLToPath(new URL('./derive-app-key.mjs', import.meta.url));
  const printed = execFileSync(process.execPath, [script, 'billing'], { env: { AUTH_TOKEN_SECRET: SECRET }, encoding: 'utf8' });
  assert.equal(printed.trim(), deriveAppKey('billing', SECRET).key);
});

