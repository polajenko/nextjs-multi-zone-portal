import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test, vi } from 'vitest';
import {
  loadApps,
  matchApp,
  navFor,
  registryFile,
  resetRegistryForTests,
  validateApps,
  widgetUrl,
} from './registry.js';

const billing = { id: 'billing', name: 'Billing', path: '/billing', origin: 'http://billing:3000' };
const hr = { id: 'hr', name: 'People', path: '/hr', origin: 'http://hr:3000' };

afterEach(() => resetRegistryForTests());

function tempRegistry(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-'));
  const file = path.join(dir, 'apps.json');
  fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  return file;
}

// Rewrites the file and moves its modified time forward, so the change is seen
// even on file systems with coarse timestamps.
function rewrite(file, contents, secondsLater = 10) {
  fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  const later = new Date(Date.now() + secondsLater * 1000);
  fs.utimesSync(file, later, later);
}

test('registryFile defaults to config/apps.json under the working directory', () => {
  assert.equal(registryFile({}), path.join(process.cwd(), 'config', 'apps.json'));
  assert.equal(registryFile({ APPS_FILE: '/etc/portal/apps.json' }), '/etc/portal/apps.json');
});

test('the apps.json shipped with the portal is the empty shell: valid, and no apps', () => {
  const shipped = JSON.parse(fs.readFileSync(new URL('../config/apps.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateApps(shipped), []);
  assert.deepEqual(shipped, []);
});

test('validateApps accepts a good registry and an empty one', () => {
  assert.deepEqual(validateApps([billing, hr]), []);
  assert.deepEqual(validateApps([]), []);
});

test('validateApps names each problem in plain words', () => {
  assert.match(validateApps({ apps: [] })[0], /JSON array/);
  const problems = validateApps([
    null,
    { ...billing, id: '' },
    { ...billing, name: '' },
    { ...billing, id: 'b2', path: 'billing' },
    { ...billing, id: 'b3', path: '/Billing/x' },
    { ...billing, id: 'b4', origin: 'http://billing:3000/' },
    { ...billing, id: 'b5', origin: 'ftp://billing' },
    billing,
    hr,
    { ...hr, id: 'hr2' },
  ]);
  const text = problems.join('\n');
  assert.match(text, /App 1 is not an object/);
  assert.match(text, /App 2 needs an id like "billing"/);
  assert.match(text, /App 3 has no name/);
  assert.match(text, /App 4 needs a path/);
  assert.match(text, /App 5 needs a path/);
  assert.match(text, /App 6 needs an origin/);
  assert.match(text, /App 7 needs an origin/);
  assert.match(text, /App 8 repeats the id "billing"/);
  assert.match(text, /App 8 repeats the path "\/billing"/);
  assert.match(text, /App 10 repeats the path "\/hr"/);
  assert.doesNotMatch(text, /App 9 /);
});

test('loadApps reads the registry file', () => {
  const file = tempRegistry([billing]);
  assert.deepEqual(loadApps({ file }), [billing]);
});

test('loadApps picks up an edit to the file without a restart', () => {
  const file = tempRegistry([billing]);
  assert.equal(loadApps({ file }).length, 1);
  rewrite(file, [billing, hr]);
  assert.deepEqual(loadApps({ file }).map((a) => a.id), ['billing', 'hr']);
});

test('loadApps does not re-read the file while it is unchanged', () => {
  const file = tempRegistry([billing]);
  let reads = 0;
  const fsImpl = { statSync: fs.statSync, readFileSync: (...args) => (reads++, fs.readFileSync(...args)) };
  loadApps({ file, fsImpl });
  loadApps({ file, fsImpl });
  assert.equal(reads, 1);
});

test('loadApps keeps the last good list when an edit breaks the JSON', () => {
  const file = tempRegistry([billing]);
  loadApps({ file });
  rewrite(file, '[{ "id": "billing", ');
  const logged = [];
  assert.deepEqual(loadApps({ file, log: (...a) => logged.push(a.join(' ')) }), [billing]);
  assert.match(logged[0], /not valid JSON/);
});

test('loadApps keeps the last good list when an edit breaks the rules', () => {
  const file = tempRegistry([billing]);
  loadApps({ file });
  rewrite(file, [billing, { ...hr, path: 'hr' }]);
  const logged = [];
  assert.deepEqual(loadApps({ file, log: (...a) => logged.push(a.join(' ')) }), [billing]);
  assert.match(logged[0], /App 2 needs a path/);
});

test('loadApps keeps the last good list when the file disappears', () => {
  const file = tempRegistry([billing]);
  loadApps({ file });
  fs.rmSync(file);
  const logged = [];
  assert.deepEqual(loadApps({ file, log: (...a) => logged.push(a.join(' ')) }), [billing]);
  assert.match(logged[0], /cannot read/);
});

test('loadApps returns no apps when the file was never readable or valid', () => {
  const quiet = () => {};
  assert.deepEqual(loadApps({ file: '/no/such/apps.json', log: quiet }), []);
  assert.deepEqual(loadApps({ file: tempRegistry('not json'), log: quiet }), []);
  assert.deepEqual(loadApps({ file: tempRegistry([{ id: 'x' }]), log: quiet }), []);
});

test('loadApps does not reuse another file\'s apps after a failure', () => {
  loadApps({ file: tempRegistry([billing]) });
  assert.deepEqual(loadApps({ file: '/no/such/apps.json', log: () => {} }), []);
});

test('loadApps uses the default file and logger when given nothing', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  process.env.APPS_FILE = '/no/such/apps.json';
  try {
    assert.deepEqual(loadApps(), []);
    assert.equal(errors.mock.calls.length, 1);
  } finally {
    delete process.env.APPS_FILE;
    errors.mockRestore();
  }
});

test('matchApp matches the app path and anything under it, nothing else', () => {
  const apps = [billing, hr];
  assert.equal(matchApp(apps, '/billing'), billing);
  assert.equal(matchApp(apps, '/billing/_next/static/x.js'), billing);
  assert.equal(matchApp(apps, '/hr/api/widget'), hr);
  assert.equal(matchApp(apps, '/billingx'), null);
  assert.equal(matchApp(apps, '/'), null);
  assert.equal(matchApp([], '/billing'), null);
});

test('navFor puts Home first, then each app', () => {
  assert.deepEqual(navFor([billing]), [
    { name: 'Home', href: '/' },
    { name: 'Billing', href: '/billing' },
  ]);
});

test('widgetUrl points at the app widget endpoint inside the container network', () => {
  assert.equal(widgetUrl(hr), 'http://hr:3000/hr/api/widget');
});

test('validateApps keeps /api for the portal and checks origins with a real URL parser', () => {
  const text = validateApps([
    { ...billing, id: 'a', path: '/api' },
    { ...billing, id: 'b', path: '/b', origin: 'http://bad host:3000' },
    { ...billing, id: 'c', path: '/c', origin: 'http://billing:3000?x=1' },
    { ...billing, id: 'd', path: '/d', origin: 42 },
    { ...billing, id: 'e', path: '/e', origin: 'https://billing.internal' },
  ]).join('\n');
  assert.match(text, /App 1 uses "\/api", which the portal keeps for itself/);
  assert.match(text, /App 2 needs an origin/);
  assert.match(text, /App 3 needs an origin/);
  assert.match(text, /App 4 needs an origin/);
  assert.doesNotMatch(text, /App 5/);
});

test('loadApps reports a broken file once, not on every request', () => {
  const file = tempRegistry([billing]);
  loadApps({ file });
  rewrite(file, '[oops');
  const logged = [];
  const log = (...a) => logged.push(a.join(' '));
  let reads = 0;
  const fsImpl = { statSync: fs.statSync, readFileSync: (...args) => (reads++, fs.readFileSync(...args)) };
  for (let i = 0; i < 5; i++) assert.deepEqual(loadApps({ file, fsImpl, log }), [billing]);
  assert.equal(logged.length, 1);
  assert.equal(reads, 1);
  // Fixing the file is picked up and clears the remembered problem.
  rewrite(file, [billing, hr], 20);
  assert.equal(loadApps({ file, log }).length, 2);
  rewrite(file, '[oops again', 30);
  loadApps({ file, log });
  assert.equal(logged.length, 2);
});

test('loadApps reports a missing file once, not on every request', () => {
  const logged = [];
  for (let i = 0; i < 3; i++) loadApps({ file: '/no/such/apps.json', log: (...a) => logged.push(a) });
  assert.equal(logged.length, 1);
});

test('validateApps keeps /sign-in for the portal too', () => {
  assert.match(validateApps([{ ...billing, path: '/sign-in' }]).join('\n'), /uses "\/sign-in", which the portal keeps/);
});

test('validateApps accepts optional roles as a list of names, and refuses anything else', () => {
  assert.deepEqual(validateApps([{ ...billing, roles: ['billing', 'admin'] }, { ...hr, roles: [] }]), []);
  for (const roles of ['admin', [''], [1], null, {}]) {
    assert.match(validateApps([{ ...billing, roles }]).join('\n'), /App 1 has roles that are not a list of names/);
  }
});

test('validateApps refuses ids that are not simple names, and keeps "portal-session" for the portal', () => {
  for (const id of ['Billing', 'bill ing', 'a/b', 7]) {
    assert.match(validateApps([{ ...billing, id }]).join('\n'), /App 1 needs an id like "billing"/);
  }
  assert.deepEqual(validateApps([{ ...billing, id: 'team-2' }]), []);
  // An app id is the audience of its tokens; this one would make them work as a portal session.
  assert.match(validateApps([{ ...billing, id: 'portal-session' }]).join('\n'), /App 1 uses the id "portal-session", which the portal keeps for itself/);
});
