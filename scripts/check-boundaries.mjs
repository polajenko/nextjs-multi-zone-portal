#!/usr/bin/env node
// Fails when code in one app folder reaches a file outside that folder, for
// example apps/billing importing from portal/ or apps/hr. Each app must stay
// self-contained so it can be built and deployed on its own.
//
// What it reads:
//   - JavaScript and TypeScript: import/export ... from, import(), require(),
//     and new URL('...', import.meta.url), with '...', "..." or `...` paths
//     (for a `...${x}` path, the fixed part before ${ is checked)
//   - CSS: @import and url()
//   - package.json: "file:" and "link:" dependencies
// What it can't see: paths built at run time (e.g. path.join(a, b) or
// readFileSync(someVariable)) and import aliases set in jsconfig/tsconfig.
//
// Usage: node scripts/check-boundaries.mjs   (from the repository root)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE_FILE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;
const CSS_FILE = /\.css$/;
const SKIP_DIRS = new Set(['node_modules', '.next', 'coverage']);

// The app folders: portal/ plus every folder under apps/.
export function findAppDirs(root, fsImpl = fs) {
  const appsDir = path.join(root, 'apps');
  const teamApps = fsImpl.existsSync(appsDir)
    ? fsImpl
        .readdirSync(appsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join('apps', entry.name))
        .sort()
    : [];
  return ['portal', ...teamApps].filter((dir) => fsImpl.existsSync(path.join(root, dir)));
}

// Every file the check reads under a folder, skipping installed packages and build output.
export function listFiles(dir, fsImpl = fs) {
  const files = [];
  for (const entry of fsImpl.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...listFiles(full, fsImpl));
    } else if (CODE_FILE.test(entry.name) || CSS_FILE.test(entry.name) || entry.name === 'package.json') {
      files.push(full);
    }
  }
  return files;
}

// Removes // and /* */ comments, leaving the contents of '...', "..." and `...`
// strings alone, so a commented-out import is not reported.
export function stripComments(source) {
  let out = '';
  let quote = null;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') out += source[++i] ?? '';
      else if (c === quote) quote = null;
    } else if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      out += ' ';
    } else {
      if (c === "'" || c === '"' || c === '`') quote = c;
      out += c;
    }
  }
  return out;
}

// A quoted path: '...' or "..." or `...` (for a template, the part before any ${).
const PATH = String.raw`(?:'([^']*)'|"([^"]*)"|` + '`([^`$]*)[^`]*`)';
const CODE_PATTERNS = [
  String.raw`(?:import|export)\s[^'"\x60;]*?from\s*` + PATH,
  String.raw`import\s*` + PATH,
  String.raw`import\s*\(\s*` + PATH,
  String.raw`require(?:\.resolve)?\s*\(\s*` + PATH,
  String.raw`new\s+URL\s*\(\s*` + PATH + String.raw`\s*,\s*import\.meta\.url`,
].map((p) => new RegExp(p, 'g'));

function matches(patterns, text) {
  return patterns.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((m) => m.slice(1).find((group) => group !== undefined)),
  );
}

// The paths a JavaScript or TypeScript file imports or points at.
export function findImports(source) {
  return matches(CODE_PATTERNS, stripComments(source));
}

// The paths a CSS file imports or loads.
export function findCssImports(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  return matches([/@import\s+(?:url\(\s*)?(?:'([^']*)'|"([^"]*)"|([^'"\s);]+))/g, /url\(\s*(?:'([^']*)'|"([^"]*)"|([^'")\s]+))\s*\)/g], css);
}

// Local folders a package.json depends on ("file:../x" or "link:../x").
export function findLocalDependencies(source) {
  const pkg = JSON.parse(source);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies };
  return Object.values(deps)
    .filter((value) => typeof value === 'string' && /^(file|link):/.test(value))
    .map((value) => value.replace(/^(file|link):/, ''));
}

function pathsIn(file, source) {
  if (path.basename(file) === 'package.json') return findLocalDependencies(source);
  if (CSS_FILE.test(file)) return findCssImports(source);
  return findImports(source);
}

// A path leaves its app folder when it is a file path (relative or absolute)
// that points outside the folder. Package names like "next" are fine.
export function leavesApp(appDir, file, specifier) {
  if (!specifier.startsWith('.') && !path.isAbsolute(specifier)) return false;
  const target = path.resolve(path.dirname(file), specifier);
  const relative = path.relative(path.resolve(appDir), target);
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

// Every path in the repository that reaches from one app folder to outside it.
export function findViolations(root, fsImpl = fs) {
  const violations = [];
  for (const dir of findAppDirs(root, fsImpl)) {
    const appDir = path.join(root, dir);
    for (const file of listFiles(appDir, fsImpl)) {
      for (const specifier of pathsIn(file, fsImpl.readFileSync(file, 'utf8'))) {
        if (leavesApp(appDir, file, specifier)) {
          violations.push({ app: dir, file: path.relative(root, file), specifier });
        }
      }
    }
  }
  return violations;
}

export function main(root = process.cwd(), { fsImpl = fs, log = console.log, error = console.error } = {}) {
  const apps = findAppDirs(root, fsImpl);
  const violations = findViolations(root, fsImpl);
  if (violations.length === 0) {
    log(`App boundaries OK: ${apps.length} apps (${apps.join(', ')}) reach nothing outside their own folder.`);
    return 0;
  }
  error(`${violations.length} path(s) reach outside their app folder. Each app must be self-contained:`);
  for (const v of violations) error(`  ${v.file}: uses "${v.specifier}" from outside ${v.app}/`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main();
}
