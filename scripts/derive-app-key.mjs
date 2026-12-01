#!/usr/bin/env node
// Prints the token key for one team app, derived from the portal's master
// secret. Give that app only this key (as APP_TOKEN_KEY): it can check tokens
// the portal makes for it, but can't sign a portal session or a token for
// another app. The derivation lives in portal/lib/jwt.js; this only calls it.
//
// Usage: AUTH_TOKEN_SECRET=... node scripts/derive-app-key.mjs <appId>
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appKey, secretProblem } from '../portal/lib/jwt.js';

// Returns { key } or { error } in plain words.
export function deriveAppKey(appId, secret) {
  if (typeof appId !== 'string' || !/^[a-z0-9-]+$/.test(appId)) {
    return { error: 'Give the app id from portal/config/apps.json, e.g. "billing".' };
  }
  const problem = secretProblem(secret);
  if (problem) return { error: problem };
  return { key: appKey(secret, appId) };
}

export function main({ argv = process.argv.slice(2), env = process.env, out = console.log, err = console.error } = {}) {
  const result = deriveAppKey(argv[0], env.AUTH_TOKEN_SECRET);
  if (result.error) {
    err(result.error);
    return 1;
  }
  out(result.key);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main();
}
