import test from 'node:test';
import assert from 'node:assert/strict';
import { runPrivacyReport } from '../src/privacy.js';

const day = date => `2026-12-${date}T00:00:00.000Z`;
const receipt = (signerAccountId, signedAt) => ({ signerAccountId, signedAt });

function storage(entries) {
  const values = new Map(entries);
  let pages = 0;
  return {
    values,
    get: async key => values.get(key),
    set: async (key, value) => values.set(key, value),
    delete: async key => values.delete(key),
    get pages() { return pages; },
    query() {
      let prefix = '';
      let limit = 10;
      let offset = 0;
      const query = {
        where(_field, condition) { prefix = condition.values[0]; return query; },
        limit(value) { limit = value; return query; },
        cursor(value) { offset = Number(value); return query; },
        async getMany() {
          pages++;
          const matching = [...values].filter(([key]) => key.startsWith(prefix)).sort(([left], [right]) => left.localeCompare(right));
          const results = matching.slice(offset, offset + limit).map(([key, value]) => ({ key, value }));
          const nextCursor = offset + limit < matching.length ? String(offset + limit) : undefined;
          return { results, nextCursor };
        }
      };
      return query;
    }
  };
}

test('reports oldest signed data across both paginated stores and erases only closed/updated signers', async () => {
  const entries = [
    ['receipt:RPQ-1', { latest: receipt('alice', day('03')) }],
    ['receipt:RPQ-2', { latest: receipt('bob', day('02')) }],
    ['receipt:RPQ-3', { latest: receipt('cara', day('04')) }],
    ['receipt-log:RPQ-1:old', receipt('alice', day('01'))],
    ['receipt-log:RPQ-2:old', receipt('bob', day('01'))],
    ['receipt-log:RPQ-3:old', receipt('cara', day('03'))],
    ['receipt-log:RPQ-9:unknown', receipt('unknown', day('01'))],
    ...Array.from({ length: 105 }, (_, index) => [`receipt-log:RPQ-1:${String(index).padStart(3, '0')}`, receipt('alice', day('05'))])
  ];
  const store = storage(entries);
  let sent;
  const now = Date.parse(day('10'));
  const result = await runPrivacyReport(store, async accounts => {
    sent = accounts;
    return [{ accountId: 'alice', status: 'closed' }, { accountId: 'cara', status: 'updated' }];
  }, now);

  assert.deepEqual(new Map(sent.map(item => [item.accountId, item.updatedAt])), new Map([['alice', day('01')], ['bob', day('01')], ['cara', day('03')]]));
  assert.ok(store.pages >= 3);
  assert.deepEqual(result, { reportedAccounts: 3, erasedAccounts: 2 });
  assert.equal([...store.values.keys()].some(key => key.startsWith('receipt:RPQ-1') || key.startsWith('receipt-log:RPQ-1:') || key.startsWith('receipt:RPQ-3') || key.startsWith('receipt-log:RPQ-3:')), false);
  assert.ok(store.values.has('receipt:RPQ-2'));
  assert.ok(store.values.has('receipt-log:RPQ-2:old'));
  assert.ok(store.values.has('receipt-log:RPQ-9:unknown'));
  assert.equal(store.values.get('privacy:last-report'), day('10'));

  let repeated = false;
  assert.deepEqual(await runPrivacyReport(store, async () => { repeated = true; return []; }, now + 24 * 60 * 60 * 1000), { skipped: true });
  assert.equal(repeated, false);
  assert.deepEqual(await runPrivacyReport(store, async () => { repeated = true; return []; }, now + 7 * 24 * 60 * 60 * 1000 - 60 * 1000), { skipped: true });
  assert.equal(repeated, false);
  await runPrivacyReport(store, async accounts => { repeated = true; assert.deepEqual(accounts, [{ accountId: 'bob', updatedAt: day('01') }]); return []; }, now + 7 * 24 * 60 * 60 * 1000 + 59 * 60 * 1000);
  assert.equal(repeated, true);
});

test('failed reporting leaves receipts and the cycle checkpoint available for retry', async () => {
  const store = storage([['receipt:RPQ-1', { latest: receipt('alice', day('01')) }]]);
  await assert.rejects(runPrivacyReport(store, async () => { throw new Error('report unavailable'); }, Date.parse(day('10'))), /report unavailable/);
  assert.ok(store.values.has('receipt:RPQ-1'));
  assert.equal(store.values.has('privacy:last-report'), false);
});

test('an empty store does not defer reporting of its first later signer', async () => {
  const store = storage([]);
  let sent = 0;
  const report = async accounts => { sent++; assert.equal(accounts.length, 1); return []; };
  await runPrivacyReport(store, report, Date.parse(day('01')));
  assert.equal(sent, 0);
  assert.equal(store.values.has('privacy:last-report'), false);
  store.values.set('receipt:RPQ-4', { latest: receipt('dana', day('02')) });
  await runPrivacyReport(store, report, Date.parse(day('02')));
  assert.equal(sent, 1);
});

test('a new owner signing while privacy reporting runs keeps their mutable latest receipt', async () => {
  const store = storage([
    ['receipt:RPQ-1', { latest: receipt('alice', day('01')) }],
    ['receipt-log:RPQ-1:alice', receipt('alice', day('01'))]
  ]);
  await runPrivacyReport(store, async accounts => {
    assert.deepEqual(accounts, [{ accountId: 'alice', updatedAt: day('01') }]);
    store.values.set('receipt:RPQ-1', { latest: receipt('bob', day('02')) });
    store.values.set('receipt-log:RPQ-1:bob', receipt('bob', day('02')));
    return [{ accountId: 'alice', status: 'closed' }];
  }, Date.parse(day('03')));
  assert.equal(store.values.get('receipt:RPQ-1').latest.signerAccountId, 'bob');
  assert.equal(store.values.has('receipt-log:RPQ-1:alice'), false);
  assert.equal(store.values.has('receipt-log:RPQ-1:bob'), true);
});
