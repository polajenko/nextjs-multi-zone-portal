import { getDb } from '../../../lib/db.js';
import { listEmployees } from '../../../lib/employees.js';
import { jsonOrError } from '../../../lib/http.js';

export const dynamic = 'force-dynamic';

// GET /hr/api/admin: a head count per team. A demonstration of an admin-only
// path: access.js lets only the admin role through.
export function GET() {
  return jsonOrError(async () => {
    const byTeam = {};
    for (const e of await listEmployees(await getDb())) byTeam[e.team] = (byTeam[e.team] ?? 0) + 1;
    return { byTeam };
  });
}
