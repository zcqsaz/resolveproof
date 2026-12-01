import { makeResolver } from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { assess, needsClosureReview, resolvePageDecisions, sameInstant, searchConfluenceAdaptively, terms, verifyPresentedSnapshot } from './analyze.js';

async function json(response, label) {
  if (!response.ok) throw new Error(`${label} returned ${response.status}`);
  return response.json();
}

async function loadReport(key) {
  const [issue, me] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,description,status,created,updated,resolutiondate,project,issuetype,issuelinks,assignee`).then(response => json(response, 'Jira issue')),
    api.asUser().requestJira(route`/rest/api/3/myself`).then(response => json(response, 'Jira identity'))
  ]);
  const duplicateLinks = (issue.fields.issuelinks || [])
    .filter(link => /duplicate/i.test(link.type?.name || ''))
    .map(link => link.outwardIssue || link.inwardIssue)
    .filter(Boolean);
  const linkedIssues = await Promise.all(duplicateLinks.map(async linked => {
    try {
      const response = await api.asUser().requestJira(route`/rest/api/3/issue/${linked.key}?fields=summary,status,created,resolutiondate,resolution`);
      return { ...(response.ok ? await response.json() : linked), linkedDuplicate: true };
    } catch {
      return { ...linked, linkedDuplicate: true };
    }
  }));

  const candidates = terms(issue.fields.summary || '').slice(0, 5);
  const receiptState = await kvs.get(`receipt:${key}`);
  if (candidates.length < 2) {
    return {
      ...assess(issue, linkedIssues, []),
      issueUpdated: issue.fields.updated,
      viewerAccountId: me.accountId,
      viewerName: me.displayName,
      receipt: receiptState?.latest || null,
      searchCoverage: { complete: false, skipped: true, terms: candidates, jiraLimitReached: false, confluenceLimitReached: false },
      verdict: 'Analysis incomplete: add specific symptoms to the title'
    };
  }

  const pairs = candidates.flatMap((left, index) => candidates.slice(index + 1).map(right => [left, right]));
  const projectKey = issue.fields.project.key;
  const jql = `project = "${projectKey}" AND key != "${issue.key}" AND (${pairs.map(([left, right]) => `(summary ~ "${left}" AND summary ~ "${right}")`).join(' OR ')}) ORDER BY updated DESC`;
  const jiraIssues = [];
  let nextPageToken;
  for (let page = 0; page < 3; page++) {
    const result = await json(await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jql, maxResults: 100, nextPageToken, fields: ['summary', 'status', 'resolutiondate', 'resolution', 'created'] })
    }), 'Jira search');
    jiraIssues.push(...(result.issues || []));
    nextPageToken = result.nextPageToken;
    if (!nextPageToken) break;
  }

  let confluence = [];
  let confluenceCount = 0;
  let confluenceWarning = null;
  let confluenceResults = [];
  let confluenceOverflow = false;
  let confluenceTermsPerPage = 2;
  try {
    const search = await searchConfluenceAdaptively(candidates, async cql => json(await api.asUser().requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=31`), 'Confluence search'));
    confluenceResults = search.results;
    confluenceCount = confluenceResults.length;
    confluenceOverflow = search.overflow;
    confluenceTermsPerPage = search.minimumTerms;
  } catch (error) {
    confluenceWarning = `Confluence search unavailable: ${error.message}`;
  }
  if (!confluenceWarning) {
    confluence = (await Promise.all(confluenceResults.slice(0, 30).map(async result => {
      const id = result.content?.id;
      if (!id) return null;
      const fallback = { id, title: result.content?.title || '', excerpt: result.excerpt, lastModified: result.lastModified, webui: result.url || result.content?._links?.webui, unreadable: true };
      try {
        const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=storage`);
        return response.ok ? { ...await response.json(), webui: fallback.webui } : fallback;
      } catch {
        return fallback;
      }
    }))).filter(Boolean);
    if (confluence.some(page => page.unreadable)) confluenceWarning = 'Some Confluence pages could not be read fully. Sign-off is paused.';
  }

  const merged = new Map(jiraIssues.map(found => [found.key, found]));
  for (const linked of linkedIssues) merged.set(linked.key, linked);
  const report = assess(issue, [...merged.values()], confluence);
  if (confluenceWarning && report.verdict === 'No flagged signals in matched records') report.verdict = 'Jira checked; Confluence unavailable';
  const coverageComplete = !nextPageToken && !confluenceOverflow;
  if (confluenceTermsPerPage > 2 && !confluenceWarning) report.verdict = report.counts.stale || report.missing.length ? report.verdict : 'Confluence search narrowed; review runbooks manually';
  console.info('ResolveProof analysis', JSON.stringify({ key, terms: candidates, explicitDuplicateKeys: duplicateLinks.map(link => link.key), jiraResults: jiraIssues.length, jiraLimitReached: Boolean(nextPageToken), confluenceResults: confluenceCount, confluenceTermsPerPage, confluenceOverflow, confluenceWarning }));
  if (!coverageComplete) report.verdict = 'Analysis incomplete: narrow the title to inspect all candidates';
  return { ...report, issueUpdated: issue.fields.updated, viewerAccountId: me.accountId, viewerName: me.displayName, receipt: receiptState?.latest || null, searchCoverage: { complete: coverageComplete, skipped: false, terms: candidates, jiraLimitReached: Boolean(nextPageToken), confluenceLimitReached: confluenceOverflow, confluenceTermsPerPage, narrowed: confluenceTermsPerPage > 2 }, confluenceWarning };
}

export const handler = makeResolver({
  analyze: async ({ context }) => {
    const key = context.extension?.issue?.key;
    if (!key) throw new Error('Open ResolveProof from a Jira work item.');
    return loadReport(key);
  },
  signOff: async ({ context, payload }) => {
    const key = context.extension?.issue?.key;
    if (!key) throw new Error('Open ResolveProof from a Jira work item.');
    const report = await loadReport(key);
    verifyPresentedSnapshot(report, payload);
    if (!needsClosureReview(report.issue.type)) throw new Error('Closure sign-off applies to defects and incidents.');
    if (report.issue.statusCategory === 'done') throw new Error('This issue is already closed. Reopen it before recording a new closure sign-off.');
    if (!report.searchCoverage.complete) throw new Error('Add specific symptoms to the issue title, then refresh.');
    if (report.confluenceWarning) throw new Error('Connect Confluence and refresh before signing off.');
    if (report.missing.length) throw new Error(`Add closure evidence to the description: ${report.missing.join(', ')}.`);
    const note = String(payload?.note || '').trim();
    if (note.length < 30) throw new Error('Explain how the fix was verified in at least 30 characters.');
    const reviewedKeys = new Set(Array.isArray(payload?.reviewedKeys) ? payload.reviewedKeys : []);
    const reviewedPages = new Set(Array.isArray(payload?.reviewedPageIds) ? payload.reviewedPageIds.map(String) : []);
    const requiredKeys = report.related.filter(item => item.linkedDuplicate || item.possibleRecurrence).map(item => item.key);
    if (requiredKeys.some(item => !reviewedKeys.has(item))) throw new Error('Review every linked duplicate and possible recurrence before signing off.');
    const pageDecisions = resolvePageDecisions(report.knowledge, reviewedPages, payload?.excludedPages);

    const pageSnapshots = [...pageDecisions.reviewedPages, ...pageDecisions.excludedPages];
    const appVisiblePages = await Promise.all(pageSnapshots.map(async page => {
      const response = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${page.id}`);
      return response.ok ? response.json() : null;
    }));
    if (appVisiblePages.some((page, index) => page?.status !== 'current' || !sameInstant(page.version?.createdAt, pageSnapshots[index].updated))) {
      throw new Error('ResolveProof cannot verify a current page revision as the app. Grant app access, refresh the panel, and sign off again.');
    }

    if (!report.issue.assigneeId || report.issue.assigneeId !== report.viewerAccountId) throw new Error('Assign this issue to yourself before signing off its closure evidence.');
    const receipt = {
      issueKey: key,
      issueUpdated: report.issueUpdated,
      signedAt: new Date().toISOString(),
      signerAccountId: report.viewerAccountId,
      signerName: report.viewerName,
      verificationNote: note,
      reviewedKeys: requiredKeys,
      searchCoverage: { terms: report.searchCoverage.terms, confluenceTermsPerPage: report.searchCoverage.confluenceTermsPerPage, narrowed: report.searchCoverage.narrowed },
      ...pageDecisions
    };
    await kvs.set(`receipt-log:${key}:${randomUUID()}`, receipt);
    await kvs.set(`receipt:${key}`, { latest: receipt });
    console.info('ResolveProof sign-off', JSON.stringify({ key, reviewedJira: requiredKeys.length, reviewedPages: pageDecisions.reviewedPages.length, excludedPages: pageDecisions.excludedPages.length, signedAt: receipt.signedAt }));
    return receipt;
  }
});
