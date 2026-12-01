import fs from 'node:fs';
import path from 'node:path';

// The app registry is a JSON file read while the portal runs, not at build time.
// Adding, moving or renaming a team app is an edit to that file: the portal
// notices the change on the next request, with no rebuild and no restart.
//
// Each entry: { id, name, path, origin }
//   path   - where the app lives in the portal, e.g. "/billing" (the app's basePath)
//   origin - where the portal's server reaches the app, e.g. "http://billing:3000"
export function registryFile(env = process.env) {
  return env.APPS_FILE ?? path.join(process.cwd(), 'config', 'apps.json');
}

// Returns a list of plain-words problems; empty means the registry is usable.
export function validateApps(apps) {
  if (!Array.isArray(apps)) return ['The registry must be a JSON array of apps.'];
  const problems = [];
  const ids = new Set();
  const paths = new Set();
  apps.forEach((app, n) => {
    const where = `App ${n + 1}`;
    if (!app || typeof app !== 'object') return problems.push(`${where} is not an object.`);
    if (typeof app.id !== 'string' || app.id === '') problems.push(`${where} has no id.`);
    else if (ids.has(app.id)) problems.push(`${where} repeats the id "${app.id}".`);
    else ids.add(app.id);
    if (typeof app.name !== 'string' || app.name === '') problems.push(`${where} has no name.`);
    if (typeof app.path !== 'string' || !/^\/[a-z0-9-]+$/.test(app.path)) {
      problems.push(`${where} needs a path like "/billing" (lowercase letters, digits and dashes).`);
    } else if (paths.has(app.path)) problems.push(`${where} repeats the path "${app.path}".`);
    else paths.add(app.path);
    if (typeof app.origin !== 'string' || !/^https?:\/\/[^/]+$/.test(app.origin)) {
      problems.push(`${where} needs an origin like "http://billing:3000" (no path, no trailing slash).`);
    }
  });
  return problems;
}

let cache = { file: null, mtimeMs: -1, apps: [] };

// Re-reads the file only when its modified time changes. A broken edit keeps
// the last good list running (and logs why), so a typo can't take the portal down.
export function loadApps({ file = registryFile(), fsImpl = fs, log = console.error } = {}) {
  let mtimeMs;
  try {
    mtimeMs = fsImpl.statSync(file).mtimeMs;
  } catch (err) {
    log(`App registry: cannot read ${file}:`, err.message);
    return cache.file === file ? cache.apps : [];
  }
  if (cache.file === file && cache.mtimeMs === mtimeMs) return cache.apps;

  let apps;
  try {
    apps = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
  } catch (err) {
    log(`App registry: ${file} is not valid JSON, keeping the previous list:`, err.message);
    return cache.file === file ? cache.apps : [];
  }
  const problems = validateApps(apps);
  if (problems.length > 0) {
    log(`App registry: ${file} has problems, keeping the previous list:\n- ${problems.join('\n- ')}`);
    return cache.file === file ? cache.apps : [];
  }
  cache = { file, mtimeMs, apps };
  return apps;
}

export function resetRegistryForTests() {
  cache = { file: null, mtimeMs: -1, apps: [] };
}

// Which app owns this URL path, if any. "/billing" and "/billing/x" match; "/billingx" does not.
export function matchApp(apps, pathname) {
  return apps.find((app) => pathname === app.path || pathname.startsWith(`${app.path}/`)) ?? null;
}

// The menu every app shows. Team apps fetch it from /api/nav at runtime.
export function navFor(apps) {
  return [{ name: 'Home', href: '/' }, ...apps.map((app) => ({ name: app.name, href: app.path }))];
}

export function widgetUrl(app) {
  return `${app.origin}${app.path}/api/widget`;
}
