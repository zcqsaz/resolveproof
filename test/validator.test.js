import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReceipt, evaluateKnowledgeSnapshot } from '../src/validator.js';

const now = Date.parse('2026-12-01T12:00:00Z');
const issue = { fields: { updated: '2026-12-01T11:00:00Z' } };
const receipt = { issueUpdated: issue.fields.updated, signedAt: '2026-12-01T11:30:00Z' };

test('closure receipt permits an unchanged issue within 24 hours', () => {
  assert.equal(evaluateReceipt(issue, receipt, {}, now), null);
  assert.equal(evaluateReceipt(issue, { ...receipt, issueUpdated: '2026-12-01T03:00:00-0800' }, null, now), null);
});

test('closure receipt blocks absent, stale, and invalidated sign-offs', () => {
  assert.match(evaluateReceipt(issue, null, {}, now), /sign off/);
  assert.match(evaluateReceipt(issue, { ...receipt, issueUpdated: 'earlier' }, {}, now), /changed/);
  assert.match(evaluateReceipt(issue, { ...receipt, signedAt: '2026-11-29T00:00:00Z' }, {}, now), /expired/);
  assert.match(evaluateReceipt(issue, receipt, { description: 'new' }, now), /transition changes/);
  const forgeEvent = { issue: { key: 'PAY-22' }, transition: { from: { id: '1' }, to: { id: '2' } }, modifiedFields: { description: { type: 'doc', version: 1, content: [] } } };
  assert.match(evaluateReceipt(issue, receipt, forgeEvent.modifiedFields, now), /transition changes/);
  assert.match(evaluateReceipt(issue, receipt, { assignee: { accountId: 'someone-else' } }, now), /ownership/);
});

test('closure receipt is invalidated when a reviewed knowledge page changes', () => {
  const receipt = { reviewedPages: [{ id: '42', updated: '2026-12-01T00:00:00Z' }] };
  assert.equal(evaluateKnowledgeSnapshot(receipt, [{ status: 'current', version: { createdAt: '2026-12-01T00:00:00Z' } }]), null);
  assert.match(evaluateKnowledgeSnapshot(receipt, [{ status: 'current', version: { createdAt: '2026-12-01T00:01:00Z' } }]), /changed/);
  assert.equal(evaluateKnowledgeSnapshot(receipt, [{ status: 'current', version: { createdAt: '2026-11-30T16:00:00-0800' } }]), null);
  assert.match(evaluateKnowledgeSnapshot(receipt, [{ readError: 403 }]), /could not verify/);
  assert.match(evaluateKnowledgeSnapshot(receipt, [{ status: 'archived', version: { createdAt: '2026-12-01T00:00:00Z' } }]), /could not verify/);
  const classified = { reviewedPages: [{ id: '42', updated: '2026-12-01T00:00:00Z' }], excludedPages: [{ id: '43', updated: '2026-12-01T00:00:00Z', reason: 'Unrelated library policy for physical loans.' }] };
  assert.match(evaluateKnowledgeSnapshot(classified, [{ status: 'current', version: { createdAt: '2026-12-01T00:00:00Z' } }, { status: 'current', version: { createdAt: '2026-12-01T00:01:00Z' } }]), /changed/);
});
