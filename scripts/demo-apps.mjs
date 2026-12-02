#!/usr/bin/env node
// Adds the demo team apps to the shell, or takes them away again.
//
//   node scripts/demo-apps.mjs install            # shell -> shell + billing, hr, support
//   node scripts/demo-apps.mjs remove             # back to the empty shell
//   node scripts/demo-apps.mjs install --podman   # the same with podman-compose
//
// Works on a running shell or a stopped one. Without --podman it uses
// `docker compose`. Run it from anywhere; it works in the repository root.
//
// install:
//   1. stops the stack, keeping the data (no -v). Adding networks to running
//      containers can leave stale names, so everything is recreated.
//   2. starts compose.yaml + compose.apps.yaml, building the team apps.
//   3. runs mongo/init/create-app-users.js again as Mongo's root user, so a
//      shell that started on its own gets the team app users. It skips users
//      that exist. Mongo may still be starting, so this is retried for a while.
// remove:
//   1. stops the stack with both files (so the team apps go too), data kept.
//   2. starts compose.yaml only. The team app data and users stay in Mongo,
//      unused; `down -v` clears them.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SHELL_FILES = ['-f', 'compose.yaml'];
export const DEMO_FILES = ['-f', 'compose.yaml', '-f', 'compose.apps.yaml'];

// Single quotes: $MONGO_INITDB_ROOT_PASSWORD is read inside the mongo
// container, never on this machine.
export const CREATE_USERS = [
  'exec', '-T', 'mongo', 'sh', '-c',
  'mongosh --quiet -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin /docker-entrypoint-initdb.d/create-app-users.js',
];

export const RETRIES = 30;
export const RETRY_WAIT_MS = 2000;

export function composeCli(podman) {
  return podman ? ['podman-compose'] : ['docker', 'compose'];
}

// The steps for an action: { say, args, retry?, down? }. args go after the
// compose CLI. `down` marks a step that runs while the stack is stopped.
export function steps(action) {
  if (action === 'install') {
    return [
      { say: 'Stopping the stack (the data stays)', args: [...DEMO_FILES, 'down'] },
      { say: 'Starting the shell with the demo apps', args: [...DEMO_FILES, 'up', '-d', '--build'], down: true },
      { say: 'Adding the team app database users', args: [...DEMO_FILES, ...CREATE_USERS], retry: true },
    ];
  }
  if (action === 'remove') {
    return [
      { say: 'Stopping the stack and the demo apps (the data stays)', args: [...DEMO_FILES, 'down'] },
      { say: 'Starting the empty shell', args: [...SHELL_FILES, 'up', '-d'], down: true },
    ];
  }
  return null;
}

export function parseArgs(argv) {
  const known = new Set(['install', 'remove', '--podman']);
  const unknown = argv.filter((a) => !known.has(a));
  const actions = argv.filter((a) => a === 'install' || a === 'remove');
  if (unknown.length > 0 || actions.length !== 1) return null;
  return { action: actions[0], podman: argv.includes('--podman') };
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Runs one command; returns its exit status (null when it could not start).
export function runCommand(cmd, args, { quiet = false } = {}) {
  const result = spawnSync(cmd, args, { cwd: ROOT, stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8' });
  return { status: result.error ? null : result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`, error: result.error };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function main(argv, { run = runCommand, sleep = pause, log = console.log, err = console.error, retries = RETRIES, waitMs = RETRY_WAIT_MS } = {}) {
  const options = parseArgs(argv);
  if (!options) {
    err('Usage: node scripts/demo-apps.mjs install|remove [--podman]');
    return 2;
  }
  const [cmd, ...pre] = composeCli(options.podman);
  for (const step of steps(options.action)) {
    log(`${step.say}: ${[cmd, ...pre, ...step.args].join(' ')}`);
    let result = run(cmd, [...pre, ...step.args], { quiet: step.retry === true });
    for (let attempt = 1; step.retry && result.status !== 0 && attempt < retries; attempt++) {
      await sleep(waitMs);
      result = run(cmd, [...pre, ...step.args], { quiet: true });
    }
    if (step.retry && result.output) log(result.output.trimEnd());
    if (result.status !== 0) {
      err(result.status === null ? `Could not run ${cmd}: ${result.error?.message}` : `That step failed (exit ${result.status}). Nothing after it ran.`);
      if (step.down) err(`The stack is stopped now. Start the shell again with: ${[cmd, ...pre, ...SHELL_FILES, 'up', '-d'].join(' ')}`);
      return 1;
    }
  }
  log(options.action === 'install' ? 'Done: the demo apps are running. Open http://localhost:3000 and sign in.' : 'Done: the empty shell is running on http://localhost:3000.');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
