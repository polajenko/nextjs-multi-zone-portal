#!/usr/bin/env node
// Fails when code in one app folder imports a file from outside that folder,
// for example apps/billing importing from portal/ or apps/hr. Each app must
// stay self-contained so it can be built and deployed on its own.
//
// Usage: node scripts/check-boundaries.mjs   (from the repository root)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE_FILE = /\.(js|jsx|mjs|cjs)$/;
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

// Every code file under a folder, skipping installed packages and build output.
export function listCodeFiles(dir, fsImpl = fs) {
  const files = [];
  for (const entry of fsImpl.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...listCodeFiles(full, fsImpl));
    } else if (CODE_FILE.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

// The module names a file imports: static and dynamic import, export ... from, and require.
export function findImports(source) {
  const pattern =
    /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  return [...source.matchAll(pattern)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
}

// An import leaves its app folder when it is a file path (relative or absolute)
// that points outside the folder. Package names like "next" are fine.
export function leavesApp(appDir, file, specifier) {
  if (!specifier.startsWith('.') && !path.isAbsolute(specifier)) return false;
  const target = path.resolve(path.dirname(file), specifier);
  const relative = path.relative(path.resolve(appDir), target);
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

// All imports in the repository that cross from one app folder into anything outside it.
export function findViolations(root, fsImpl = fs) {
  const violations = [];
  for (const dir of findAppDirs(root, fsImpl)) {
    const appDir = path.join(root, dir);
    for (const file of listCodeFiles(appDir, fsImpl)) {
      for (const specifier of findImports(fsImpl.readFileSync(file, 'utf8'))) {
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
    log(`App boundaries OK: ${apps.length} apps (${apps.join(', ')}) import nothing from outside their own folder.`);
    return 0;
  }
  error(`${violations.length} import(s) reach outside their app folder. Each app must be self-contained:`);
  for (const v of violations) error(`  ${v.file}: imports "${v.specifier}" from outside ${v.app}/`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main();
}
