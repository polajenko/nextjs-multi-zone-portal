import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { DEMO_LABEL, NEEDS, main, objects, parseEnv } from './k8s-objects.mjs';

const ENV = {
  AUTH_TOKEN_SECRET: 'master', MONGO_ROOT_PASSWORD: 'root', PORTAL_DB_PASSWORD: 'p', BILLING_DB_PASSWORD: 'b',
  HR_DB_PASSWORD: 'h', SUPPORT_DB_PASSWORD: 's', BILLING_APP_TOKEN_KEY: 'bk', HR_APP_TOKEN_KEY: 'hk',
};
const read = (file) => `<${file}>`;
const byName = (list) => Object.fromEntries(list.map((o) => [o.metadata.name, o]));

test('parseEnv reads KEY=value lines and skips comments and blank lines', () => {
  assert.deepEqual(parseEnv('# made by setup\nA=1\n\n  B_2=x=y  \nlower=no\n'), { A: '1', B_2: 'x=y' });
});

test('shell: the portal and Mongo Secrets, and the Mongo user script, with nothing of the demo', () => {
  const o = byName(objects('shell', ENV, read));
  assert.deepEqual(Object.keys(o), ['portal-secrets', 'mongo-secrets', 'mongo-init']);
  assert.deepEqual(o['portal-secrets'].stringData, { AUTH_TOKEN_SECRET: 'master', MONGO_URL: 'mongodb://portal:p@mongo:27017/?authSource=portal' });
  assert.deepEqual(o['mongo-secrets'].stringData, { MONGO_INITDB_ROOT_PASSWORD: 'root', PORTAL_DB_PASSWORD: 'p' });
  assert.deepEqual(o['mongo-init'].data, { 'create-app-users.js': '<mongo/init/create-app-users.js>' });
  assert.ok(Object.values(o).every((x) => !x.metadata.labels));
  assert.doesNotMatch(JSON.stringify(o['portal-secrets']) + JSON.stringify(o['mongo-secrets']), /billing|hr|support|bk|hk/);
});

test('shell: LDAP_BIND_PASSWORD goes into portal-secrets only when .env has it', () => {
  const o = byName(objects('shell', { ...ENV, LDAP_BIND_PASSWORD: 'ldap-pw' }, read));
  assert.equal(o['portal-secrets'].stringData.LDAP_BIND_PASSWORD, 'ldap-pw');
  assert.equal(byName(objects('shell', { ...ENV, LDAP_BIND_PASSWORD: '' }, read))['portal-secrets'].stringData.LDAP_BIND_PASSWORD, undefined);
  assert.doesNotMatch(JSON.stringify(byName(objects('demo', { ...ENV, LDAP_BIND_PASSWORD: 'ldap-pw' }, read))), /ldap-pw/);
});

test('demo: each app gets its own user and key only, all labelled so they can be removed together', () => {
  const o = byName(objects('demo', ENV, read));
  assert.deepEqual(o['billing-secrets'].stringData, { MONGO_URL: 'mongodb://billing:b@mongo:27017/?authSource=billing', APP_TOKEN_KEY: 'bk' });
  assert.deepEqual(o['hr-secrets'].stringData, { MONGO_URL: 'mongodb://hr:h@mongo:27017/?authSource=hr', APP_TOKEN_KEY: 'hk' });
  assert.deepEqual(o['support-secrets'].stringData, { MONGO_URL: 'mongodb://support:s@mongo:27017/?authSource=support' });
  assert.deepEqual(o['demo-mongo-secrets'].stringData, { MONGO_INITDB_ROOT_PASSWORD: 'root', BILLING_DB_PASSWORD: 'b', HR_DB_PASSWORD: 'h', SUPPORT_DB_PASSWORD: 's' });
  assert.deepEqual(o['portal-demo-config'].data, {
    'apps.json': '<demo/portal-config/apps.json>',
    'demo-users.json': '<demo/portal-config/demo-users.json>',
    'demo-grants.json': '<demo/portal-config/demo-grants.json>',
  });
  assert.ok(Object.values(o).every((x) => x.metadata.labels === DEMO_LABEL));
  // The master secret never goes to the demo apps.
  assert.doesNotMatch(JSON.stringify(o), /master/);
});

test('a missing or empty .env value is refused, never written as an empty secret', () => {
  for (const action of Object.keys(NEEDS)) {
    assert.throws(() => objects(action, { ...ENV, MONGO_ROOT_PASSWORD: '' }, read), /\.env has no MONGO_ROOT_PASSWORD\. Run node scripts\/setup-env\.mjs/);
  }
  assert.throws(() => objects('shell', {}, read), /no AUTH_TOKEN_SECRET, MONGO_ROOT_PASSWORD, PORTAL_DB_PASSWORD/);
});

test('main prints one kubectl List from .env and the repository files', () => {
  const out = [];
  const readFile = (file) => (file === '/r/.env' ? Object.entries(ENV).map(([k, v]) => `${k}=${v}`).join('\n') : `text of ${file}`);
  assert.equal(main(['shell'], { root: '/r', readFile, out: (t) => out.push(t), err: () => {} }), 0);
  const list = JSON.parse(out[0]);
  assert.equal(list.kind, 'List');
  assert.equal(list.items[2].data['create-app-users.js'], 'text of /r/mongo/init/create-app-users.js');
});

test('main explains usage, a missing .env, and a missing value', () => {
  const errs = [];
  const err = (t) => errs.push(t);
  for (const argv of [[], ['prod'], ['shell', 'demo']]) assert.equal(main(argv, { err, out: () => {} }), 2);
  assert.match(errs[0], /^Usage: node scripts\/k8s-objects\.mjs shell\|demo/);
  const missing = () => { throw Object.assign(new Error('nope'), { code: 'ENOENT', path: '/r/.env' }); };
  assert.equal(main(['demo'], { root: '/r', readFile: missing, err, out: () => {} }), 1);
  assert.equal(errs.at(-1), 'Missing /r/.env. Run node scripts/setup-env.mjs first.');
  assert.equal(main(['demo'], { root: '/r', readFile: () => 'A=1', err, out: () => {} }), 1);
  assert.match(errs.at(-1), /^\.env has no MONGO_ROOT_PASSWORD/);
});

test('run from the command line it reads the real .env and repository files', () => {
  // setup-env.test.mjs and CI make sure a .env exists; skip quietly if not.
  let printed;
  try {
    printed = execFileSync(process.execPath, [fileURLToPath(new URL('./k8s-objects.mjs', import.meta.url)), 'demo'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    // No .env, or setup-env.test.mjs's placeholder one while it runs.
    assert.match(e.stderr, /Missing .*\.env|\.env has no/);
    return;
  }
  const config = JSON.parse(printed).items.find((o) => o.metadata.name === 'portal-demo-config');
  assert.equal(config.data['apps.json'], readFileSync(new URL('../demo/portal-config/apps.json', import.meta.url), 'utf8'));
});

test('the shell manifests in k8s/shell name no team app, and the demo ones carry the removal label', () => {
  const dir = (d) => new URL(`../k8s/${d}/`, import.meta.url);
  for (const f of readdirSync(dir('shell'))) assert.doesNotMatch(readFileSync(new URL(f, dir('shell')), 'utf8'), /\b(billing|hr|support)\b/i, f);
  for (const f of ['apps.yaml', 'app-users-job.yaml', 'network-policies.yaml']) {
    const text = readFileSync(new URL(f, dir('demo')), 'utf8');
    const named = text.split('\n---\n').filter((doc) => /^kind: /m.test(doc));
    assert.ok(named.every((doc) => /portal-demo\/part: demo-apps/.test(doc)), f);
  }
});
