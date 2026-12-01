import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReceiptState, getSignOffBlockers, normalizeReport, receiptExclusions } from '../static/app/src/format.js';

test('an audited unrelated page clears the stale-page UI blocker, while an applicable stale page does not', () => {
  const report = {
    issue: { type: 'Bug', assigneeId: 'owner' }, viewerAccountId: 'owner',
    searchCoverage: { complete: true }, missing: [], confluenceWarning: null,
    knowledge: [
      { id: 'library', title: 'Library checkout policy', stale: true },
      { id: 'runbook', title: 'Checkout payment timeout runbook', stale: true }
    ]
  };
  const reason = 'Library checkout policy concerns physical loans and the print kiosk.';
  assert.equal(getSignOffBlockers(report, { library: { reason } }).some(item => item.id === 'stale-kb'), true);
  report.knowledge[1].stale = false;
  assert.equal(getSignOffBlockers(report, { library: { reason } }).some(item => item.id === 'stale-kb'), false);
  assert.equal(getSignOffBlockers(report, { library: { reason: 'Not relevant' } }).some(item => item.id === 'exclusion-reason'), true);
});

test('a teammate viewing an existing valid receipt is not told to reassign the issue', () => {
  const now = new Date().toISOString();
  const report = {
    issue: { type: 'Bug', assigneeId: 'owner' }, viewerAccountId: 'teammate',
    issueUpdated: now,
    receipt: { issueUpdated: now, signedAt: now, reviewedPages: [], excludedPages: [] },
    searchCoverage: { complete: true }, missing: [], confluenceWarning: null, knowledge: []
  };
  assert.equal(getSignOffBlockers(report).some(item => item.id === 'assignee'), false);
  report.receipt = null;
  assert.equal(getSignOffBlockers(report).some(item => item.id === 'assignee'), true);
});

test('refresh restores an excluded candidate from a valid signed receipt', () => {
  const now = new Date().toISOString();
  const report = normalizeReport({
    issue: { key: 'RPQ-3', type: 'Bug', assigneeId: 'owner' }, viewerAccountId: 'owner', issueUpdated: now,
    searchCoverage: { complete: true }, missing: [],
    knowledge: [{ id: 'library', title: 'Library checkout policy', updated: now, stale: true }],
    receipt: { issueKey: 'RPQ-3', issueUpdated: now, signedAt: now, reviewedPages: [], excludedPages: [{ id: 'library', updated: now, reason: 'Library checkout policy applies to physical loans, not payment gateway recovery.' }] }
  });
  const restored = receiptExclusions(report.receipt);
  assert.equal(restored.library.token, `library::${Date.parse(now)}`);
  assert.equal(getSignOffBlockers(report, restored).some(item => item.id === 'stale-kb'), false);
});

test('a receipt stays valid when Jira and Confluence timestamps use different timezone offsets', () => {
  const receipt = { issueUpdated: '2026-12-01T03:00:00-0800', signedAt: '2026-12-01T11:30:00Z', reviewedPages: [{ id: '42', updated: '2026-12-01T00:00:00Z' }], excludedPages: [] };
  const state = evaluateReceiptState(receipt, '2026-12-01T11:00:00Z', [{ id: '42', updated: '2026-11-30T16:00:00-0800' }], Date.parse('2026-12-01T12:00:00Z'));
  assert.equal(state.valid, true);
});

test('a new matching page reopens the panel classification controls', () => {
  const now = new Date().toISOString();
  const receipt = { issueUpdated: now, signedAt: now, reviewedPages: [{ id: 'runbook', updated: now }], excludedPages: [] };
  const knowledge = [{ id: 'runbook', updated: now }, { id: 'library', updated: now, stale: true }];
  const state = evaluateReceiptState(receipt, now, knowledge);
  assert.equal(state.valid, false);
  assert.match(state.reason, /classify the current pages/);
});
