import fs from 'node:fs';
import net from 'node:net';
import { Client, FilterParser, InvalidCredentialsError } from 'ldapts';

// LDAP SIGN-IN (AUTH_PROVIDER=ldap): a username and password checked against a
// company directory (OpenLDAP or Active Directory). It finds the user with a
// service account, then binds as that user with their password. The result is
// { sub, name, roles }, which the sign-in route turns into the same session
// token the rest of the portal already uses. Settings come only from LDAP_*
// environment variables; see "LDAP sign-in" in README.md.

// The answers a person sees. The wrong-credentials one is the same whatever
// went wrong (no such user, two matches, a bad password), so it never says
// which part was wrong.
export const WRONG = 'The username or password is wrong.';
export const UNAVAILABLE = 'Sign-in is not working right now. Try again in a few minutes.';

export const TIMEOUT_MS = 5000; // to connect, and for each LDAP operation
export const DEADLINE_MS = 10000; // for the whole sign-in, including the StartTLS handshake
export const MAX_USERNAME = 128;
// Every "wrong" answer takes at least this long, so the time taken doesn't
// tell an unknown username (answered after the search) from a wrong password
// (answered after a bind).
export const MIN_WRONG_MS = 500;
export const MAX_PASSWORD = 1024;

const CONTROL = /[\p{Cc}\u2028\u2029]/u; // C0 and C1 controls, DEL, line and paragraph separators

// Escapes a value for an LDAP search filter (RFC 4515), so a username like
// "*)(uid=*" is searched for literally and can't change the filter.
export function escapeFilter(value) {
  return value.replace(/[\\*()\u0000]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

// Puts an escaped value into every {name} in a filter. A function replacer, so
// "$&" and the like in the value stay literal.
export function fillFilter(template, name, value) {
  const escaped = escapeFilter(value);
  return template.replaceAll(`{${name}}`, () => escaped);
}

// A username we are willing to search for: a non-empty string, not too long,
// with no control characters.
export function usernameOk(username) {
  return typeof username === 'string' && username.length > 0 && username.length <= MAX_USERNAME && !CONTROL.test(username);
}

// Many servers treat a bind with an empty password as an anonymous bind and
// say it worked, so an empty or blank password is refused before any bind.
export function passwordOk(password) {
  return typeof password === 'string' && password.trim() !== '' && password.length <= MAX_PASSWORD;
}

// Group DNs are compared ignoring case and spaces around "," "=" and "+".
export function normalizeDn(dn) {
  return dn.trim().toLowerCase().replace(/\s*([,=+])\s*/g, '$1');
}

const flag = (env, name) => {
  const value = (env[name] ?? '').trim().toLowerCase();
  if (value === '' || value === 'false') return false;
  if (value === 'true') return true;
  return null;
};

const filterOk = (filter) => {
  try {
    FilterParser.parseString(filter);
    return true;
  } catch {
    return false;
  }
};

const isRoleList = (roles) => Array.isArray(roles) && roles.every((r) => typeof r === 'string' && r !== '');

// LDAP_ROLE_MAP, JSON: { "<group DN>": ["role", ...] }. Returns a Map of
// normalized DN to roles, or null when it is not that shape.
export function parseRoleMap(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const map = new Map();
  for (const [dn, roles] of Object.entries(value)) {
    if (dn.trim() === '' || !isRoleList(roles)) return null;
    const key = normalizeDn(dn);
    map.set(key, [...(map.get(key) ?? []), ...roles]);
  }
  return map;
}

// Reads and checks the LDAP_* settings. Returns { config } or { problem }, a
// plain sentence naming the setting to fix (never a value). The bind password
// is checked for presence only.
export function ldapConfig(env = process.env, { readFile = fs.readFileSync } = {}) {
  const fail = (problem) => ({ problem });
  for (const name of ['LDAP_URL', 'LDAP_BIND_DN', 'LDAP_BIND_PASSWORD', 'LDAP_USER_BASE', 'LDAP_ROLE_MAP']) {
    if (!env[name] || env[name].trim() === '') return fail(`${name} is not set.`);
  }
  let url;
  try {
    url = new URL(env.LDAP_URL);
  } catch {
    return fail('LDAP_URL is not a valid ldaps:// or ldap:// address.');
  }
  if ((url.protocol !== 'ldaps:' && url.protocol !== 'ldap:') || !url.hostname) {
    return fail('LDAP_URL is not a valid ldaps:// or ldap:// address.');
  }
  const startTls = flag(env, 'LDAP_START_TLS');
  const allowInsecure = flag(env, 'LDAP_ALLOW_INSECURE');
  if (startTls === null) return fail('LDAP_START_TLS must be true or false.');
  if (allowInsecure === null) return fail('LDAP_ALLOW_INSECURE must be true or false.');
  if (url.protocol === 'ldaps:' && startTls) return fail('LDAP_START_TLS is for ldap:// addresses; ldaps:// is already encrypted.');
  const insecure = url.protocol === 'ldap:' && !startTls;
  if (insecure && !allowInsecure) {
    return fail('LDAP_URL is plain ldap://, which sends passwords unencrypted. Use ldaps://, or set LDAP_START_TLS=true.');
  }

  const userFilter = env.LDAP_USER_FILTER || '(uid={username})';
  if (!userFilter.includes('{username}') || !filterOk(fillFilter(userFilter, 'username', 'x'))) {
    return fail('LDAP_USER_FILTER must be a valid LDAP filter with {username} in it, like (uid={username}).');
  }
  const groupBase = env.LDAP_GROUP_BASE || null;
  const groupFilter = env.LDAP_GROUP_FILTER || '(member={dn})';
  if (groupBase && (!groupFilter.includes('{dn}') || !filterOk(fillFilter(groupFilter, 'dn', 'x')))) {
    return fail('LDAP_GROUP_FILTER must be a valid LDAP filter with {dn} in it, like (member={dn}).');
  }
  const roleMap = parseRoleMap(env.LDAP_ROLE_MAP);
  if (!roleMap) return fail('LDAP_ROLE_MAP must be JSON like {"cn=billing,ou=groups,dc=example,dc=org": ["billing"]}.');

  let ca;
  if (env.LDAP_CA_FILE) {
    try {
      ca = readFile(/*turbopackIgnore: true*/ env.LDAP_CA_FILE, 'utf8');
    } catch {
      return fail('LDAP_CA_FILE cannot be read.');
    }
  }
  // Certificates are always checked, against LDAP_CA_FILE when given and the
  // system's trusted list otherwise. rejectUnauthorized is set on purpose, so
  // NODE_TLS_REJECT_UNAUTHORIZED=0 can't turn the check off.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const tls = { rejectUnauthorized: true, minVersion: 'TLSv1.2', host, ...(net.isIP(host) ? {} : { servername: host }), ...(ca && { ca }) };
  return {
    config: {
      url: env.LDAP_URL,
      secure: url.protocol === 'ldaps:',
      startTls,
      insecure,
      tls,
      bindDn: env.LDAP_BIND_DN,
      bindPassword: env.LDAP_BIND_PASSWORD,
      userBase: env.LDAP_USER_BASE,
      userFilter,
      idAttribute: env.LDAP_ID_ATTRIBUTE || 'uid',
      nameAttribute: env.LDAP_NAME_ATTRIBUTE || 'cn',
      groupBase,
      groupFilter,
      roleMap,
    },
  };
}

// The real client. ldaps:// gets the TLS options when connecting; ldap:// with
// StartTLS gets them in startTLS (given here, ldapts would connect with TLS).
// With StartTLS the client may open one connection only: ldapts reconnects by
// itself when it thinks a connection dropped, and that new connection would
// not be encrypted, so a second one is refused.
export function connectClient(config, { connect = net.connect } = {}) {
  let opened = false;
  const once = (port, host) => {
    if (opened) throw new Error('refused to reconnect without StartTLS');
    opened = true;
    return connect(port, host);
  };
  return new Client({
    url: config.url,
    connectTimeout: TIMEOUT_MS,
    timeout: TIMEOUT_MS,
    ...(config.secure && { tlsOptions: config.tls }),
    ...(config.startTls && { createConnection: once }),
  });
}

// An error message with the username taken out, in any case and also in its
// escaped form, and the user's DN once known, so a log line never names who
// tried to sign in. (A very short username may blank out unrelated letters.)
export function withoutUsername(text, username, dn) {
  let out = text;
  for (const form of new Set([username, escapeFilter(username), ...(dn ? [dn] : [])])) {
    out = out.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), '<username>');
  }
  return out;
}

// An attribute's values as a list of strings, whatever case the server used
// for its name. Binary values (Buffers) are left out.
export function values(entry, attribute) {
  const key = Object.keys(entry).find((k) => k.toLowerCase() === attribute.toLowerCase());
  const raw = key === undefined ? [] : entry[key];
  return (Array.isArray(raw) ? raw : [raw]).filter((v) => typeof v === 'string' && v !== '');
}

// The roles for a list of group DNs, from the role map, sorted and without repeats.
export function rolesFor(groups, roleMap) {
  const roles = new Set();
  for (const dn of groups) for (const role of roleMap.get(normalizeDn(dn)) ?? []) roles.add(role);
  return [...roles].sort();
}

class Refused extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the sign-in took longer than ${ms} ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

const warned = new Set();

// Checks a username and password against the directory. Returns
// { user: { sub, name, roles } } or { status, error }. Never throws, and never
// puts the username or password in a message or a log line.
export async function ldapSignIn(username, password, { minWrongMs = MIN_WRONG_MS, ...options } = {}) {
  const started = Date.now();
  const result = await check(username, password, options);
  if (result.status === 401) await sleep(Math.max(0, started + minWrongMs - Date.now()));
  return result;
}

async function check(username, password, { env = process.env, connect = connectClient, log = console.error, readFile, warnedUrls = warned, deadlineMs = DEADLINE_MS }) {
  const { config, problem } = ldapConfig(env, readFile ? { readFile } : undefined);
  if (problem) {
    log(`LDAP sign-in is turned off: ${problem}`);
    return { status: 503, error: `Sign-in is turned off: ${problem}` };
  }
  if (config.insecure && !warnedUrls.has(config.url)) {
    warnedUrls.add(config.url);
    log('WARNING: LDAP_ALLOW_INSECURE=true. Passwords go to the directory unencrypted over ldap://. Use this only for a local test.');
  }
  if (!usernameOk(username) || !passwordOk(password)) return { status: 401, error: WRONG };

  let client;
  let dn;
  let stage = 'connect';
  const run = async () => {
    client = connect(config);
    if (config.startTls) {
      stage = 'StartTLS';
      await client.startTLS({ ...config.tls });
    }
    stage = 'service account bind';
    await client.bind(config.bindDn, config.bindPassword);
    stage = 'user search';
    const attributes = [config.idAttribute, config.nameAttribute, ...(config.groupBase ? [] : ['memberOf'])];
    const filter = fillFilter(config.userFilter, 'username', username);
    // sizeLimit 2 is enough to tell "one" from "more than one".
    const { searchEntries } = await client.search(config.userBase, { scope: 'sub', filter, attributes, sizeLimit: 2, timeLimit: TIMEOUT_MS / 1000 });
    if (searchEntries.length !== 1) throw new Refused();
    const [entry] = searchEntries;
    dn = entry.dn;
    const ids = values(entry, config.idAttribute);
    if (ids.length !== 1) {
      log(`LDAP sign-in refused: the matching entry has no single ${config.idAttribute} value.`);
      throw new Refused();
    }
    let groups;
    if (config.groupBase) {
      stage = 'group search';
      const found = await client.search(config.groupBase, { scope: 'sub', filter: fillFilter(config.groupFilter, 'dn', entry.dn), attributes: ['1.1'], timeLimit: TIMEOUT_MS / 1000 });
      groups = found.searchEntries.map((g) => g.dn);
    } else {
      groups = values(entry, 'memberOf');
    }
    stage = 'user bind';
    try {
      await client.bind(entry.dn, password);
    } catch (err) {
      if (err instanceof InvalidCredentialsError) throw new Refused();
      throw err;
    }
    return { sub: ids[0], name: values(entry, config.nameAttribute)[0] ?? ids[0], roles: rolesFor(groups, config.roleMap) };
  };

  try {
    return { user: await withDeadline(run(), deadlineMs) };
  } catch (err) {
    if (err instanceof Refused) return { status: 401, error: WRONG };
    const reason = withoutUsername(String(err?.message ?? err), username, dn);
    log(`LDAP sign-in could not finish (${stage}): ${reason}`);
    return { status: 503, error: UNAVAILABLE };
  } finally {
    // unbind also closes the connection; it is bounded so a dead server can't hold the request.
    if (client) await Promise.race([Promise.resolve().then(() => client.unbind()).catch(() => {}), sleep(1000)]);
  }
}
