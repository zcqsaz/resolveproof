import { privacy } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';

const CYCLE_MS = 7 * 24 * 60 * 60 * 1000;
const LAST_REPORT_KEY = 'privacy:last-report';

export async function readRecords(store, prefix) {
  const records = [];
  let cursor;
  do {
    let query = store.query().where('key', WhereConditions.beginsWith(prefix)).limit(20);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany();
    records.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor);
  return records;
}

export async function runPrivacyReport(store, report, now = Date.now()) {
  const lastReport = await store.get(LAST_REPORT_KEY);
  if (lastReport && now - Date.parse(lastReport) < CYCLE_MS) return { skipped: true };

  const records = [
    ...await readRecords(store, 'receipt:'),
    ...await readRecords(store, 'receipt-log:')
  ];
  const signedBy = record => record.key.startsWith('receipt-log:') ? record.value : record.value?.latest;
  const oldestByAccount = new Map();
  for (const record of records) {
    const receipt = signedBy(record);
    const accountId = receipt?.signerAccountId;
    if (!accountId || accountId === 'unknown') continue;
    const signedAt = receipt.signedAt;
    const previous = oldestByAccount.get(accountId);
    if (!previous || Date.parse(signedAt) < Date.parse(previous)) oldestByAccount.set(accountId, signedAt);
  }

  const accounts = [...oldestByAccount].map(([accountId, updatedAt]) => ({ accountId, updatedAt }));
  const updates = accounts.length ? await report(accounts) : [];
  const erase = new Set(updates.filter(item => item.status === 'closed' || item.status === 'updated').map(item => item.accountId));
  let erasedRecords = 0;
  for (const record of records) {
    const receipt = signedBy(record);
    if (!erase.has(receipt?.signerAccountId)) continue;
    if (record.key.startsWith('receipt:')) {
      const current = (await store.get(record.key))?.latest;
      if (current?.signerAccountId !== receipt.signerAccountId || current?.signedAt !== receipt.signedAt) continue;
    }
    await store.delete(record.key);
    erasedRecords++;
  }
  if (accounts.length) await store.set(LAST_REPORT_KEY, new Date(now).toISOString());
  console.info('ResolveProof privacy cycle', JSON.stringify({ reportedAccounts: accounts.length, erasedAccounts: erase.size, erasedRecords }));
  return { reportedAccounts: accounts.length, erasedAccounts: erase.size };
}

export const reportStoredPersonalData = () => runPrivacyReport(kvs, accounts => privacy.reportPersonalData(accounts));
