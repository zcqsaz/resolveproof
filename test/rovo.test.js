import test from 'node:test';
import assert from 'node:assert/strict';
import api from '@forge/api';
import { kvs } from '@forge/kvs';
import { explainClosureEvidence } from '../src/rovo.js';

const site = 'https://resolveproof.atlassian.net';
const revision = '2026-12-01T11:00:00.000Z';
const note = 'Verified the cache TTL change on the checkout retry fixtures.';
const reason = 'Library loans guidance concerns library borrowers, not checkout services.';
const page = (title, createdAt = revision) => ({ title, status: 'current', version: { createdAt } });
const historicalIssue = (key, summary) => ({ key, fields: { summary } });

function mockForge(t, overrides = {}) {
  const issue = { key: 'RPQ-3', fields: { summary: 'Checkout retries time out', status: { name: 'Open', statusCategory: { key: 'new' } }, updated: revision, issuetype: { name: 'Bug' } } };
  const receipt = {
    signerName: 'Incident Owner', signerAccountId: 'private-account-id', signedAt: new Date().toISOString(), issueUpdated: revision,
    verificationNote: note, reviewedKeys: ['RPQ-1'], reviewedPages: [{ id: '42', updated: revision }],
    excludedPages: [{ id: '43', updated: revision, reason }],
    searchCoverage: { terms: ['checkout', 'retries', 'timeout'], confluenceTermsPerPage: 3, narrowed: true }
  };
  const data = {
    issue, receipt, issueStatus: 200,
    pages: { 42: page('Checkout runbook'), 43: page('Library loans') },
    reviewed: { 'RPQ-1': historicalIssue('RPQ-1', 'Earlier checkout timeouts') },
    ...overrides
  };
  const response = (value, status = value ? 200 : 404) => ({ status, ok: status === 200, json: async () => value });
  t.mock.method(api, 'asUser', () => ({
    requestJira: async path => {
      const key = path.value.split('/').at(-1).split('?')[0];
      if (key === 'serverInfo') return response({ baseUrl: site });
      if (key === 'RPQ-3') return response(data.issue, data.issueStatus);
      return response(data.reviewed[key]);
    },
    requestConfluence: async path => response(data.pages[path.value.split('/').at(-1)])
  }));
  const asApp = t.mock.method(api, 'asApp', () => { throw new Error('asApp would bypass viewer permissions'); });
  const readReceipt = t.mock.method(kvs, 'get', async key => {
    assert.equal(key, 'receipt:RPQ-3');
    return { latest: data.receipt };
  });
  const readHistory = t.mock.method(kvs, 'query', () => {
    let offset = 0;
    const query = {
      where(field, condition) {
        assert.equal(field, 'key');
        assert.deepEqual(condition.values, ['receipt-log:RPQ-3:']);
        return query;
      },
      limit: () => query,
      cursor(value) { offset = Number(value); return query; },
      async getMany() {
        if (!data.receipt) return { results: [] };
        if (offset === 0) return { results: [{ value: { ...data.receipt, signedAt: revision } }], nextCursor: '1' };
        return { results: [{ value: data.receipt }] };
      }
    };
    return query;
  });
  return { data, readReceipt, readHistory, asApp };
}

test('requires readable Jira before loading a receipt or its audit history', async t => {
  const { data, readReceipt, readHistory, asApp } = mockForge(t);
  for (const status of [403, 404, 503]) {
    data.issueStatus = status;
    const result = await explainClosureEvidence({ issueKey: 'RPQ-3' });
    assert.equal(result.state, status === 503 ? 'lookup_error' : 'issue_unavailable');
    assert.equal(result.receipt, undefined);
  }
  assert.equal(readReceipt.mock.callCount(), 0);
  assert.equal(readHistory.mock.callCount(), 0);
  assert.equal(asApp.mock.callCount(), 0);
});

test('explains the current receipt, signed decisions, audit history, and scoped search', async t => {
  const { data, readHistory, asApp } = mockForge(t);
  const result = await explainClosureEvidence({ issueKey: `${site}/browse/rpq-3?focusedCommentId=12` });
  assert.equal(result.state, 'current');
  assert.equal(result.jira.url, `${site}/browse/RPQ-3`);
  assert.equal(result.receipt.verificationNote, note);
  assert.equal(result.receipt.signerName, 'Incident Owner');
  assert.equal(result.receipt.reviewedIssues[0].url, `${site}/browse/RPQ-1`);
  assert.deepEqual(result.receipt.pageDecisions[1], {
    decision: 'excluded', title: 'Library loans', signedRevisionAt: revision,
    currentRevisionAt: revision, reason, url: `${site}/wiki/pages/viewpage.action?pageId=43`
  });
  assert.deepEqual(result.receipt.searchCoverage, data.receipt.searchCoverage);
  assert.deepEqual(result.history.entries.map(entry => entry.signedAt), [data.receipt.signedAt, revision]);
  assert.equal(readHistory.mock.callCount(), 2);
  assert.equal(asApp.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(result), /private-account-id/);
});

test('preserves the Forge consent flow before reading receipt data', async t => {
  const { readReceipt, readHistory } = mockForge(t);
  const consent = Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
  api.asUser.mock.mockImplementation(() => ({ requestJira: async () => { throw consent; } }));
  await assert.rejects(explainClosureEvidence({ issueKey: 'RPQ-3' }), error => error === consent);
  assert.equal(readReceipt.mock.callCount(), 0);
  assert.equal(readHistory.mock.callCount(), 0);
});

test('rejects a different-site browse URL before loading KVS', async t => {
  const { readReceipt, readHistory } = mockForge(t);
  const result = await explainClosureEvidence({ issueKey: 'https://other.atlassian.net/browse/RPQ-3' });
  assert.equal(result.state, 'invalid_input');
  assert.equal(readReceipt.mock.callCount(), 0);
  assert.equal(readHistory.mock.callCount(), 0);
});

test('reports a changed excluded page as a blocker on an open issue', async t => {
  mockForge(t, { pages: { 42: page('Checkout runbook'), 43: page('Library loans', '2026-12-01T11:15:00Z') } });
  const result = await explainClosureEvidence({ issueKey: 'RPQ-3' });
  assert.equal(result.state, 'blocked');
  assert.match(result.message, /page changed after sign-off/);
  assert.equal(result.receipt.pageDecisions[1].signedRevisionAt, revision);
});

test('omits restricted references and receipt free text without passing the snapshot check', async t => {
  mockForge(t, { reviewed: {}, pages: { 43: page('Library loans') } });
  const result = await explainClosureEvidence({ issueKey: 'RPQ-3' });
  assert.equal(result.state, 'blocked');
  assert.match(result.message, /could not verify/);
  assert.equal(result.partialVisibility, true);
  assert.equal(result.receipt.verificationNote, null);
  assert.deepEqual(result.receipt.reviewedIssues, []);
  assert.equal(result.receipt.pageDecisions.length, 1);
  assert.equal(result.receipt.pageDecisions[0].title, 'Library loans');
  assert.equal(result.receipt.pageDecisions[0].reason, undefined);
  assert.doesNotMatch(JSON.stringify(result), /RPQ-1|pageId=42|Checkout runbook|cache TTL|library borrowers/);
});

test('a Done issue has historical evidence even when its receipt and page revisions are stale', async t => {
  const { data } = mockForge(t);
  data.receipt.signedAt = '2020-01-01T00:00:00Z';
  data.issue.fields.status = { name: 'Done', statusCategory: { key: 'done' } };
  data.issue.fields.updated = '2026-12-01T11:45:00Z';
  data.pages[42] = page('Checkout runbook', '2026-12-01T11:30:00Z');
  const result = await explainClosureEvidence({ issueKey: 'RPQ-3' });
  assert.equal(result.state, 'historical_closed');
  assert.equal(result.canAuthorizeNewClosure, false);
  assert.match(result.message, /Reopen.*review.*sign off/);
  assert.equal(result.receipt.verificationNote, note);
});

test('distinguishes an absent receipt from a storage lookup failure', async t => {
  const { readReceipt } = mockForge(t, { receipt: undefined });
  const absent = await explainClosureEvidence({ issueKey: 'RPQ-3' });
  assert.equal(absent.state, 'no_receipt');
  readReceipt.mock.mockImplementation(async () => { throw new Error('KVS unavailable'); });
  assert.equal((await explainClosureEvidence({ issueKey: 'RPQ-3' })).state, 'lookup_error');
});
