#!/usr/bin/env node
// Builds the four images and pushes them to a container registry.
//
//   node scripts/publish-images.mjs --registry registry.example.com/team
//   node scripts/publish-images.mjs --registry registry.example.com/team --tag v1 --platform linux/amd64
//   node scripts/publish-images.mjs --registry localhost:5001/test --podman --insecure --only portal
//   add --dry-run to print the commands without running them
//
// Images are named <registry>/portal-demo-<name>:<tag> (portal, billing, hr,
// support). The default tag is the short git commit, and the script refuses to
// run on a dirty working tree (--allow-dirty overrides) so a tag always matches
// its code. It never handles passwords: run `docker login` / `podman login`
// yourself first. Commands run without a shell (argument arrays), so the
// registry text can never be executed.
// It finishes by printing a kustomize `images:` block for your own overlay, so
// no registry name has to be committed to this repository.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const IMAGES = [
  { key: 'portal', dir: 'portal', kustomize: 'portal-image' },
  { key: 'billing', dir: 'apps/billing', kustomize: 'billing-image' },
  { key: 'hr', dir: 'apps/hr', kustomize: 'hr-image' },
  { key: 'support', dir: 'apps/support', kustomize: 'support-image' },
];

const REGISTRY_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/;
const TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const PLATFORM_RE = /^[a-z0-9]+\/[a-z0-9]+(?:\/[a-z0-9]+)?$/;

export const USAGE = `Usage: node scripts/publish-images.mjs --registry <host[:port][/path]> [options]
  --tag <tag>          image tag (default: short git commit)
  --platform <os/arch> pass to build, e.g. linux/amd64 (default: this machine)
  --only a,b           only these images: ${IMAGES.map((i) => i.key).join(', ')}
  --podman             use podman instead of docker
  --insecure           push without TLS (podman only; local test registries)
  --allow-dirty        allow uncommitted changes
  --dry-run            print the commands, run nothing
Log in first yourself: docker login <registry> (or podman login).`;

export function parseArgs(argv) {
  const o = { registry: null, tag: null, platform: null, only: null, podman: false, insecure: false, allowDirty: false, dryRun: false };
  const value = (i, name) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${name} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--registry') o.registry = value(i++, a);
    else if (a === '--tag') o.tag = value(i++, a);
    else if (a === '--platform') o.platform = value(i++, a);
    else if (a === '--only') o.only = value(i++, a).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--podman') o.podman = true;
    else if (a === '--insecure') o.insecure = true;
    else if (a === '--allow-dirty') o.allowDirty = true;
    else if (a === '--dry-run') o.dryRun = true;
    else throw new Error(`unknown option: ${a}`);
  }
  if (!o.registry) throw new Error('--registry is required');
  o.registry = o.registry.replace(/\/+$/, '');
  if (!REGISTRY_RE.test(o.registry)) {
    throw new Error(`invalid registry "${o.registry}": use lowercase host[:port][/path], no scheme, spaces or quotes`);
  }
  if (o.tag !== null && !TAG_RE.test(o.tag)) throw new Error(`invalid tag "${o.tag}"`);
  if (o.platform !== null && !PLATFORM_RE.test(o.platform)) throw new Error(`invalid platform "${o.platform}": expected like linux/amd64`);
  if (o.insecure && !o.podman) throw new Error('--insecure only works with --podman (for docker, add the registry to insecure-registries in the daemon settings)');
  if (o.only) {
    const bad = o.only.filter((k) => !IMAGES.some((i) => i.key === k));
    if (bad.length || o.only.length === 0) throw new Error(`unknown image(s): ${bad.join(', ') || '(none given)'}; choose from ${IMAGES.map((i) => i.key).join(', ')}`);
  }
  return o;
}

export function imageName(registry, key, tag) {
  return `${registry}/portal-demo-${key}:${tag}`;
}

export function planCommands(o, tag) {
  const cli = o.podman ? 'podman' : 'docker';
  const chosen = IMAGES.filter((i) => !o.only || o.only.includes(i.key));
  const steps = [];
  for (const img of chosen) {
    const name = imageName(o.registry, img.key, tag);
    const build = ['build', '--tag', name];
    if (o.platform) build.push('--platform', o.platform);
    build.push(img.dir);
    const push = ['push'];
    if (o.insecure) push.push('--tls-verify=false');
    push.push(name);
    steps.push({ img, name, cmds: [[cli, ...build], [cli, ...push]] });
  }
  return steps;
}

export function kustomizeBlock(steps) {
  const lines = ['images:'];
  for (const s of steps) {
    const at = s.name.lastIndexOf(':');
    lines.push(`  - name: ${s.img.kustomize}`, `    newName: ${s.name.slice(0, at)}`, `    newTag: "${s.name.slice(at + 1)}"`);
  }
  return lines.join('\n');
}

export function gitState(run) {
  const dirty = run(['git', 'status', '--porcelain', '--untracked-files=normal']);
  const rev = run(['git', 'rev-parse', '--short', 'HEAD']);
  if (dirty.status !== 0 || rev.status !== 0) throw new Error('could not read git state (run from the repository, with at least one commit)');
  return { dirty: dirty.stdout.trim() !== '', commit: rev.stdout.trim() };
}

const capture = (cmd) => spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8' });
const stream = (cmd) => spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit' });

// `deps` lets tests replace git, the build tool and the output.
export function main(argv, deps = {}) {
  const { capture: cap = capture, stream: str = stream, log = console.log } = deps;
  const o = parseArgs(argv);
  const git = gitState(cap);
  if (git.dirty && !o.allowDirty) {
    throw new Error('the working tree has uncommitted changes, so the tag would not match the code. Commit them, or pass --allow-dirty.');
  }
  const tag = o.tag ?? git.commit;
  const steps = planCommands(o, tag);
  const pushed = [];
  for (const s of steps) {
    for (const cmd of s.cmds) {
      log(`${o.dryRun ? '[dry run] ' : '+ '}${cmd.join(' ')}`);
      if (o.dryRun) continue;
      const r = str(cmd);
      if (r.error || r.status !== 0) {
        throw new Error(`${cmd[0]} ${cmd[1]} failed for ${s.name}${r.error ? `: ${r.error.message}` : ` (exit ${r.status})`}. Nothing after it ran.`);
      }
    }
    pushed.push(s.name);
  }
  log(o.dryRun ? '\nWould push:' : '\nPushed:');
  const listed = o.dryRun ? steps.map((s) => s.name) : pushed;
  for (const n of listed) log(`  ${n}`);
  log('\nTo deploy these, put this in your own kustomization (outside git) that lists k8s/shell or k8s/demo under resources:\n');
  log(kustomizeBlock(steps));
  return { tag, pushed: listed };
}

export function cli(argv, deps = {}) {
  const { out = console.log, err = console.error } = deps;
  try {
    if (argv.includes('--help') || argv.includes('-h')) out(USAGE);
    else main(argv, deps);
    return 0;
  } catch (e) {
    err(`publish-images: ${e.message}\n\n${USAGE}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  process.exit(cli(process.argv.slice(2)));
}
