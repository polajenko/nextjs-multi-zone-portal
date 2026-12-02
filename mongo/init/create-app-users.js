// Runs inside the mongo container as the root user. Mongo runs it by itself
// once, when its data volume is empty (the official image runs every .js file
// in /docker-entrypoint-initdb.d). `node scripts/demo-apps.mjs install` runs it
// again on a running shell, to add the team app users. Creates one user per
// app, allowed to read and write only that app's own database, so no app can
// read or change another app's data, or the portal's access grants.
//
// Each password comes from the mongo container's environment, e.g.
// BILLING_DB_PASSWORD for the "billing" user and database (see compose.yaml
// and compose.apps.yaml). A user whose password is missing is skipped with a
// message, never created without one. A user that already exists is left as
// it is, so running it again is safe; to change a password, recreate the
// volume (docker compose down -v).
const APP_DATABASES = ['portal', 'billing', 'hr', 'support'];

function createAppUsers(mongo, env, log) {
  const created = [];
  for (const name of APP_DATABASES) {
    const pwd = env[`${name.toUpperCase()}_DB_PASSWORD`];
    if (!pwd) {
      log(`create-app-users: no ${name.toUpperCase()}_DB_PASSWORD, so no "${name}" user was created.`);
      continue;
    }
    const database = mongo.getSiblingDB(name);
    if (database.getUser(name)) {
      log(`create-app-users: "${name}" user exists, left as it is.`);
      continue;
    }
    try {
      database.createUser({ user: name, pwd, roles: [{ role: 'readWrite', db: name }] });
    } catch (err) {
      // 51003: made a moment ago by Mongo's own first-start run of this script.
      if (err.code !== 51003) throw err;
      log(`create-app-users: "${name}" user exists, left as it is.`);
      continue;
    }
    created.push(name);
  }
  return created;
}

// In mongosh, `db` and `process` exist; in tests the file is run with fakes.
createAppUsers(db, process.env, print);
