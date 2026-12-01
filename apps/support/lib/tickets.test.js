import assert from 'node:assert/strict';
import { test } from 'vitest';
import { SEED_TICKETS, buildWidget, listTickets } from './tickets.js';

test('buildWidget lists only open urgent tickets', () => {
  const widget = buildWidget(SEED_TICKETS);
  assert.equal(widget.version, 1);
  assert.equal(widget.kind, 'list');
  assert.equal(widget.title, 'Urgent tickets (2)');
  assert.deepEqual(widget.items, [
    { label: 'T-101: Cannot log in from the mobile app', href: '/support#T-101' },
    { label: 'T-103: Checkout page times out', href: '/support#T-103' },
  ]);
});

test('buildWidget caps the list but still counts every urgent ticket in the title', () => {
  const many = Array.from({ length: 5 }, (_, n) => ({
    id: `T-${n}`,
    title: 'x',
    priority: 'urgent',
    status: 'open',
  }));
  const widget = buildWidget(many, 3);
  assert.equal(widget.title, 'Urgent tickets (5)');
  assert.equal(widget.items.length, 3);
});

test('buildWidget returns an empty list with a message when nothing is urgent', () => {
  const widget = buildWidget([{ id: 'T-1', title: 'x', priority: 'normal', status: 'open' }]);
  assert.deepEqual(widget.items, []);
  assert.equal(widget.title, 'Urgent tickets (0)');
  assert.equal(widget.empty, 'No urgent tickets open.');
});

test('listTickets seeds the collection, hides _id and sorts by id', async () => {
  const seen = {};
  const db = {
    collection(name) {
      seen.name = name;
      return {
        countDocuments: async () => 0,
        createIndex: async () => {},
        bulkWrite: async (ops) => ((seen.seeded = ops.length), { upsertedCount: ops.length }),
        find(filter, options) {
          seen.find = { filter, options };
          return {
            sort(order) {
              seen.sort = order;
              return { toArray: async () => ['rows'] };
            },
          };
        },
      };
    },
  };
  assert.deepEqual(await listTickets(db), ['rows']);
  assert.equal(seen.name, 'tickets');
  assert.equal(seen.seeded, SEED_TICKETS.length);
  assert.deepEqual(seen.find, { filter: {}, options: { projection: { _id: 0 } } });
  assert.deepEqual(seen.sort, { id: 1 });
});
