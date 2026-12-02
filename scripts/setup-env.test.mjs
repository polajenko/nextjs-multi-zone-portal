import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { appKey } from '../portal/lib/jwt.js';
import { APPS_WITH_TOKEN_KEYS, DB_USERS, envFileText, main } from './setup-env.mjs';

const parse = (text) =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split('=')),
  );

test('envFileText has every variable compose.yaml and compose.apps.yaml need, each one set', () => {
  const env = parse(envFileText());
  const compose = ['../compose.yaml', '../compose.apps.yaml'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  const needed = [...new Set([...compose.matchAll(/\$\{(\w+):\?/g)].map((m) => m[1]))];
  assert.ok(needed.length >= 8);
  for (const name of needed) assert.match(env[name] ?? '', /^[0-9a-f]{64}$/, name);
  assert.deepEqual(Object.keys(env).sort(), needed.sort());
});

test('envFileText derives each app key from the master secret, and only for apps with a hook', () => {
  const env = parse(envFileText());
  for (const id of APPS_WITH_TOKEN_KEYS) assert.equal(env[`${id.toUpperCase()}_APP_TOKEN_KEY`], appKey(env.AUTH_TOKEN_SECRET, id));
  assert.equal(env.SUPPORT_APP_TOKEN_KEY, undefined);
});

test('envFileText uses a different random value for every secret, and new ones each run', () => {
  let n = 0;
  const env = parse(envFileText(() => `value-${n++}`.padEnd(32, 'x')));
  assert.equal(n, 2 + DB_USERS.length); // master secret, Mongo root, one per database user
  const randoms = [env.AUTH_TOKEN_SECRET, env.MONGO_ROOT_PASSWORD, ...DB_USERS.map((u) => env[`${u.toUpperCase()}_DB_PASSWORD`])];
  assert.equal(new Set(randoms).size, randoms.length);
  assert.notEqual(parse(envFileText()).AUTH_TOKEN_SECRET, parse(envFileText()).AUTH_TOKEN_SECRET);
});

test('main writes a private .env once and never overwrites it', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'setup-env-')), '.env');
  const out = [];
  assert.equal(main({ file, out: (l) => out.push(l) }), 0);
  const first = readFileSync(file, 'utf8');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.match(out[0], /Wrote/);
  assert.equal(main({ file, out: (l) => out.push(l) }), 0);
  assert.equal(readFileSync(file, 'utf8'), first);
  assert.match(out[1], /already exists, left unchanged/);
});

test('main reports any other write failure and returns 1', () => {
  const err = [];
  const write = () => {
    throw Object.assign(new Error('read-only file system'), { code: 'EROFS' });
  };
  assert.equal(main({ file: '/x/.env', write, out: () => {}, err: (l) => err.push(l) }), 1);
  assert.match(err[0], /Could not write \/x\/\.env: read-only file system/);
});

test('run from the command line it leaves an existing .env alone', () => {
  // Runs the real script against the repo; an existing .env is the safe case to exercise.
  const repoEnv = fileURLToPath(new URL('../.env', import.meta.url));
  let created = false;
  try {
    statSync(repoEnv);
  } catch {
    writeFileSync(repoEnv, '# placeholder for the test\n', { mode: 0o600 });
    created = true;
  }
  try {
    const before = readFileSync(repoEnv, 'utf8');
    const printed = execFileSync(process.execPath, [fileURLToPath(new URL('./setup-env.mjs', import.meta.url))], { encoding: 'utf8' });
    assert.match(printed, /already exists/);
    assert.equal(readFileSync(repoEnv, 'utf8'), before);
  } finally {
    // Only a placeholder this test made is removed, even when it fails.
    if (created) rmSync(repoEnv);
  }
});
