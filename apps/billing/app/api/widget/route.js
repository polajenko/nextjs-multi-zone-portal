import { getDb } from '../../../lib/db.js';
import { jsonOrError } from '../../../lib/http.js';
import { buildWidget, listInvoices } from '../../../lib/invoices.js';

export const dynamic = 'force-dynamic';

export function GET() {
  return jsonOrError(async () => buildWidget(await listInvoices(await getDb())));
}
