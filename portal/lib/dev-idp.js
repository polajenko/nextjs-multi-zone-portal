import fs from 'node:fs';
import path from 'node:path';
import { ISSUER, SESSION_AUDIENCE, secretProblem, sessionKey, signToken } from './jwt.js';

// DEVELOPMENT STAND-IN for a real identity provider (Microsoft Entra ID later).
// It lists made-up users from config/demo-users.json and signs a token for the
// one you pick, with no password. Everything specific to the stand-in lives in
// this file and the /sign-in page; the rest of the portal only sees a verified
// token. See "Swapping in Entra ID" in README.md.
export const TOKEN_TTL_S = 60 * 60;

export function demoUsersFile(env = process.env) {
  return env.DEMO_USERS_FILE ?? path.join(process.cwd(), 'config', 'demo-users.json');
}

const isUser = (u) =>
  u && typeof u === 'object' && typeof u.id === 'string' && /^[a-z0-9-]+$/.test(u.id) &&
  typeof u.name === 'string' && u.name !== '' &&
  Array.isArray(u.roles) && u.roles.every((r) => typeof r === 'string' && r !== '');

// The demo users, or an empty list (logged) when the file is missing or wrong.
export function listDemoUsers({ file = demoUsersFile(), fsImpl = fs, log = console.error } = {}) {
  try {
    const users = JSON.parse(fsImpl.readFileSync(/*turbopackIgnore: true*/ file, 'utf8'));
    if (Array.isArray(users) && users.every(isUser) && new Set(users.map((u) => u.id)).size === users.length) {
      return users;
    }
    log(`Demo users: ${file} must be an array of { id, name, roles } with unique ids.`);
  } catch (err) {
    log(`Demo users: cannot read ${file}:`, err.message);
  }
  return [];
}

// Signs a one-hour session token for a demo user. Returns { token } or { status, error }.
// Refuses (fails closed) when the secret is missing or too short.
export function issueToken(userId, { env = process.env, now = Date.now(), users = listDemoUsers() } = {}) {
  const problem = secretProblem(env.AUTH_TOKEN_SECRET);
  if (problem) return { status: 503, error: `Sign-in is turned off: ${problem}` };
  const user = users.find((u) => u.id === userId);
  if (!user) return { status: 400, error: 'Unknown demo user.' };
  const iat = Math.floor(now / 1000);
  const claims = { sub: user.id, name: user.name, roles: user.roles, iss: ISSUER, aud: SESSION_AUDIENCE, iat, exp: iat + TOKEN_TTL_S };
  return { token: signToken(claims, sessionKey(env.AUTH_TOKEN_SECRET)) };
}
