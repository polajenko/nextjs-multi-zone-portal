// THE PORTAL ACCESS HOOK. Replace this function with your own rules.
//
// Called with the signed-in user ({ sub, name, roles }), the apps from
// config/apps.json and { db } (the portal's own Mongo database). Returns the
// apps this user may open. The portal uses the answer for routing (proxy.js),
// the menu (/api/nav) and the home page tiles, and caches it for about a minute.
//
// If this throws or the database can't be reached, the user gets no apps and a
// "try again" message: the portal never opens the door when the check fails.
// Returning an app that is not in `apps` has no effect.
//
// This example allows an app when:
//   - its apps.json entry lists no `roles`, or
//   - the user has one of its `roles`, or
//   - the portal database has an active, unexpired grant in `app_access`:
//     { userId: "dave", appId: "support", active: true, expiresAt?: Date }
export async function allowedApps(user, apps, { db, now = new Date() }) {
  const grants = await db.collection('app_access').find({ userId: user.sub, active: true }).toArray();
  const granted = new Set(
    grants.filter((g) => g.expiresAt === undefined || g.expiresAt === null || notExpired(g.expiresAt, now)).map((g) => g.appId),
  );
  return apps.filter(
    (app) => !app.roles || app.roles.length === 0 || app.roles.some((role) => user.roles.includes(role)) || granted.has(app.id),
  );
}

// An expiry date that can't be read counts as expired.
function notExpired(expiresAt, now) {
  const at = new Date(expiresAt).getTime();
  return Number.isFinite(at) && at > now.getTime();
}
