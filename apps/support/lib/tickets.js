import { BASE_PATH } from './base.js';
import { seedIfEmpty } from './db.js';

export const SEED_TICKETS = [
  { id: 'T-101', title: 'Cannot log in from the mobile app', priority: 'urgent', status: 'open' },
  { id: 'T-102', title: 'Invoice PDF shows the wrong address', priority: 'normal', status: 'open' },
  { id: 'T-103', title: 'Checkout page times out', priority: 'urgent', status: 'open' },
  { id: 'T-104', title: 'Request: dark mode for reports', priority: 'normal', status: 'closed' },
  { id: 'T-105', title: 'Password reset email never arrives', priority: 'high', status: 'open' },
  { id: 'T-106', title: 'Export to CSV drops the last row', priority: 'high', status: 'closed' },
  { id: 'T-107', title: 'Payments failing for EU cards', priority: 'urgent', status: 'closed' },
];

export async function listTickets(db) {
  const tickets = db.collection('tickets');
  await seedIfEmpty(tickets, SEED_TICKETS, 'id');
  return tickets.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray();
}

// A short summary that any host page can show. It follows the published widget format,
// version 1 (see README), using the "list" kind.
export function buildWidget(tickets, max = 3) {
  const urgent = tickets.filter((t) => t.status === 'open' && t.priority === 'urgent');
  return {
    version: 1,
    title: `Urgent tickets (${urgent.length})`,
    kind: 'list',
    link: BASE_PATH,
    items: urgent.slice(0, max).map((t) => ({ label: `${t.id}: ${t.title}`, href: `${BASE_PATH}#${t.id}` })),
    empty: 'No urgent tickets open.',
  };
}
