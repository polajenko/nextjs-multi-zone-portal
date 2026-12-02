#!/usr/bin/env node
// Writes .env at the repo root with fresh random secrets for this machine:
// the portal's master token secret, each app's token key derived from it, the
// Mongo root password and one password per database user. compose.yaml reads
// them from .env, which git ignores, so no secret is ever committed.
//
// Usage: node scripts/setup-env.mjs
// It never overwrites an existing .env. To start over with new secrets, delete
// .env and run `docker compose down -v` (the database users are created only
// on an empty data volume), then run this again and `docker compose up`.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appKey } from '../portal/lib/jwt.js';

// One Mongo user per database (see mongo/init/create-app-users.js).
export const DB_USERS = ['portal', 'billing', 'hr', 'support'];
// Apps with their own token check get their own key. Support has none.
export const APPS_WITH_TOKEN_KEYS = ['billing', 'hr'];

// Hex only, so the values are safe inside a mongodb:// URL and a .env file.
const randomHex = () => randomBytes(32).toString('hex');

// The text of a new .env. `random` is swappable for tests.
export function envFileText(random = randomHex) {
  const secret = random();
  const lines = [
    '# Made by scripts/setup-env.mjs for this machine only. Never commit it.',
    `AUTH_TOKEN_SECRET=${secret}`,
    ...APPS_WITH_TOKEN_KEYS.map((id) => `${id.toUpperCase()}_APP_TOKEN_KEY=${appKey(secret, id)}`),
    `MONGO_ROOT_PASSWORD=${random()}`,
    ...DB_USERS.map((name) => `${name.toUpperCase()}_DB_PASSWORD=${random()}`),
  ];
  return `${lines.join('\n')}\n`;
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function main({ file = path.join(ROOT, '.env'), write = writeFileSync, out = console.log, err = console.error } = {}) {
  try {
    // "wx" fails if the file exists, so a second run can't replace secrets
    // the running database already uses. Readable by this user only.
    write(file, envFileText(), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e?.code === 'EEXIST') {
      out(`${file} already exists, left unchanged.`);
      return 0;
    }
    err(`Could not write ${file}: ${e?.message}`);
    return 1;
  }
  out(`Wrote ${file} with new secrets. Next: docker compose up --build -d`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main();
}
