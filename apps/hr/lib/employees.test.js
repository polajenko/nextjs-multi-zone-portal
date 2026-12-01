import assert from 'node:assert/strict';
import { test } from 'vitest';
import { SEED_EMPLOYEES, buildWidget, listEmployees } from './employees.js';

test('buildWidget counts employees by status', () => {
  const widget = buildWidget(SEED_EMPLOYEES);
  assert.equal(widget.version, 1);
  assert.equal(widget.kind, 'metric-list');
  assert.equal(widget.link, '/hr');
  assert.deepEqual(widget.items, [
    { label: 'Active employees', value: 4, href: '/hr?status=active' },
    { label: 'On leave', value: 1, href: '/hr?status=on-leave' },
    { label: 'Starting soon', value: 2, href: '/hr?status=starting' },
  ]);
});

test('buildWidget shows zeros when there are no employees', () => {
  assert.deepEqual(buildWidget([]).items.map((i) => i.value), [0, 0, 0]);
});

test('listEmployees seeds the collection, hides _id and sorts by name', async () => {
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
  assert.deepEqual(await listEmployees(db), ['rows']);
  assert.equal(seen.name, 'employees');
  assert.equal(seen.seeded, SEED_EMPLOYEES.length);
  assert.deepEqual(seen.find, { filter: {}, options: { projection: { _id: 0 } } });
  assert.deepEqual(seen.sort, { name: 1 });
});
