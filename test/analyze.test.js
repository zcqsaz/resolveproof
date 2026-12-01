import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, confluenceHasMore, plainText, resolvePageDecisions, searchConfluenceAdaptively, terms, verifyPresentedSnapshot } from '../src/analyze.js';

test('extracts nested Jira ADF and useful terms', () => {
  assert.equal(plainText({ content: [{ content: [{ text: 'Timeout' }] }] }), 'Timeout');
  assert.equal(plainText({ type: 'paragraph', content: [{ text: 'Root cause: queue retries' }, { type: 'hardBreak' }, { text: 'Fix: add request key' }] }), 'Root cause: queue retries \n Fix: add request key\n');
  assert.equal(plainText('@@@hl@@@Timeout@@@endhl@@@'), 'Timeout');
  assert.deepEqual(terms('The checkout timeout timeout after payment'), ['checkout', 'timeout', 'payment']);
});

test('flags a prior resolution, stale guidance, and missing verification details', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout after payment', description: { content: [{ content: [{ text: 'Customers are charged twice.' }] }] }, created: '2026-11-20T00:00:00Z', issuetype: { name: 'Bug' }, status: { name: 'In Progress' } } };
  const history = [{ key: 'PAY-11', fields: { summary: 'Checkout timeout after payment', created: '2026-01-01T00:00:00Z', resolutiondate: '2026-02-01T00:00:00Z', status: { name: 'Done', statusCategory: { key: 'done' } } } }];
  const pages = [{ id: '42', title: 'Checkout timeout runbook', body: { storage: { value: '<p>Restart the checkout queue</p>' } }, version: { when: '2025-01-01T00:00:00Z' } }];
  const result = assess(issue, history, pages, new Date('2026-12-01T00:00:00Z'));
  assert.equal(result.counts.recurrence, 1);
  assert.equal(result.counts.stale, 1);
  assert.equal(result.missing.length, 3);
  assert.equal(result.verdict, 'Review evidence before closing');
});

test('does not claim recurrence for later or unresolved issues', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout after payment', description: 'Root cause: The queue retried twice. Fix: Add a unique request key. Verification: Tested repeated payments in staging.', created: '2026-11-20T00:00:00Z', issuetype: { name: 'Bug' } } };
  const history = [{ key: 'PAY-23', fields: { summary: 'Checkout timeout after payment', resolutiondate: '2026-12-01T00:00:00Z', status: { statusCategory: { key: 'done' } } } }];
  const result = assess(issue, history, [], new Date('2026-12-01T00:00:00Z'));
  assert.equal(result.counts.recurrence, 0);
  assert.equal(result.missing.length, 0);
});

test('negative mentions do not count as completed closure evidence', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout', description: 'Root cause, fix, and verification evidence have not yet been supplied. Root cause: pending investigation.', issuetype: { name: 'Bug' } } };
  assert.deepEqual(assess(issue, [], []).missing, ['Root cause', 'Fix or mitigation', 'Verification']);
});

test('closure parser ignores unrelated words and accepts substantive negative findings', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout', description: 'Prefix: added guard.\nPre-verification: waiting for access.\nRoot cause: Idempotency key was not provided by the old gateway.\nFix: Drained the pending queue safely.\nVerification: Replayed fifty payments; none duplicated.', issuetype: { name: 'Bug' } } };
  assert.deepEqual(assess(issue, [], []).missing, []);
  issue.fields.description = 'Prefix: added guard.\nPre-verification: waiting for access.';
  assert.deepEqual(assess(issue, [], []).missing, ['Root cause', 'Fix or mitigation', 'Verification']);
});

test('does not demand reproduction sections on non-defect work', () => {
  const issue = { key: 'PAY-30', fields: { summary: 'Prepare invoice report', description: '', created: '2026-11-20T00:00:00Z', issuetype: { name: 'Task' } } };
  assert.deepEqual(assess(issue, [], []).missing, []);
});

test('keeps an explicit duplicate link even when titles share no terms', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Card payment timeout', created: '2026-11-20T00:00:00Z', issuetype: { name: 'Bug' } } };
  const history = [{ key: 'PAY-11', linkedDuplicate: true, fields: { summary: 'Double charge on mobile checkout', resolutiondate: '2026-02-01T00:00:00Z', status: { statusCategory: { key: 'done' } } } }];
  const result = assess(issue, history, []);
  assert.equal(result.related[0].linkedDuplicate, true);
  assert.equal(result.related[0].possibleRecurrence, true);
});

test('keeps every known duplicate link in the sign-off evidence', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout', created: '2026-11-20T00:00:00Z' } };
  const history = Array.from({ length: 7 }, (_, i) => ({ key: `PAY-${i}`, linkedDuplicate: true, fields: { summary: `Different symptom ${i}` } }));
  assert.equal(assess(issue, history, []).related.length, 7);
  assert.equal(assess(issue, [], []).verdict, 'No matching records found; manual review needed');
});

test('uses Confluence v2 version date and excludes declined resolutions', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout', created: '2026-11-20T00:00:00Z' } };
  const history = [{ key: 'PAY-11', fields: { summary: 'Checkout timeout', resolutiondate: '2026-02-01T00:00:00Z', resolution: { name: "Won't Do" }, status: { statusCategory: { key: 'done' } } } }];
  const pages = [{ id: '42', title: 'Checkout timeout runbook', body: { storage: { value: '<p>Verify checkout queue</p>' } }, version: { createdAt: '2025-01-01T00:00:00Z' }, webui: '/wiki/spaces/PAY/pages/42' }];
  const report = assess(issue, history, pages, new Date('2026-12-01T00:00:00Z'));
  assert.equal(report.counts.recurrence, 0);
  assert.equal(report.knowledge[0].stale, true);
  assert.equal(report.knowledge[0].webui, '/wiki/spaces/PAY/pages/42');
});

test('explicit outdated status blocks closure until the runbook is revised', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout payment timeout', created: '2026-11-20T00:00:00Z' } };
  const page = { id: '42', title: 'Checkout payment timeout runbook', body: { storage: { value: '<p>Status: outdated</p><p>Restart the checkout queue.</p>' } }, version: { createdAt: '2026-11-30T00:00:00Z' } };
  const before = assess(issue, [], [page], new Date('2026-12-01T00:00:00Z'));
  assert.equal(before.knowledge[0].staleReason, 'Page explicitly marked outdated');
  assert.equal(before.counts.stale, 1);
  page.body.storage.value = '<p>Status: current</p><p>Check queue retries and verify payment settlement.</p>';
  assert.equal(assess(issue, [], [page], new Date('2026-12-01T00:00:00Z')).counts.stale, 0);
  page.body.storage.value = `<p>${'Introductory context. '.repeat(30)}</p><p>Status: outdated</p>`;
  assert.equal(assess(issue, [], [page], new Date('2026-12-01T00:00:00Z')).counts.stale, 1);
});

test('an unrelated old search hit can be excluded with an audited reason while an applicable stale runbook still blocks', () => {
  const issue = { key: 'PAY-22', fields: { summary: 'Checkout timeout after payment gateway certificate rotation', created: '2026-11-20T00:00:00Z' } };
  const library = { id: 'library', title: 'Library checkout policy', body: { storage: { value: '<p>The library checkout terminal also links to the payment kiosk for printing. All library rules are current.</p>' } }, version: { createdAt: '2025-10-01T00:00:00Z' } };
  const runbook = { id: 'runbook', title: 'Checkout payment timeout runbook', body: { storage: { value: '<p>Status: outdated. Check payment queue retries.</p>' } }, version: { createdAt: '2026-11-30T00:00:00Z' } };
  const candidates = assess(issue, [], [library, runbook], new Date('2026-12-01T00:00:00Z')).knowledge;
  assert.equal(candidates.length, 2);
  assert.throws(() => resolvePageDecisions(candidates, new Set(), [{ id: 'library', reason: 'This page governs library loans and a print kiosk, not payment gateway recovery.' }]), /Revise stale applicable/);
  runbook.body.storage.value = '<p>Status: current. Check payment queue retries.</p>';
  const revised = assess(issue, [], [library, runbook], new Date('2026-12-01T00:00:00Z')).knowledge;
  const decisions = resolvePageDecisions(revised, new Set(['runbook']), [{ id: 'library', reason: 'This page governs library loans and a print kiosk, not payment gateway recovery.' }]);
  assert.deepEqual(decisions.reviewedPages.map(page => page.id), ['runbook']);
  assert.equal(decisions.excludedPages[0].id, 'library');
  assert.match(decisions.excludedPages[0].reason, /library loans/);
  assert.throws(() => resolvePageDecisions(revised, new Set(['runbook']), [{ id: 'library', reason: 'Not relevant' }]), /specific reason/);
});

test('sign-off refuses issue or page revisions the owner has not seen', () => {
  const report = { issueUpdated: '2026-12-01T14:00:00Z', knowledge: [{ id: '42', updated: '2026-12-01T13:00:00Z' }] };
  const viewed = { issueUpdated: report.issueUpdated, pageVersions: [{ id: '42', updated: report.knowledge[0].updated }] };
  assert.doesNotThrow(() => verifyPresentedSnapshot(report, viewed));
  assert.doesNotThrow(() => verifyPresentedSnapshot(report, { issueUpdated: '2026-12-01T06:00:00-0800', pageVersions: [{ id: '42', updated: '2026-12-01T05:00:00-0800' }] }));
  assert.throws(() => verifyPresentedSnapshot(report, { ...viewed, issueUpdated: 'earlier' }), /Refresh/);
  assert.throws(() => verifyPresentedSnapshot(report, { ...viewed, pageVersions: [{ id: '42', updated: 'earlier' }] }), /Refresh/);
  assert.throws(() => verifyPresentedSnapshot(report, { ...viewed, pageVersions: [] }), /Refresh/);
});

test('Confluence search tightens only after a real next page and accepts exactly 30 complete results', async () => {
  const words = ['checkout', 'payment', 'timeout'];
  const queries = [];
  const result = await searchConfluenceAdaptively(words, async cql => {
    queries.push(cql);
    return queries.length === 1
      ? { results: Array.from({ length: 31 }, (_, id) => ({ id })), _links: { next: '/next' }, totalSize: 50 }
      : { results: Array.from({ length: 30 }, (_, id) => ({ id })), totalSize: 30, _links: {} };
  });
  assert.equal(result.minimumTerms, 3);
  assert.equal(result.overflow, false);
  assert.equal(queries.length, 2);
  assert.match(queries[0], /text ~ "checkout" AND text ~ "payment"/);
  assert.match(queries[1], /text ~ "checkout" AND text ~ "payment" AND text ~ "timeout"/);
  assert.equal(confluenceHasMore({ results: Array(30), _links: {} }), false);
  assert.equal(confluenceHasMore({ results: Array(30), _links: { next: '/next' } }), true);
  assert.equal(confluenceHasMore({ results: Array(30), totalSize: 31 }), true);
});

test('Confluence still reports incomplete when all five symptom terms overflow', async () => {
  const sizes = [];
  const result = await searchConfluenceAdaptively(['checkout', 'payment', 'timeout', 'queue', 'retry'], async cql => {
    sizes.push((cql.match(/text ~ /g) || []).length);
    return { results: Array(31).fill({}), _links: { next: '/next' } };
  });
  assert.deepEqual(sizes, [20, 30, 20, 5]);
  assert.equal(result.minimumTerms, 5);
  assert.equal(result.overflow, true);
});
