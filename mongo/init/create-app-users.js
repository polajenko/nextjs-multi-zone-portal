// Runs once, inside the mongo container, when its data volume is empty (the
// official image runs every .js file in /docker-entrypoint-initdb.d as the root
// user). Creates one user per app, allowed to read and write only that app's
// own database, so no app can read or change another app's data, or the
// portal's access grants.
//
// Each password comes from the mongo container's environment, e.g.
// BILLING_DB_PASSWORD for the "billing" user and database (see compose.yaml).
// A user whose password is missing is skipped with a message, never created
// without one. To apply a change, recreate the volume: docker compose down -v.
const APP_DATABASES = ['portal', 'billing', 'hr', 'support'];

function createAppUsers(mongo, env, log) {
  const created = [];
  for (const name of APP_DATABASES) {
    const pwd = env[`${name.toUpperCase()}_DB_PASSWORD`];
    if (!pwd) {
      log(`create-app-users: no ${name.toUpperCase()}_DB_PASSWORD, so no "${name}" user was created.`);
      continue;
    }
    mongo.getSiblingDB(name).createUser({ user: name, pwd, roles: [{ role: 'readWrite', db: name }] });
    created.push(name);
  }
  return created;
}

// In mongosh, `db` and `process` exist; in tests the file is run with fakes.
createAppUsers(db, process.env, print);
