#!/usr/bin/env node
// Decides which app folders CI must test and build, from the list of changed
// files. An app is built when a file inside its folder changed. A change to the
// CI setup itself (.github/workflows/) builds every app.
//
// Usage: git diff --name-only <from> <to> | node scripts/changed-apps.mjs
//        node scripts/changed-apps.mjs --all
// Prints a JSON list of folders, e.g. ["apps/billing","portal"].
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findAppDirs } from './check-boundaries.mjs';

const EVERYTHING = ['.github/workflows/'];

export function changedApps(changedFiles, appDirs) {
  const files = changedFiles.map((f) => f.trim()).filter(Boolean);
  if (files.some((f) => EVERYTHING.some((prefix) => f.startsWith(prefix)))) return [...appDirs];
  // Git always prints "/" between folders, whatever the operating system.
  const posix = (dir) => dir.split(path.sep).join('/');
  return appDirs.filter((dir) => files.some((f) => f.startsWith(`${posix(dir)}/`)));
}

export function main({ argv = process.argv.slice(2), stdin = '', root = process.cwd(), out = console.log } = {}) {
  const appDirs = findAppDirs(root).map((dir) => dir.split(path.sep).join('/'));
  const apps = argv.includes('--all') ? appDirs : changedApps(stdin.split('\n'), appDirs);
  out(JSON.stringify(apps));
  return apps;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main({ stdin: process.argv.includes('--all') ? '' : fs.readFileSync(0, 'utf8') });
}
