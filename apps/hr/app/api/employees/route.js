import { getDb } from '../../../lib/db.js';
import { listEmployees } from '../../../lib/employees.js';
import { jsonOrError } from '../../../lib/http.js';

export const dynamic = 'force-dynamic';

export function GET() {
  return jsonOrError(async () => listEmployees(await getDb()));
}
