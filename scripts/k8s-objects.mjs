#!/usr/bin/env node
// Prints the Kubernetes objects that k8s/ can't hold itself, because they come
// from files outside it: the Secrets (from the git-ignored .env) and the
// ConfigMaps made from repository files. Pipe it to kubectl:
//
//   node scripts/k8s-objects.mjs shell | kubectl apply -f -   # before: kubectl apply -k k8s/shell
//   node scripts/k8s-objects.mjs demo  | kubectl apply -f -   # before: kubectl apply -k k8s/demo
//
// shell: portal-secrets (with LDAP_BIND_PASSWORD when .env has it), mongo-secrets,
//        and mongo-init (mongo/init/create-app-users.js).
// demo:  the demo apps' Secrets and portal-demo-config (demo/portal-config).
// The output is JSON, which kubectl reads as YAML. It holds secrets: don't save it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// The label `kubectl delete ... -l portal-demo/part=demo-apps` uses to take the demo away.
export const DEMO_LABEL = { 'portal-demo/part': 'demo-apps' };

// KEY=value lines; comments and blank lines skipped.
export function parseEnv(text) {
  const env = {};
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2];
  }
  return env;
}

const secret = (name, stringData, labels) => ({ apiVersion: 'v1', kind: 'Secret', metadata: { name, ...(labels && { labels }) }, type: 'Opaque', stringData });
const configMap = (name, data, labels) => ({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, ...(labels && { labels }) }, data });
const mongoUrl = (user, password) => `mongodb://${user}:${password}@mongo:27017/?authSource=${user}`;

// Every .env value an action needs; a missing one is an error, never an empty secret.
export const NEEDS = {
  shell: ['AUTH_TOKEN_SECRET', 'MONGO_ROOT_PASSWORD', 'PORTAL_DB_PASSWORD'],
  demo: ['MONGO_ROOT_PASSWORD', 'BILLING_DB_PASSWORD', 'HR_DB_PASSWORD', 'SUPPORT_DB_PASSWORD', 'BILLING_APP_TOKEN_KEY', 'HR_APP_TOKEN_KEY'],
};

// `read(relativePath)` returns a repository file's text.
export function objects(action, env, read) {
  const missing = NEEDS[action].filter((key) => !env[key]);
  if (missing.length > 0) throw new Error(`.env has no ${missing.join(', ')}. Run node scripts/setup-env.mjs (or add them).`);
  if (action === 'shell') {
    return [
      secret('portal-secrets', {
        AUTH_TOKEN_SECRET: env.AUTH_TOKEN_SECRET,
        MONGO_URL: mongoUrl('portal', env.PORTAL_DB_PASSWORD),
        // Optional: the LDAP service account's password, when .env has one.
        ...(env.LDAP_BIND_PASSWORD && { LDAP_BIND_PASSWORD: env.LDAP_BIND_PASSWORD }),
      }),
      secret('mongo-secrets', { MONGO_INITDB_ROOT_PASSWORD: env.MONGO_ROOT_PASSWORD, PORTAL_DB_PASSWORD: env.PORTAL_DB_PASSWORD }),
      configMap('mongo-init', { 'create-app-users.js': read('mongo/init/create-app-users.js') }),
    ];
  }
  const files = ['apps.json', 'demo-users.json', 'demo-grants.json'];
  return [
    secret('demo-mongo-secrets', {
      MONGO_INITDB_ROOT_PASSWORD: env.MONGO_ROOT_PASSWORD,
      BILLING_DB_PASSWORD: env.BILLING_DB_PASSWORD,
      HR_DB_PASSWORD: env.HR_DB_PASSWORD,
      SUPPORT_DB_PASSWORD: env.SUPPORT_DB_PASSWORD,
    }, DEMO_LABEL),
    secret('billing-secrets', { MONGO_URL: mongoUrl('billing', env.BILLING_DB_PASSWORD), APP_TOKEN_KEY: env.BILLING_APP_TOKEN_KEY }, DEMO_LABEL),
    secret('hr-secrets', { MONGO_URL: mongoUrl('hr', env.HR_DB_PASSWORD), APP_TOKEN_KEY: env.HR_APP_TOKEN_KEY }, DEMO_LABEL),
    secret('support-secrets', { MONGO_URL: mongoUrl('support', env.SUPPORT_DB_PASSWORD) }, DEMO_LABEL),
    configMap('portal-demo-config', Object.fromEntries(files.map((f) => [f, read(`demo/portal-config/${f}`)])), DEMO_LABEL),
  ];
}

export function main(argv, { root = ROOT, readFile = readFileSync, out = console.log, err = console.error } = {}) {
  const action = argv[0];
  if (argv.length !== 1 || !(action in NEEDS)) {
    err('Usage: node scripts/k8s-objects.mjs shell|demo | kubectl apply -f -');
    return 2;
  }
  try {
    const env = parseEnv(readFile(path.join(root, '.env'), 'utf8'));
    const list = objects(action, env, (file) => readFile(path.join(root, file), 'utf8'));
    out(JSON.stringify({ apiVersion: 'v1', kind: 'List', items: list }, null, 2));
    return 0;
  } catch (e) {
    err(e.code === 'ENOENT' ? `Missing ${e.path}. Run node scripts/setup-env.mjs first.` : e.message);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
