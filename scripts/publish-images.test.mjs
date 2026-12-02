import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, planCommands, kustomizeBlock, imageName, gitState, main, cli, IMAGES, USAGE } from './publish-images.mjs';

const R = 'registry.example.com/team';
const ok = (stdout = '') => ({ status: 0, stdout });
const gitFake = (dirty = '') => (cmd) => {
  if (cmd[1] === 'status') {
    // Untracked files must count even if the user's git config hides them.
    assert.ok(cmd.includes('--untracked-files=normal'), 'status must list untracked files');
    return ok(dirty);
  }
  return ok('abc1234\n');
};

test('parseArgs reads every option', () => {
  const o = parseArgs(['--registry', R + '/', '--tag', 'v1', '--platform', 'linux/amd64', '--only', 'portal, hr', '--podman', '--insecure', '--allow-dirty', '--dry-run']);
  assert.deepEqual(o, { registry: R, tag: 'v1', platform: 'linux/amd64', only: ['portal', 'hr'], podman: true, insecure: true, allowDirty: true, dryRun: true });
});

test('parseArgs refuses bad input', () => {
  const bad = (args, re) => assert.throws(() => parseArgs(args), re);
  bad([], /--registry is required/);
  bad(['--registry'], /needs a value/);
  bad(['--registry', '--podman'], /needs a value/);
  bad(['--registry', R, '--nope'], /unknown option/);
  for (const r of ['a b', 'x;rm -rf /', '$(id)', 'https://r.io', 'UPPER.io', 'r.io/`x`', "r.io/'a", '-rf', 'r.io//x']) {
    bad(['--registry', r], /invalid registry/);
  }
  bad(['--registry', R, '--tag', 'a b'], /invalid tag/);
  bad(['--registry', R, '--tag', '-x'], /invalid tag/);
  bad(['--registry', R, '--platform', 'amd64'], /invalid platform/);
  bad(['--registry', R, '--insecure'], /only works with --podman/);
  bad(['--registry', R, '--only', 'portal,nope'], /unknown image\(s\): nope/);
  bad(['--registry', R, '--only', ','], /unknown image/);
});

test('parseArgs accepts a host with port', () => {
  assert.equal(parseArgs(['--registry', 'localhost:5001/test']).registry, 'localhost:5001/test');
});

test('planCommands builds docker commands as argument arrays', () => {
  const steps = planCommands(parseArgs(['--registry', R]), 'T');
  assert.equal(steps.length, IMAGES.length);
  assert.deepEqual(steps[0].cmds, [
    ['docker', 'build', '--tag', `${R}/portal-demo-portal:T`, 'portal'],
    ['docker', 'push', `${R}/portal-demo-portal:T`],
  ]);
  assert.equal(steps[1].cmds[0].at(-1), 'apps/billing');
});

test('planCommands handles podman, platform, insecure and only', () => {
  const o = parseArgs(['--registry', R, '--podman', '--insecure', '--platform', 'linux/amd64', '--only', 'hr']);
  const steps = planCommands(o, 'T');
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].cmds, [
    ['podman', 'build', '--tag', `${R}/portal-demo-hr:T`, '--platform', 'linux/amd64', 'apps/hr'],
    ['podman', 'push', '--tls-verify=false', `${R}/portal-demo-hr:T`],
  ]);
});

test('imageName and kustomizeBlock', () => {
  assert.equal(imageName(R, 'x', '1'), `${R}/portal-demo-x:1`);
  const block = kustomizeBlock(planCommands(parseArgs(['--registry', 'h:5000/t', '--only', 'portal,support']), '1'));
  assert.equal(block, 'images:\n  - name: portal-image\n    newName: h:5000/t/portal-demo-portal\n    newTag: "1"\n  - name: support-image\n    newName: h:5000/t/portal-demo-support\n    newTag: "1"');
});

test('gitState reports dirty and commit, and fails when git does', () => {
  assert.deepEqual(gitState(gitFake(' M x\n')), { dirty: true, commit: 'abc1234' });
  assert.deepEqual(gitState(gitFake()), { dirty: false, commit: 'abc1234' });
  assert.throws(() => gitState(() => ({ status: 128, stdout: '' })), /could not read git state/);
});

test('main refuses a dirty tree unless --allow-dirty', () => {
  const lines = [];
  const deps = { capture: gitFake(' M x'), stream: () => ok(), log: (l) => lines.push(l) };
  assert.throws(() => main(['--registry', R], deps), /uncommitted changes/);
  assert.equal(lines.length, 0);
  assert.equal(main(['--registry', R, '--allow-dirty', '--only', 'portal'], deps).tag, 'abc1234');
});

test('main dry run runs nothing and prints the plan', () => {
  const lines = [];
  let ran = 0;
  const r = main(['--registry', R, '--dry-run', '--only', 'portal'], { capture: gitFake(), stream: () => { ran++; return ok(); }, log: (l) => lines.push(l) });
  assert.equal(ran, 0);
  assert.deepEqual(r.pushed, [`${R}/portal-demo-portal:abc1234`]);
  assert.ok(lines[0].startsWith('[dry run] docker build'));
  assert.ok(lines.includes('\nWould push:'));
  assert.ok(lines.some((l) => l.startsWith('images:')));
});

test('main builds and pushes in order and uses the --tag', () => {
  const seen = [];
  const lines = [];
  const r = main(['--registry', R, '--tag', 'v2', '--only', 'portal,hr'], { capture: gitFake(), stream: (c) => { seen.push(c[1]); return ok(); }, log: (l) => lines.push(l) });
  assert.deepEqual(seen, ['build', 'push', 'build', 'push']);
  assert.deepEqual(r.pushed, [`${R}/portal-demo-portal:v2`, `${R}/portal-demo-hr:v2`]);
  assert.ok(lines.includes('\nPushed:'));
});

test('main stops at the first failure and does not list later images', () => {
  const seen = [];
  const lines = [];
  const stream = (c) => { seen.push(c.join(' ')); return { status: c[1] === 'push' ? 1 : 0 }; };
  assert.throws(() => main(['--registry', R, '--only', 'portal,hr'], { capture: gitFake(), stream, log: (l) => lines.push(l) }), /push failed for .*portal-demo-portal.*exit 1/);
  assert.equal(seen.length, 2);
  assert.ok(!lines.includes('\nPushed:'));
});

test('main reports a missing build tool', () => {
  const stream = () => ({ status: null, error: new Error('spawn docker ENOENT') });
  assert.throws(() => main(['--registry', R], { capture: gitFake(), stream, log() {} }), /build failed.*ENOENT/);
});

test('main works with the real git in dry run', () => {
  assert.equal(typeof main(['--registry', R, '--dry-run', '--allow-dirty', '--only', 'portal'], { log() {} }).tag, 'string');
});

test('USAGE names the main flags', () => {
  for (const f of ['--registry', '--platform', '--podman', '--dry-run']) assert.match(USAGE, new RegExp(f));
});

test('cli returns 0 for help and success, 1 with a message on error', () => {
  const out = [], err = [];
  const d = { out: (l) => out.push(l), err: (l) => err.push(l), log() {}, capture: gitFake(), stream: () => ok() };
  assert.equal(cli(['--help'], d), 0);
  assert.equal(out[0], USAGE);
  assert.equal(cli(['--registry', R, '--only', 'hr'], d), 0);
  assert.equal(cli(['--registry', 'bad host'], d), 1);
  assert.match(err[0], /invalid registry/);
});
