import { InvalidCredentialsError } from 'ldapts';
import { expect, test, vi } from 'vitest';
import {
  MIN_WRONG_MS, UNAVAILABLE, WRONG, connectClient, escapeFilter, fillFilter, ldapConfig, ldapSignIn, normalizeDn,
  parseRoleMap, passwordOk, rolesFor, usernameOk, values, withoutUsername,
} from './ldap-idp.js';

const ROLE_MAP = JSON.stringify({
  'cn=portal-admins,ou=groups,dc=example,dc=org': ['admin'],
  'cn=billing,ou=groups,dc=example,dc=org': ['billing'],
});
const ENV = {
  LDAP_URL: 'ldaps://ldap.example.org',
  LDAP_BIND_DN: 'cn=portal-reader,dc=example,dc=org',
  LDAP_BIND_PASSWORD: 'service-secret',
  LDAP_USER_BASE: 'ou=people,dc=example,dc=org',
  LDAP_ROLE_MAP: ROLE_MAP,
};
const ALICE = {
  dn: 'uid=alice,ou=people,dc=example,dc=org',
  uid: 'alice',
  cn: 'Alice Example',
  memberOf: ['CN=Portal-Admins, OU=Groups, DC=Example, DC=Org', 'cn=unmapped,ou=groups,dc=example,dc=org'],
};

// A stand-in for the ldapts Client. `entries` answers the user search,
// `groups` the group search; `userBind` decides the user's bind.
function fakeDirectory({ entries = [ALICE], groups = [], userBind = () => {}, serviceBind = () => {}, search, unbind } = {}) {
  const calls = [];
  const client = {
    startTLS: vi.fn(async (options) => calls.push(['startTLS', options])),
    bind: vi.fn(async (dn, password) => {
      calls.push(['bind', dn, password]);
      if (dn === ENV.LDAP_BIND_DN) return serviceBind();
      return userBind(dn, password);
    }),
    search: vi.fn(async (base, options) => {
      calls.push(['search', base, options]);
      if (search) return search(base, options);
      return { searchEntries: base === ENV.LDAP_USER_BASE ? entries : groups };
    }),
    unbind: vi.fn(unbind ?? (async () => calls.push(['unbind']))),
  };
  return { client, calls, connect: vi.fn(() => client) };
}

const signIn = (username, password, dir, options = {}) =>
  ldapSignIn(username, password, { env: ENV, connect: dir.connect, log: vi.fn(), minWrongMs: 0, ...options });

test('escapeFilter escapes the five RFC 4515 characters and nothing else', () => {
  expect(escapeFilter('alice')).toBe('alice');
  expect(escapeFilter('*)(uid=*')).toBe('\\2a\\29\\28uid=\\2a');
  expect(escapeFilter('a\\b')).toBe('a\\5cb');
  expect(escapeFilter('a\u0000b')).toBe('a\\00b');
  expect(escapeFilter('Zoë O\'Neil')).toBe('Zoë O\'Neil');
});

test('fillFilter fills every placeholder, and "$&" in a value stays literal', () => {
  expect(fillFilter('(|(uid={username})(mail={username}))', 'username', 'a*')).toBe('(|(uid=a\\2a)(mail=a\\2a))');
  expect(fillFilter('(uid={username})', 'username', '$&$\'$`')).toBe('(uid=$&$\'$`)');
  expect(fillFilter('(member={dn})', 'dn', 'cn=a\\, b (x),dc=org')).toBe('(member=cn=a\\5c, b \\28x\\29,dc=org)');
});

test('usernameOk refuses empty, too long, control characters and non-strings', () => {
  expect(usernameOk('alice')).toBe(true);
  expect(usernameOk('a'.repeat(128))).toBe(true);
  for (const bad of ['', 'a'.repeat(129), 'ali\nce', 'a\u0000', 'a\u007f', 'a\tb', 'a\u0085', 'a\u009f', 'a\u2028', 'a\u2029', undefined, null, 3, {}]) expect(usernameOk(bad)).toBe(false);
  expect(usernameOk('zoë.o\'neil@corp')).toBe(true);
});

test('passwordOk refuses an empty or blank password, a huge one, and non-strings', () => {
  expect(passwordOk('pw')).toBe(true);
  expect(passwordOk(' pw ')).toBe(true);
  for (const bad of ['', ' ', '\t\n ', 'x'.repeat(1025), undefined, null, {}]) expect(passwordOk(bad)).toBe(false);
});

test('normalizeDn ignores case and spaces around separators', () => {
  expect(normalizeDn(' CN=Billing , OU=Groups,DC=Example ')).toBe('cn=billing,ou=groups,dc=example');
  expect(normalizeDn('cn=a+uid=b')).toBe('cn=a+uid=b');
});

test('parseRoleMap reads group DN to roles, merging DNs that differ only in case or spacing', () => {
  const map = parseRoleMap(JSON.stringify({ 'cn=A,dc=x': ['a'], 'cn=a, dc=x': ['b'], 'cn=c,dc=x': [] }));
  expect([...map]).toEqual([['cn=a,dc=x', ['a', 'b']], ['cn=c,dc=x', []]]);
  expect(parseRoleMap('{}').size).toBe(0);
  for (const bad of ['{', '[]', 'null', '"x"', '{"cn=a":"admin"}', '{"cn=a":[""]}', '{"cn=a":[1]}', '{" ":["a"]}']) expect(parseRoleMap(bad)).toBeNull();
});

test('ldapConfig reads a full ldaps:// setup with the defaults', () => {
  const { config, problem } = ldapConfig(ENV);
  expect(problem).toBeUndefined();
  expect(config).toMatchObject({
    url: 'ldaps://ldap.example.org', secure: true, startTls: false, insecure: false,
    userFilter: '(uid={username})', idAttribute: 'uid', nameAttribute: 'cn', groupBase: null, groupFilter: '(member={dn})',
  });
  expect(config.tls).toEqual({ rejectUnauthorized: true, minVersion: 'TLSv1.2', host: 'ldap.example.org', servername: 'ldap.example.org' });
  expect(config.roleMap.get('cn=billing,ou=groups,dc=example,dc=org')).toEqual(['billing']);
});

test('ldapConfig takes the AD-style settings, a group search and a CA file', () => {
  const readFile = vi.fn(() => 'CA PEM');
  const { config } = ldapConfig({
    ...ENV, LDAP_URL: 'ldap://dc1.corp.example:389', LDAP_START_TLS: 'TRUE', LDAP_USER_FILTER: '(sAMAccountName={username})',
    LDAP_ID_ATTRIBUTE: 'sAMAccountName', LDAP_NAME_ATTRIBUTE: 'displayName', LDAP_GROUP_BASE: 'ou=groups,dc=corp',
    LDAP_GROUP_FILTER: '(&(objectClass=group)(member={dn}))', LDAP_CA_FILE: '/ca.pem',
  }, { readFile });
  expect(readFile).toHaveBeenCalledWith('/ca.pem', 'utf8');
  expect(config).toMatchObject({ secure: false, startTls: true, insecure: false, idAttribute: 'sAMAccountName', nameAttribute: 'displayName', groupBase: 'ou=groups,dc=corp' });
  expect(config.tls).toMatchObject({ rejectUnauthorized: true, ca: 'CA PEM', servername: 'dc1.corp.example' });
});

test('ldapConfig leaves out servername for an IP address, but keeps the host for the certificate check', () => {
  expect(ldapConfig({ ...ENV, LDAP_URL: 'ldaps://10.0.0.5' }).config.tls).toEqual({ rejectUnauthorized: true, minVersion: 'TLSv1.2', host: '10.0.0.5' });
  expect(ldapConfig({ ...ENV, LDAP_URL: 'ldaps://[::1]:636' }).config.tls.host).toBe('::1');
});

test('ldapConfig allows plain ldap:// only with LDAP_ALLOW_INSECURE=true', () => {
  expect(ldapConfig({ ...ENV, LDAP_URL: 'ldap://ldap' }).problem).toMatch(/plain ldap:\/\/.*Use ldaps:\/\/, or set LDAP_START_TLS=true/);
  expect(ldapConfig({ ...ENV, LDAP_URL: 'ldap://ldap', LDAP_ALLOW_INSECURE: 'false' }).problem).toMatch(/plain ldap/);
  expect(ldapConfig({ ...ENV, LDAP_URL: 'ldap://ldap', LDAP_ALLOW_INSECURE: 'true' }).config).toMatchObject({ insecure: true, secure: false, startTls: false });
  // The flag never weakens ldaps:// or StartTLS.
  expect(ldapConfig({ ...ENV, LDAP_ALLOW_INSECURE: 'true' }).config).toMatchObject({ insecure: false, secure: true });
});

test('ldapConfig refuses each missing or invalid setting with a plain message and no values', () => {
  for (const name of ['LDAP_URL', 'LDAP_BIND_DN', 'LDAP_BIND_PASSWORD', 'LDAP_USER_BASE', 'LDAP_ROLE_MAP']) {
    expect(ldapConfig({ ...ENV, [name]: undefined }).problem).toBe(`${name} is not set.`);
    expect(ldapConfig({ ...ENV, [name]: '  ' }).problem).toBe(`${name} is not set.`);
  }
  const cases = [
    [{ LDAP_URL: 'not a url' }, /LDAP_URL is not a valid/],
    [{ LDAP_URL: 'https://ldap.example.org' }, /LDAP_URL is not a valid/],
    [{ LDAP_URL: 'ldaps://' }, /LDAP_URL is not a valid/],
    [{ LDAP_START_TLS: 'yes' }, /LDAP_START_TLS must be true or false/],
    [{ LDAP_ALLOW_INSECURE: '1' }, /LDAP_ALLOW_INSECURE must be true or false/],
    [{ LDAP_START_TLS: 'true' }, /ldaps:\/\/ is already encrypted/],
    [{ LDAP_USER_FILTER: '(uid=alice)' }, /LDAP_USER_FILTER must be/],
    [{ LDAP_USER_FILTER: '(uid={username}' }, /LDAP_USER_FILTER must be/],
    [{ LDAP_GROUP_BASE: 'ou=g', LDAP_GROUP_FILTER: '(member=x)' }, /LDAP_GROUP_FILTER must be/],
    [{ LDAP_GROUP_BASE: 'ou=g', LDAP_GROUP_FILTER: 'member={dn})(' }, /LDAP_GROUP_FILTER must be/],
    [{ LDAP_ROLE_MAP: '["admin"]' }, /LDAP_ROLE_MAP must be JSON/],
  ];
  for (const [change, why] of cases) {
    const { problem } = ldapConfig({ ...ENV, ...change });
    expect(problem).toMatch(why);
    expect(problem).not.toContain('service-secret');
  }
  // A group filter is only checked when a group search is set up.
  expect(ldapConfig({ ...ENV, LDAP_GROUP_FILTER: 'nonsense' }).problem).toBeUndefined();
  expect(ldapConfig({ ...ENV, LDAP_CA_FILE: '/no/such/ca.pem' }).problem).toBe('LDAP_CA_FILE cannot be read.');
});

test('connectClient gives ldaps:// its TLS options with time limits, and holds them back for StartTLS', () => {
  const secure = connectClient(ldapConfig(ENV).config);
  expect(secure.clientOptions).toMatchObject({ url: ENV.LDAP_URL, connectTimeout: 5000, timeout: 5000, tlsOptions: { rejectUnauthorized: true } });
  expect(secure.secure).toBe(true);
  const startTls = connectClient(ldapConfig({ ...ENV, LDAP_URL: 'ldap://ldap', LDAP_START_TLS: 'true' }).config);
  expect(startTls.clientOptions.tlsOptions).toBeUndefined();
  expect(startTls.secure).toBe(false);
});

test('with StartTLS the client may open one plain connection only, so a silent reconnect cannot skip TLS', () => {
  const connect = vi.fn(() => 'socket');
  const client = connectClient(ldapConfig({ ...ENV, LDAP_URL: 'ldap://ldap:389', LDAP_START_TLS: 'true' }).config, { connect });
  const open = client.clientOptions.createConnection;
  expect(open(389, 'ldap')).toBe('socket');
  expect(() => open(389, 'ldap')).toThrow('refused to reconnect without StartTLS');
  expect(connect).toHaveBeenCalledTimes(1);
  expect(connectClient(ldapConfig(ENV).config).clientOptions.createConnection).toBeUndefined();
  // By default it opens a real TCP connection (closed again here).
  const real = connectClient(ldapConfig({ ...ENV, LDAP_URL: 'ldap://127.0.0.1:1', LDAP_START_TLS: 'true' }).config);
  const socket = real.clientOptions.createConnection(1, '127.0.0.1');
  socket.on('error', () => {});
  socket.destroy();
});

test('every "wrong" answer takes the same minimum time, whether or not the user exists', async () => {
  const wrongPassword = () => { throw new InvalidCredentialsError('Invalid Credentials'); };
  for (const [username, password, dir] of [
    ['nobody', 'pw', fakeDirectory({ entries: [] })],
    ['alice', 'bad', fakeDirectory({ userBind: wrongPassword })],
    ['alice', '', fakeDirectory()],
  ]) {
    const started = Date.now();
    expect(await signIn(username, password, dir, { minWrongMs: 60 })).toEqual({ status: 401, error: WRONG });
    expect(Date.now() - started).toBeGreaterThanOrEqual(55);
  }
  // A good sign-in and a "not working" answer are not held back.
  const started = Date.now();
  expect((await signIn('alice', 'pw', fakeDirectory(), { minWrongMs: 5000 })).user.sub).toBe('alice');
  expect((await signIn('alice', 'pw', fakeDirectory(), { minWrongMs: 5000, env: { ...ENV, LDAP_URL: '' } })).status).toBe(503);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(MIN_WRONG_MS).toBe(500);
});

test('a log line drops the user\'s DN once it is known', async () => {
  const log = vi.fn();
  const dir = fakeDirectory({ entries: [{ dn: 'cn=Alice Smith,ou=people', uid: 'a1' }], userBind: () => { throw new Error('locked: cn=Alice Smith,ou=people'); } });
  await signIn('a1', 'pw', dir, { log });
  expect(log).toHaveBeenCalledWith('LDAP sign-in could not finish (user bind): locked: <username>');
});

test('withoutUsername takes the username out of a message in any case and in its escaped form', () => {
  expect(withoutUsername('no Alice, ALICE or alice here', 'alice')).toBe('no <username>, <username> or <username> here');
  expect(withoutUsername('filter (uid=a\\2ab) for a*b', 'a*b')).toBe('filter (uid=<username>) for <username>');
  expect(withoutUsername('timed out', 'bob')).toBe('timed out');
});

test('values reads an attribute in any case, as a list of non-empty strings', () => {
  const entry = { dn: 'x', UID: 'a', memberOf: ['g1', 'g2'], blob: Buffer.from('x'), empty: [], blank: '' };
  expect(values(entry, 'uid')).toEqual(['a']);
  expect(values(entry, 'memberof')).toEqual(['g1', 'g2']);
  expect(values(entry, 'blob')).toEqual([]);
  expect(values(entry, 'empty')).toEqual([]);
  expect(values(entry, 'blank')).toEqual([]);
  expect(values(entry, 'missing')).toEqual([]);
});

test('rolesFor maps groups to roles, sorted, without repeats; unmapped groups give nothing', () => {
  const map = parseRoleMap(JSON.stringify({ 'cn=a': ['x', 'admin'], 'cn=b': ['admin'] }));
  expect(rolesFor(['CN=A', 'cn = b', 'cn=other'], map)).toEqual(['admin', 'x']);
  expect(rolesFor([], map)).toEqual([]);
});

test('a good sign-in searches with the service account, binds as the user and maps memberOf to roles', async () => {
  const dir = fakeDirectory();
  expect(await signIn('alice', 'alice-pw', dir)).toEqual({ user: { sub: 'alice', name: 'Alice Example', roles: ['admin'] } });
  expect(dir.calls).toEqual([
    ['bind', ENV.LDAP_BIND_DN, 'service-secret'],
    ['search', ENV.LDAP_USER_BASE, { scope: 'sub', filter: '(uid=alice)', attributes: ['uid', 'cn', 'memberOf'], sizeLimit: 2, timeLimit: 5 }],
    ['bind', ALICE.dn, 'alice-pw'],
    ['unbind'],
  ]);
});

test('sub is the id attribute, not the DN, and the name falls back to it', async () => {
  const dir = fakeDirectory({ entries: [{ dn: 'cn=Bob Smith,ou=people', uid: 'bob' }] });
  expect(await signIn('bob', 'pw', dir)).toEqual({ user: { sub: 'bob', name: 'bob', roles: [] } });
});

test('with a group search, groups come from LDAP_GROUP_BASE with the DN escaped in the filter', async () => {
  const entry = { dn: 'uid=o\\2c(x),ou=people', uid: 'o' };
  const dir = fakeDirectory({ entries: [entry], groups: [{ dn: 'cn=billing,ou=groups,dc=example,dc=org' }] });
  const env = { ...ENV, LDAP_GROUP_BASE: 'ou=groups,dc=example,dc=org' };
  expect(await signIn('o', 'pw', dir, { env })).toEqual({ user: { sub: 'o', name: 'o', roles: ['billing'] } });
  expect(dir.calls[1][2].attributes).toEqual(['uid', 'cn']);
  expect(dir.calls[2]).toEqual(['search', 'ou=groups,dc=example,dc=org', { scope: 'sub', filter: '(member=uid=o\\5c2c\\28x\\29,ou=people)', attributes: ['1.1'], timeLimit: 5 }]);
  // The groups are read before the user's bind, while the service account is bound.
  expect(dir.calls.map((c) => c[0])).toEqual(['bind', 'search', 'search', 'bind', 'unbind']);
});

test('a user in no mapped group signs in with no roles', async () => {
  const dir = fakeDirectory({ entries: [{ ...ALICE, memberOf: 'cn=unmapped,dc=x' }] });
  expect((await signIn('alice', 'pw', dir)).user.roles).toEqual([]);
});

test('StartTLS runs first, with certificate checks on', async () => {
  const dir = fakeDirectory();
  const env = { ...ENV, LDAP_URL: 'ldap://ldap.example.org', LDAP_START_TLS: 'true' };
  await signIn('alice', 'pw', dir, { env });
  expect(dir.calls[0]).toEqual(['startTLS', { rejectUnauthorized: true, minVersion: 'TLSv1.2', host: 'ldap.example.org', servername: 'ldap.example.org' }]);
  expect(dir.calls[1][0]).toBe('bind');
});

test('a failed StartTLS stops the sign-in: nothing is sent in plain text', async () => {
  const dir = fakeDirectory();
  dir.client.startTLS.mockRejectedValueOnce(new Error('self-signed certificate'));
  const log = vi.fn();
  const env = { ...ENV, LDAP_URL: 'ldap://ldap.example.org', LDAP_START_TLS: 'true' };
  expect(await signIn('alice', 'pw', dir, { env, log })).toEqual({ status: 503, error: UNAVAILABLE });
  expect(dir.client.bind).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith('LDAP sign-in could not finish (StartTLS): self-signed certificate');
});

test('an empty or blank password is refused before anything is sent to the directory', async () => {
  for (const password of ['', ' ', '\t', undefined, null]) {
    const dir = fakeDirectory();
    expect(await signIn('alice', password, dir)).toEqual({ status: 401, error: WRONG });
    expect(dir.connect).not.toHaveBeenCalled();
  }
});

test('an odd username is refused before anything is sent to the directory', async () => {
  for (const username of ['', 'a'.repeat(129), 'alice\u0000', 'al\nice', undefined, null]) {
    const dir = fakeDirectory();
    expect(await signIn(username, 'pw', dir)).toEqual({ status: 401, error: WRONG });
    expect(dir.connect).not.toHaveBeenCalled();
  }
});

test('an injection attempt is searched for literally and finds nobody', async () => {
  const dir = fakeDirectory({ search: (base, { filter }) => ({ searchEntries: filter === '(uid=*)' ? [ALICE] : [] }) });
  expect(await signIn('*', 'pw', dir)).toEqual({ status: 401, error: WRONG });
  expect(dir.calls[1][2].filter).toBe('(uid=\\2a)');
  expect(await signIn('*)(uid=*', 'pw', dir)).toEqual({ status: 401, error: WRONG });
  expect(dir.calls.at(-2)[2].filter).toBe('(uid=\\2a\\29\\28uid=\\2a)');
  expect(dir.client.bind.mock.calls.every(([dn]) => dn === ENV.LDAP_BIND_DN)).toBe(true);
});

test('zero matches, two matches, and a wrong password all give the same answer', async () => {
  const twin = { ...ALICE, dn: 'uid=alice,ou=other,dc=example,dc=org' };
  const wrongPassword = () => {
    throw new InvalidCredentialsError('Invalid Credentials');
  };
  const answers = [
    await signIn('nobody', 'pw', fakeDirectory({ entries: [] })),
    await signIn('alice', 'pw', fakeDirectory({ entries: [ALICE, twin] })),
    await signIn('alice', 'bad', fakeDirectory({ userBind: wrongPassword })),
  ];
  for (const answer of answers) expect(answer).toEqual({ status: 401, error: WRONG });
});

test('two matches never try a password', async () => {
  const dir = fakeDirectory({ entries: [ALICE, { ...ALICE, dn: 'uid=alice,ou=x' }] });
  await signIn('alice', 'pw', dir);
  expect(dir.client.bind).toHaveBeenCalledTimes(1);
  expect(dir.client.unbind).toHaveBeenCalled();
});

test('an entry without exactly one id value is refused, and the log names the attribute only', async () => {
  for (const entry of [{ dn: 'uid=a', cn: 'A' }, { dn: 'uid=a', uid: ['a', 'b'] }]) {
    const log = vi.fn();
    expect(await signIn('alice', 'pw', fakeDirectory({ entries: [entry] }), { log })).toEqual({ status: 401, error: WRONG });
    expect(log).toHaveBeenCalledWith('LDAP sign-in refused: the matching entry has no single uid value.');
  }
});

test('a directory error during the user\'s bind is "not working", logged without the username', async () => {
  const log = vi.fn();
  const dir = fakeDirectory({ userBind: () => { throw new Error('busy while checking alice'); } });
  expect(await signIn('alice', 'pw', dir, { log })).toEqual({ status: 503, error: UNAVAILABLE });
  expect(log).toHaveBeenCalledWith('LDAP sign-in could not finish (user bind): busy while checking <username>');
});

test('a failing service account is "not working", even when the directory says invalid credentials', async () => {
  const log = vi.fn();
  const dir = fakeDirectory({ serviceBind: () => { throw new InvalidCredentialsError('Invalid Credentials'); } });
  expect(await signIn('alice', 'pw', dir, { log })).toEqual({ status: 503, error: UNAVAILABLE });
  expect(log.mock.calls[0][0]).toMatch(/^LDAP sign-in could not finish \(service account bind\)/);
  expect(dir.client.search).not.toHaveBeenCalled();
});

test('a failing group search is "not working"; something thrown that is not an Error is logged too', async () => {
  const log = vi.fn();
  const dir = fakeDirectory({ search: (base) => { if (base === 'ou=g') throw 'boom'; return { searchEntries: [ALICE] }; } });
  expect(await signIn('alice', 'pw', dir, { log, env: { ...ENV, LDAP_GROUP_BASE: 'ou=g' } })).toEqual({ status: 503, error: UNAVAILABLE });
  expect(log).toHaveBeenCalledWith('LDAP sign-in could not finish (group search): boom');
});

test('a directory that stops answering times out, and the connection is still closed', async () => {
  const log = vi.fn();
  const dir = fakeDirectory({ search: () => new Promise(() => {}) });
  expect(await signIn('alice', 'pw', dir, { log, deadlineMs: 20 })).toEqual({ status: 503, error: UNAVAILABLE });
  expect(log).toHaveBeenCalledWith('LDAP sign-in could not finish (user search): the sign-in took longer than 20 ms');
  expect(dir.client.unbind).toHaveBeenCalled();
});

test('closing never holds the answer up: a failing or hanging unbind is ignored', async () => {
  const failing = fakeDirectory({ unbind: async () => { throw new Error('gone'); } });
  expect((await signIn('alice', 'pw', failing)).user.sub).toBe('alice');
  const throwing = fakeDirectory({ unbind: () => { throw new Error('gone'); } });
  expect((await signIn('alice', 'pw', throwing)).user.sub).toBe('alice');
  const hanging = fakeDirectory({ unbind: () => new Promise(() => {}) });
  const started = Date.now();
  expect((await signIn('alice', 'pw', hanging)).user.sub).toBe('alice');
  expect(Date.now() - started).toBeLessThan(1500);
});

test('a client that cannot even be made is "not working"', async () => {
  const log = vi.fn();
  const connect = () => { throw new Error('bad url'); };
  expect(await ldapSignIn('alice', 'pw', { env: ENV, connect, log, minWrongMs: 0 })).toEqual({ status: 503, error: UNAVAILABLE });
  expect(log).toHaveBeenCalledWith('LDAP sign-in could not finish (connect): bad url');
});

test('a missing or bad setting turns sign-in off without contacting the directory', async () => {
  const log = vi.fn();
  const dir = fakeDirectory();
  const result = await signIn('alice', 'pw', dir, { log, env: { ...ENV, LDAP_URL: 'ldap://ldap' } });
  expect(result).toEqual({ status: 503, error: expect.stringMatching(/^Sign-in is turned off: LDAP_URL is plain ldap:\/\//) });
  expect(dir.connect).not.toHaveBeenCalled();
  expect(log.mock.calls[0][0]).toMatch(/^LDAP sign-in is turned off: /);
});

test('LDAP_CA_FILE is read through the given reader', async () => {
  const readFile = vi.fn(() => 'PEM');
  const dir = fakeDirectory();
  await signIn('alice', 'pw', dir, { readFile, env: { ...ENV, LDAP_CA_FILE: '/ca' } });
  expect(dir.connect.mock.calls[0][0].tls.ca).toBe('PEM');
});

test('plain ldap:// with LDAP_ALLOW_INSECURE=true works, and warns once per address', async () => {
  const log = vi.fn();
  const warnedUrls = new Set();
  const env = { ...ENV, LDAP_URL: 'ldap://ldap', LDAP_ALLOW_INSECURE: 'true' };
  for (let i = 0; i < 2; i += 1) expect((await signIn('alice', 'pw', fakeDirectory(), { env, log, warnedUrls })).user.sub).toBe('alice');
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0][0]).toMatch(/^WARNING: LDAP_ALLOW_INSECURE=true\. Passwords go to the directory unencrypted/);
});

test('by default it uses process.env and the real client, which fails cleanly when nothing answers', async () => {
  vi.stubEnv('LDAP_URL', 'ldap://127.0.0.1:1');
  vi.stubEnv('LDAP_ALLOW_INSECURE', 'true');
  for (const name of ['LDAP_BIND_DN', 'LDAP_BIND_PASSWORD', 'LDAP_USER_BASE', 'LDAP_ROLE_MAP']) vi.stubEnv(name, ENV[name]);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(await ldapSignIn('alice', 'pw')).toEqual({ status: 503, error: UNAVAILABLE });
    expect(errors.mock.calls.at(-1)[0]).toMatch(/^LDAP sign-in could not finish \(service account bind\): .*ECONNREFUSED/);
  } finally {
    errors.mockRestore();
    vi.unstubAllEnvs();
  }
});
