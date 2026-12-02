import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { listDemoUsers } from '../portal/lib/dev-idp.js';
import { validateApps } from '../portal/lib/registry.js';
import { CREATE_USERS, DEMO_FILES, SHELL_FILES, composeCli, main, parseArgs, runCommand, steps } from './demo-apps.mjs';

// A fake runner: answers each call with the next status in `statuses` (0 once they run out).
function fakeRun(statuses = []) {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd, args, quiet: opts?.quiet });
    const status = statuses.length ? statuses.shift() : 0;
    return { status, output: status === 0 ? 'ok\n' : 'not yet\n', error: status === null ? new Error('spawn x ENOENT') : undefined };
  };
  return { run, calls };
}
const quietIo = () => {
  const out = [];
  const errs = [];
  return { out, errs, io: { log: (m) => out.push(m), err: (m) => errs.push(m), sleep: async () => {} } };
};

test('parseArgs takes exactly one action and an optional --podman', () => {
  assert.deepEqual(parseArgs(['install']), { action: 'install', podman: false });
  assert.deepEqual(parseArgs(['--podman', 'remove']), { action: 'remove', podman: true });
  for (const bad of [[], ['--podman'], ['install', 'remove'], ['install', '-v'], ['start']]) assert.equal(parseArgs(bad), null, bad.join(' '));
});

test('composeCli is docker compose by default and podman-compose with --podman', () => {
  assert.deepEqual(composeCli(false), ['docker', 'compose']);
  assert.deepEqual(composeCli(true), ['podman-compose']);
});

test('install recreates the stack with both files, never deletes the data, then adds the database users', () => {
  const s = steps('install');
  assert.deepEqual(s.map((x) => x.args), [[...DEMO_FILES, 'down'], [...DEMO_FILES, 'up', '-d', '--build'], [...DEMO_FILES, ...CREATE_USERS]]);
  assert.ok(s.every((x) => !x.args.includes('-v')));
  assert.equal(s[2].retry, true);
  assert.deepEqual(s.map((x) => x.down === true), [false, true, false]);
  // The root password is read inside the container, not on this machine.
  assert.match(CREATE_USERS.at(-1), /-p "\$MONGO_INITDB_ROOT_PASSWORD" .*\/docker-entrypoint-initdb\.d\/create-app-users\.js$/);
});

test('remove stops with both files (so the apps go too), keeps the data and starts the shell alone', () => {
  assert.deepEqual(steps('remove').map((x) => x.args), [[...DEMO_FILES, 'down'], [...SHELL_FILES, 'up', '-d']]);
  assert.equal(steps('other'), null);
});

test('main install runs every step with docker compose and says where to go', async () => {
  const { run, calls } = fakeRun();
  const { out, io } = quietIo();
  assert.equal(await main(['install'], { run, ...io }), 0);
  assert.deepEqual(calls.map((c) => [c.cmd, ...c.args]), steps('install').map((x) => ['docker', 'compose', ...x.args]));
  assert.deepEqual(calls.map((c) => c.quiet), [false, false, true]);
  assert.match(out[0], /^Stopping the stack \(the data stays\): docker compose -f compose.yaml -f compose.apps.yaml down$/);
  assert.match(out.at(-1), /demo apps are running/);
});

test('main remove with --podman uses podman-compose', async () => {
  const { run, calls } = fakeRun();
  const { out, io } = quietIo();
  assert.equal(await main(['remove', '--podman'], { run, ...io }), 0);
  assert.deepEqual(calls.map((c) => [c.cmd, ...c.args]), steps('remove').map((x) => ['podman-compose', ...x.args]));
  assert.match(out.at(-1), /empty shell is running/);
});

test('the database user step is retried while Mongo starts, and its output shown once it works', async () => {
  const { run, calls } = fakeRun([0, 0, 1, 1, 0]);
  const waits = [];
  const { out, io } = quietIo();
  assert.equal(await main(['install'], { run, ...io, sleep: async (ms) => waits.push(ms), waitMs: 5 }), 0);
  assert.equal(calls.length, 5);
  assert.deepEqual(waits, [5, 5]);
  assert.ok(out.includes('ok'));
  // With the real wait, kept short.
  const again = fakeRun([0, 0, 1, 0]);
  assert.equal(await main(['install'], { run: again.run, log: () => {}, err: () => {}, waitMs: 1 }), 0);
  assert.equal(again.calls.length, 4);
});

test('the database user step gives up after the retries and says so', async () => {
  const { run, calls } = fakeRun([0, 0, 1, 1, 1]);
  const { out, errs, io } = quietIo();
  assert.equal(await main(['install'], { run, ...io, retries: 3 }), 1);
  assert.equal(calls.length, 5);
  assert.ok(out.includes('not yet'));
  assert.match(errs[0], /That step failed \(exit 1\)\. Nothing after it ran\./);
});

test('a failing step stops the rest, and a missing compose tool is named', async () => {
  const failing = fakeRun([3]);
  const a = quietIo();
  assert.equal(await main(['remove'], { run: failing.run, ...a.io }), 1);
  assert.equal(failing.calls.length, 1);
  assert.match(a.errs[0], /exit 3/);
  const missing = fakeRun([null]);
  const b = quietIo();
  assert.equal(await main(['remove', '--podman'], { run: missing.run, ...b.io }), 1);
  assert.equal(b.errs[0], 'Could not run podman-compose: spawn x ENOENT');
  assert.equal(b.errs.length, 1); // the stop step failed, so the stack was not stopped by us
});

test('when starting fails after the stop, it says the stack is down and how to start the shell', async () => {
  for (const [argv, cli] of [[['install'], 'docker compose'], [['remove', '--podman'], 'podman-compose']]) {
    const { run, calls } = fakeRun([0, 1]);
    const { errs, io } = quietIo();
    assert.equal(await main(argv, { run, ...io }), 1);
    assert.equal(calls.length, 2);
    assert.equal(errs[1], `The stack is stopped now. Start the shell again with: ${cli} -f compose.yaml up -d`);
  }
});

test('main explains usage for anything else and runs nothing', async () => {
  const { run, calls } = fakeRun();
  const { errs, io } = quietIo();
  assert.equal(await main(['start'], { run, ...io }), 2);
  assert.equal(calls.length, 0);
  assert.match(errs[0], /^Usage: node scripts\/demo-apps\.mjs install\|remove \[--podman\]$/);
});

test('runCommand reports the exit status, the output when quiet, and null when the tool is missing', () => {
  const r = runCommand(process.execPath, ['-e', 'console.log("hi"); process.exit(3)'], { quiet: true });
  assert.equal(r.status, 3);
  assert.equal(r.output, 'hi\n');
  assert.equal(runCommand(process.execPath, ['-e', ''], {}).status, 0);
  const missing = runCommand('no-such-compose-tool-xyz', []);
  assert.equal(missing.status, null);
  assert.match(missing.error.message, /ENOENT/);
});

test('run from the command line without an action it prints usage and exits 2', () => {
  const script = fileURLToPath(new URL('./demo-apps.mjs', import.meta.url));
  assert.throws(() => execFileSync(process.execPath, [script], { stdio: 'pipe' }), (e) => e.status === 2 && /Usage/.test(e.stderr));
});

// The demo add-on's portal config (demo/portal-config), checked with the portal's own rules.
const demo = (name) => JSON.parse(readFileSync(new URL(`../demo/portal-config/${name}`, import.meta.url), 'utf8'));

test('the demo registry is valid and has billing, hr and support', () => {
  const apps = demo('apps.json');
  assert.deepEqual(validateApps(apps), []);
  assert.deepEqual(apps.map((a) => a.id), ['billing', 'hr', 'support']);
});

test('the demo users file lists alice, bob, carol and dave', () => {
  const file = fileURLToPath(new URL('../demo/portal-config/demo-users.json', import.meta.url));
  assert.deepEqual(listDemoUsers({ file }).map((u) => u.id), ['alice', 'bob', 'carol', 'dave']);
});

test('the demo grants give dave support, and include an expired and an inactive grant', () => {
  const grants = demo('demo-grants.json');
  assert.ok(grants.some((g) => g.userId === 'dave' && g.appId === 'support' && g.active === true && !g.expiresAt));
  assert.ok(grants.some((g) => g.expiresAt && new Date(g.expiresAt) < new Date()));
  assert.ok(grants.some((g) => g.active === false));
});

test('compose.apps.yaml points the portal at the demo config and turns on the dev sign-in (or open, when asked)', () => {
  const overlay = readFileSync(new URL('../compose.apps.yaml', import.meta.url), 'utf8');
  assert.match(overlay, /- \.\/demo\/portal-config:\/app\/demo-config:ro,z/);
  for (const line of ['AUTH_PROVIDER: ${AUTH_PROVIDER:-dev}', 'APPS_FILE: /app/demo-config/apps.json', 'DEMO_USERS_FILE: /app/demo-config/demo-users.json', 'DEMO_GRANTS_FILE: /app/demo-config/demo-grants.json']) {
    assert.ok(overlay.includes(line), line);
  }
  assert.doesNotMatch(readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8'), /AUTH_PROVIDER:|DEMO_/);
});
