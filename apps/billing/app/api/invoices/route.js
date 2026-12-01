import { getDb } from '../../../lib/db.js';
import { jsonOrError } from '../../../lib/http.js';
import { listInvoices } from '../../../lib/invoices.js';

export const dynamic = 'force-dynamic';

export function GET() {
  return jsonOrError(async () => listInvoices(await getDb()));
}
