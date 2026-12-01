import { BASE_PATH } from './base.js';
import { seedIfEmpty } from './db.js';
import { formatDollars } from './format.js';

export const SEED_INVOICES = [
  { number: 'INV-1001', customer: 'Acme Corp', amount: 1200, status: 'paid' },
  { number: 'INV-1002', customer: 'Globex', amount: 860, status: 'unpaid' },
  { number: 'INV-1003', customer: 'Initech', amount: 4300, status: 'overdue' },
  { number: 'INV-1004', customer: 'Umbrella', amount: 150, status: 'unpaid' },
  { number: 'INV-1005', customer: 'Hooli', amount: 2750, status: 'paid' },
  { number: 'INV-1006', customer: 'Stark Industries', amount: 9900, status: 'overdue' },
];

export async function listInvoices(db) {
  const invoices = db.collection('invoices');
  await seedIfEmpty(invoices, SEED_INVOICES, 'number');
  return invoices.find({}, { projection: { _id: 0 } }).sort({ number: 1 }).toArray();
}

// A short summary that any host page can show. It follows the published widget format, version 1 (see README).
export function buildWidget(invoices) {
  const unpaid = invoices.filter((i) => i.status === 'unpaid');
  const overdue = invoices.filter((i) => i.status === 'overdue');
  const owed = [...unpaid, ...overdue].reduce((sum, i) => sum + i.amount, 0);
  return {
    version: 1,
    title: 'Billing',
    kind: 'metric-list',
    link: BASE_PATH,
    items: [
      { label: 'Unpaid invoices', value: unpaid.length, href: `${BASE_PATH}?status=unpaid` },
      { label: 'Overdue invoices', value: overdue.length, href: `${BASE_PATH}?status=overdue` },
      { label: 'Amount owed', value: formatDollars(owed) },
    ],
  };
}
