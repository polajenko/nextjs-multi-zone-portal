import { getDb } from '../../../lib/db.js';
import { jsonOrError } from '../../../lib/http.js';
import { listTickets } from '../../../lib/tickets.js';

export const dynamic = 'force-dynamic';

export function GET() {
  return jsonOrError(async () => listTickets(await getDb()));
}
