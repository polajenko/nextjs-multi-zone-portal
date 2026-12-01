import { BASE_PATH } from './base.js';
import { seedIfEmpty } from './db.js';

export const SEED_EMPLOYEES = [
  { email: 'ada@example.com', name: 'Ada Lovelace', team: 'Engineering', status: 'active' },
  { email: 'grace@example.com', name: 'Grace Hopper', team: 'Engineering', status: 'active' },
  { email: 'alan@example.com', name: 'Alan Turing', team: 'Research', status: 'on-leave' },
  { email: 'katherine@example.com', name: 'Katherine Johnson', team: 'Finance', status: 'active' },
  { email: 'linus@example.com', name: 'Linus Torvalds', team: 'Engineering', status: 'starting' },
  { email: 'margaret@example.com', name: 'Margaret Hamilton', team: 'Support', status: 'active' },
  { email: 'tim@example.com', name: 'Tim Berners-Lee', team: 'Research', status: 'starting' },
];

export async function listEmployees(db) {
  const employees = db.collection('employees');
  await seedIfEmpty(employees, SEED_EMPLOYEES, 'email');
  return employees.find({}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray();
}

// A short summary that any host page can show. It follows the published widget format, version 1 (see README).
export function buildWidget(employees) {
  const count = (status) => employees.filter((e) => e.status === status).length;
  return {
    version: 1,
    title: 'People',
    kind: 'metric-list',
    link: BASE_PATH,
    items: [
      { label: 'Active employees', value: count('active'), href: `${BASE_PATH}?status=active` },
      { label: 'On leave', value: count('on-leave'), href: `${BASE_PATH}?status=on-leave` },
      { label: 'Starting soon', value: count('starting'), href: `${BASE_PATH}?status=starting` },
    ],
  };
}
