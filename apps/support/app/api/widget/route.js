import { getDb } from '../../../lib/db.js';
import { jsonOrError } from '../../../lib/http.js';
import { buildWidget, listTickets } from '../../../lib/tickets.js';

export const dynamic = 'force-dynamic';

export function GET() {
  return jsonOrError(async () => buildWidget(await listTickets(await getDb())));
}
