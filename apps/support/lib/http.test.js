import assert from 'node:assert/strict';
import { test } from 'vitest';
import { jsonOrError } from './http.js';

test('jsonOrError returns the loaded data as JSON with status 200', async () => {
  const res = await jsonOrError(async () => [{ a: 1 }]);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [{ a: 1 }]);
});

test('jsonOrError hides the real error behind a 503 and logs it', async () => {
  const logged = [];
  const res = await jsonOrError(
    async () => {
      throw new Error('secret connection string in here');
    },
    (...args) => logged.push(args),
  );
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.match(body.error, /Could not reach the database/);
  assert.doesNotMatch(body.error, /secret/);
  assert.equal(logged.length, 1);
});
