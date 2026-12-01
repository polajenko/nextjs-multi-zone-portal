import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { changedApps, main } from './changed-apps.mjs';

const apps = ['portal', 'apps/billing', 'apps/hr', 'apps/support'];

test('only the apps whose folders changed are built', () => {
  assert.deepEqual(changedApps(['apps/hr/lib/employees.js', 'apps/hr/app/page.jsx'], apps), ['apps/hr']);
  assert.deepEqual(changedApps(['portal/proxy.js', 'apps/billing/package.json'], apps), ['portal', 'apps/billing']);
});

test('changes outside every app folder build nothing', () => {
  assert.deepEqual(changedApps(['README.md', 'compose.yaml', 'scripts/check-boundaries.mjs'], apps), []);
  assert.deepEqual(changedApps([], apps), []);
});

test('a folder whose name only starts the same does not count', () => {
  assert.deepEqual(changedApps(['apps/billing-old/x.js', 'portal-docs/x.md'], apps), []);
});

test('a change to the CI setup builds every app', () => {
  assert.deepEqual(changedApps(['.github/workflows/app-ci.yml'], apps), apps);
});

test('blank lines and surrounding spaces in the file list are ignored', () => {
  assert.deepEqual(changedApps(['', '  apps/support/x.js  ', ''], apps), ['apps/support']);
});

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'changed-'));
  for (const dir of ['portal', 'apps/billing', 'apps/hr']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  return root;
}

test('main reads the changed files and prints the apps as JSON', () => {
  const printed = [];
  const result = main({ argv: [], stdin: 'apps/hr/a.js\nREADME.md\n', root: repo(), out: (s) => printed.push(s) });
  assert.deepEqual(result, ['apps/hr']);
  assert.deepEqual(printed, ['["apps/hr"]']);
});

test('main --all lists every app folder', () => {
  const printed = [];
  main({ argv: ['--all'], root: repo(), out: (s) => printed.push(s) });
  assert.deepEqual(printed, ['["portal","apps/billing","apps/hr"]']);
});

test('main uses the process defaults when given nothing', () => {
  const cwd = process.cwd();
  const original = console.log;
  const printed = [];
  console.log = (s) => printed.push(s);
  try {
    process.chdir(repo());
    assert.deepEqual(main(), []);
  } finally {
    process.chdir(cwd);
    console.log = original;
  }
  assert.deepEqual(printed, ['[]']);
});

test('run as a command, it reads the file list from standard input', () => {
  const script = fileURLToPath(new URL('./changed-apps.mjs', import.meta.url));
  const root = repo();
  assert.equal(execFileSync(process.execPath, [script], { cwd: root, input: 'apps/billing/x.js\n', encoding: 'utf8' }).trim(), '["apps/billing"]');
  assert.equal(execFileSync(process.execPath, [script, '--all'], { cwd: root, encoding: 'utf8' }).trim(), '["portal","apps/billing","apps/hr"]');
});
