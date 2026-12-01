import assert from 'node:assert/strict';
import { test } from 'vitest';
import { formatDollars } from './format.js';
import { SEED_INVOICES, buildWidget, listInvoices } from './invoices.js';

test('buildWidget counts unpaid and overdue invoices and sums what is owed', () => {
  const widget = buildWidget(SEED_INVOICES);
  assert.equal(widget.version, 1);
  assert.equal(widget.kind, 'metric-list');
  assert.equal(widget.link, '/billing');
  assert.deepEqual(widget.items, [
    { label: 'Unpaid invoices', value: 2, href: '/billing?status=unpaid' },
    { label: 'Overdue invoices', value: 2, href: '/billing?status=overdue' },
    { label: 'Amount owed', value: '$15,210' },
  ]);
});

test('buildWidget shows zeros when there are no invoices', () => {
  const values = buildWidget([]).items.map((i) => i.value);
  assert.deepEqual(values, [0, 0, '$0']);
});

test('formatDollars adds a dollar sign and thousands separators', () => {
  assert.equal(formatDollars(1234567), '$1,234,567');
  assert.equal(formatDollars(0), '$0');
});

test('listInvoices seeds the collection, hides _id and sorts by number', async () => {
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
  assert.deepEqual(await listInvoices(db), ['rows']);
  assert.equal(seen.name, 'invoices');
  assert.equal(seen.seeded, SEED_INVOICES.length);
  assert.deepEqual(seen.find, { filter: {}, options: { projection: { _id: 0 } } });
  assert.deepEqual(seen.sort, { number: 1 });
});
