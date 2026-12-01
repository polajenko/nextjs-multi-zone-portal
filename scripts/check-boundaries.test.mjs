import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findAppDirs, findImports, findViolations, leavesApp, listCodeFiles, main } from './check-boundaries.mjs';

// Builds a throwaway repository from { 'path/to/file': 'contents' }.
function repo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'boundaries-'));
  for (const [file, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  }
  return root;
}

test('findImports finds every way a file can import another', () => {
  const source = `
    import a from './a.js';
    import { b,
      c } from "../b.js";
    import './side-effect.css';
    export { d } from './d.js';
    export * from './e.js';
    const f = await import('./f.js');
    const g = require('./g.js');
    import next from 'next/server';
  `;
  assert.deepEqual(findImports(source), ['./a.js', '../b.js', './side-effect.css', './d.js', './e.js', './f.js', './g.js', 'next/server']);
});

test('findImports ignores words that only look like imports', () => {
  assert.deepEqual(findImports('const important = 1; // we export data from here'), []);
});

test('leavesApp allows package names and paths inside the app, and flags paths outside it', () => {
  const app = '/repo/apps/billing';
  const file = '/repo/apps/billing/app/api/invoices/route.js';
  assert.equal(leavesApp(app, file, 'mongodb'), false);
  assert.equal(leavesApp(app, file, '@scope/pkg'), false);
  assert.equal(leavesApp(app, file, '../../../lib/db.js'), false);
  assert.equal(leavesApp(app, file, '../../../../hr/lib/db.js'), true);
  assert.equal(leavesApp(app, file, '../../../../../portal/lib/widgets.js'), true);
  assert.equal(leavesApp(app, file, '/repo/portal/lib/widgets.js'), true);
  // A sibling folder whose name merely starts with the app's name is still outside.
  assert.equal(leavesApp(app, file, '../../../../billing-old/x.js'), true);
  // Pointing at the parent folder itself counts as leaving.
  assert.equal(leavesApp(app, '/repo/apps/billing/x.js', '..'), true);
});

test('findAppDirs lists portal and every folder under apps, in order', () => {
  const root = repo({ 'portal/a.js': '', 'apps/zeta/a.js': '', 'apps/alpha/a.js': '', 'apps/README.md': '' });
  assert.deepEqual(findAppDirs(root), ['portal', path.join('apps', 'alpha'), path.join('apps', 'zeta')]);
});

test('findAppDirs copes with a repository that has no apps folder or no portal', () => {
  assert.deepEqual(findAppDirs(repo({ 'portal/a.js': '' })), ['portal']);
  assert.deepEqual(findAppDirs(repo({ 'apps/x/a.js': '' })), [path.join('apps', 'x')]);
});

test('listCodeFiles skips installed packages, build output and non-code files', () => {
  const root = repo({
    'app/page.jsx': '',
    'lib/a.js': '',
    'lib/b.mjs': '',
    'lib/c.cjs': '',
    'README.md': '',
    'node_modules/x/index.js': '',
    '.next/server/x.js': '',
    'coverage/x.js': '',
  });
  const files = listCodeFiles(root).map((f) => path.relative(root, f)).sort();
  assert.deepEqual(files, [path.join('app', 'page.jsx'), path.join('lib', 'a.js'), path.join('lib', 'b.mjs'), path.join('lib', 'c.cjs')]);
});

test('findViolations reports each import that crosses into another app', () => {
  const root = repo({
    'portal/lib/widgets.js': 'export const x = 1;',
    'apps/billing/lib/ok.js': "import { a } from './a.js'; import next from 'next';",
    'apps/billing/lib/bad.js': "import { x } from '../../../portal/lib/widgets.js';",
    'apps/hr/app/page.jsx': "const b = require('../../billing/lib/ok.js');",
  });
  assert.deepEqual(findViolations(root), [
    { app: path.join('apps', 'billing'), file: path.join('apps', 'billing', 'lib', 'bad.js'), specifier: '../../../portal/lib/widgets.js' },
    { app: path.join('apps', 'hr'), file: path.join('apps', 'hr', 'app', 'page.jsx'), specifier: '../../billing/lib/ok.js' },
  ]);
});

test('main says OK and returns 0 for a clean repository', () => {
  const root = repo({ 'portal/a.js': "import './b.js';", 'apps/billing/a.js': "import 'next';" });
  const logged = [];
  assert.equal(main(root, { log: (m) => logged.push(m), error: () => assert.fail('no errors expected') }), 0);
  assert.match(logged[0], /App boundaries OK: 2 apps \(portal, apps.billing\)/);
});

test('main lists every violation and returns 1', () => {
  const root = repo({ 'portal/a.js': '', 'apps/billing/a.js': "import '../../portal/a.js';" });
  const errors = [];
  assert.equal(main(root, { log: () => assert.fail('no OK expected'), error: (m) => errors.push(m) }), 1);
  assert.match(errors[0], /1 import\(s\) reach outside their app folder/);
  assert.match(errors[1], /apps.billing.a\.js: imports "\.\.\/\.\.\/portal\/a\.js" from outside apps.billing\//);
});

test('main uses the working directory and the console by default', () => {
  const root = repo({ 'portal/a.js': '' });
  const cwd = process.cwd();
  const original = console.log;
  const logged = [];
  console.log = (m) => logged.push(m);
  try {
    process.chdir(root);
    assert.equal(main(), 0);
  } finally {
    process.chdir(cwd);
    console.log = original;
  }
  assert.equal(logged.length, 1);
});

test('run as a command, it exits 1 on a violation and 0 when clean', () => {
  const script = fileURLToPath(new URL('./check-boundaries.mjs', import.meta.url));
  const clean = repo({ 'portal/a.js': '' });
  assert.match(execFileSync(process.execPath, [script], { cwd: clean, encoding: 'utf8' }), /App boundaries OK/);
  const dirty = repo({ 'portal/a.js': '', 'apps/hr/a.js': "import '../../portal/a.js';" });
  assert.throws(() => execFileSync(process.execPath, [script], { cwd: dirty, stdio: 'pipe' }), (err) => err.status === 1);
});

test('the real repository passes the boundary check', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.deepEqual(findViolations(root), []);
});
