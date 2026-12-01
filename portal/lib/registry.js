import fs from 'node:fs';
import path from 'node:path';

// The app registry is a JSON file read while the portal runs, not at build time.
// Adding, moving or renaming a team app is an edit to that file: the portal
// notices the change on the next request, with no rebuild and no restart.
//
// Each entry: { id, name, path, origin, roles? }
//   path   - where the app lives in the portal, e.g. "/billing" (the app's basePath)
//   origin - where the portal's server reaches the app, e.g. "http://billing:3000"
//   roles  - optional; the example access hook (access/policy.js) lets users with
//            one of these roles in. No roles means every signed-in user.
export function registryFile(env = process.env) {
  return env.APPS_FILE ?? path.join(process.cwd(), 'config', 'apps.json');
}

// Paths the portal keeps for itself, so no team app can take them over.
const RESERVED_PATHS = new Set(['/api', '/sign-in']);
// An app id becomes the audience of that app's tokens, so it may never be the
// audience of the portal's own session token (see lib/jwt.js).
const RESERVED_IDS = new Set(['portal-session']);

function isOrigin(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}

// Returns a list of plain-words problems; empty means the registry is usable.
export function validateApps(apps) {
  if (!Array.isArray(apps)) return ['The registry must be a JSON array of apps.'];
  const problems = [];
  const seen = { id: new Set(), path: new Set() };
  const unique = (where, field, value) => {
    if (seen[field].has(value)) problems.push(`${where} repeats the ${field} "${value}".`);
    seen[field].add(value);
  };
  apps.forEach((app, n) => {
    const where = `App ${n + 1}`;
    if (!app || typeof app !== 'object') return problems.push(`${where} is not an object.`);
    if (typeof app.id !== 'string' || !/^[a-z0-9-]+$/.test(app.id)) {
      problems.push(`${where} needs an id like "billing" (lowercase letters, digits and dashes).`);
    } else if (RESERVED_IDS.has(app.id)) problems.push(`${where} uses the id "${app.id}", which the portal keeps for itself.`);
    else unique(where, 'id', app.id);
    if (typeof app.name !== 'string' || app.name === '') problems.push(`${where} has no name.`);
    if (typeof app.path !== 'string' || !/^\/[a-z0-9-]+$/.test(app.path)) {
      problems.push(`${where} needs a path like "/billing" (lowercase letters, digits and dashes).`);
    } else if (RESERVED_PATHS.has(app.path)) problems.push(`${where} uses "${app.path}", which the portal keeps for itself.`);
    else unique(where, 'path', app.path);
    if (!isOrigin(app.origin)) {
      problems.push(`${where} needs an origin like "http://billing:3000" (no path, no trailing slash).`);
    }
    if (app.roles !== undefined && !(Array.isArray(app.roles) && app.roles.every((r) => typeof r === 'string' && r !== ''))) {
      problems.push(`${where} has roles that are not a list of names like ["billing", "admin"].`);
    }
  });
  return problems;
}

const EMPTY = { file: null, mtimeMs: -1, apps: [] };
let cache = EMPTY;
let lastProblem = null; // remembers a bad file version so it is reported once, not on every request

// Re-reads the file only when its modified time changes. A broken edit keeps
// the last good list running (and logs why, once), so a typo can't take the portal down.
export function loadApps({ file = registryFile(), fsImpl = fs, log = console.error } = {}) {
  const keepLastGood = (key, ...message) => {
    if (lastProblem !== key) log(...message);
    lastProblem = key;
    return cache.file === file ? cache.apps : [];
  };

  let mtimeMs;
  try {
    mtimeMs = fsImpl.statSync(file).mtimeMs;
  } catch (err) {
    return keepLastGood(`${file}:missing`, `App registry: cannot read ${file}:`, err.message);
  }
  if (cache.file === file && cache.mtimeMs === mtimeMs) return cache.apps;
  const key = `${file}:${mtimeMs}`;
  if (lastProblem === key) return keepLastGood(key);

  let apps;
  try {
    apps = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
  } catch (err) {
    return keepLastGood(key, `App registry: ${file} is not valid JSON, keeping the previous list:`, err.message);
  }
  const problems = validateApps(apps);
  if (problems.length > 0) {
    return keepLastGood(key, `App registry: ${file} has problems, keeping the previous list:\n- ${problems.join('\n- ')}`);
  }
  cache = { file, mtimeMs, apps };
  lastProblem = null;
  return apps;
}

export function resetRegistryForTests() {
  cache = EMPTY;
  lastProblem = null;
}

// Which app owns this URL path, if any. "/billing" and "/billing/x" match; "/billingx" does not.
export function matchApp(apps, pathname) {
  return apps.find((app) => pathname === app.path || pathname.startsWith(`${app.path}/`)) ?? null;
}

// The portal menu. The menu script (lib/portal-bar.js) fetches it from /api/nav.
export function navFor(apps) {
  return [{ name: 'Home', href: '/' }, ...apps.map((app) => ({ name: app.name, href: app.path }))];
}

export function widgetUrl(app) {
  return `${app.origin}${app.path}/api/widget`;
}
