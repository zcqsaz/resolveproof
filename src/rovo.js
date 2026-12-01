import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { needsClosureReview } from './analyze.js';
import { readRecords } from './privacy.js';
import { evaluateKnowledgeSnapshot, evaluateReceipt } from './validator.js';

const lookupError = { state: 'lookup_error', message: 'ResolveProof could not check the receipt. Retry from the Jira issue.' };

async function readJson(request) {
  try {
    const response = await request();
    return { status: response.status, value: response.ok ? await response.json() : null };
  } catch (error) {
    if (error.name === 'NEEDS_AUTHENTICATION_ERR') throw error;
    return { status: 503, value: null };
  }
}

export async function explainClosureEvidence(payload) {
  const input = payload?.issueKey ?? payload?.context?.jira?.issueKey;
  const match = typeof input === 'string' && input.trim().match(/^(?:(https:\/\/[^\s/?#]+)\/browse\/)?([a-z][a-z0-9_]*-\d+)(?:\/?[?#].*|\/)?$/i);
  if (!match) return { state: 'invalid_input', message: 'Provide a Jira issue key or its browse URL.' };
  const [, inputSite, inputKey] = match;
  const requestedKey = inputKey.toUpperCase();
  const issue = await readJson(() => api.asUser().requestJira(route`/rest/api/3/issue/${requestedKey}?fields=summary,status,updated,issuetype`));
  if (issue.status === 403 || issue.status === 404) {
    return { state: 'issue_unavailable', message: 'This Jira issue could not be read with your current access.' };
  }
  if (!issue.value) return lookupError;

  const current = issue.value;
  const server = (await readJson(() => api.asUser().requestJira(route`/rest/api/3/serverInfo`))).value;
  const baseUrl = server?.baseUrl?.replace(/\/$/, '') || '';
  if (inputSite && !baseUrl) return lookupError;
  if (inputSite && ![baseUrl, server?.displayUrl?.replace(/\/$/, '')].some(url => url?.toLowerCase() === inputSite.toLowerCase())) {
    return { state: 'invalid_input', message: 'Provide a Jira issue from the site where this agent is installed.' };
  }
  const issueUrl = key => `${baseUrl}/browse/${encodeURIComponent(key)}`;
  const jira = { key: current.key, summary: current.fields.summary, status: current.fields.status?.name, url: issueUrl(current.key) };
  if (!needsClosureReview(current.fields.issuetype?.name)) {
    return { state: 'not_applicable', jira, message: 'ResolveProof sign-off applies to defects and incidents.' };
  }

  let receipt;
  let records;
  try {
    const [stored, audit] = await Promise.all([
      kvs.get(`receipt:${current.key}`),
      readRecords(kvs, `receipt-log:${current.key}:`)
    ]);
    receipt = stored?.latest;
    records = audit;
  } catch {
    return { ...lookupError, jira };
  }
  const reviewHistory = records.map(({ value }) => ({ signerName: value.signerName, signedAt: value.signedAt }))
    .sort((left, right) => Date.parse(right.signedAt) - Date.parse(left.signedAt));
  const history = { entries: reviewHistory.slice(0, 5), total: reviewHistory.length };
  const isClosed = current.fields.status?.statusCategory?.key === 'done';
  const reopenMessage = 'Reopen the issue, review the current evidence, and sign off again before a new closure.';
  if (!receipt) {
    return { state: 'no_receipt', jira, history, message: isClosed ? `No current receipt is stored. ${reopenMessage}` : evaluateReceipt(current, receipt) };
  }

  const reviewedPages = receipt.reviewedPages || [];
  const snapshots = [...reviewedPages, ...(receipt.excludedPages || [])];
  const [pages, reviewedIssues] = await Promise.all([
    Promise.all(snapshots.map(async snapshot => (await readJson(() => api.asUser().requestConfluence(route`/wiki/api/v2/pages/${snapshot.id}`))).value)),
    Promise.all((receipt.reviewedKeys || []).map(async key => (await readJson(() => api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`))).value))
  ]);
  const partialVisibility = pages.some(page => !page) || reviewedIssues.some(reviewed => !reviewed);
  const evidence = {
    signerName: receipt.signerName,
    signedAt: receipt.signedAt,
    verificationNote: partialVisibility ? null : receipt.verificationNote,
    reviewedIssues: reviewedIssues.filter(Boolean).map(reviewed => ({ key: reviewed.key, summary: reviewed.fields.summary, url: issueUrl(reviewed.key) })),
    pageDecisions: snapshots.flatMap((snapshot, index) => {
      const page = pages[index];
      if (!page) return [];
      const excluded = index >= reviewedPages.length;
      return [{
        decision: excluded ? 'excluded' : 'reviewed',
        title: page.title,
        signedRevisionAt: snapshot.updated,
        currentRevisionAt: page.version?.createdAt,
        ...(excluded && !partialVisibility ? { reason: snapshot.reason } : {}),
        url: `${baseUrl}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(snapshot.id)}`
      }];
    }),
    searchCoverage: receipt.searchCoverage
  };
  const result = { jira, receipt: evidence, history, partialVisibility };
  if (partialVisibility) result.visibilityMessage = 'Some linked evidence could not be read. Receipt free text is omitted because it may refer to those records.';
  if (isClosed) {
    return { ...result, state: 'historical_closed', canAuthorizeNewClosure: false, message: reopenMessage };
  }

  const problem = evaluateReceipt(current, receipt) || evaluateKnowledgeSnapshot(receipt, pages);
  if (problem) return { ...result, state: 'blocked', message: problem };
  return { ...result, state: 'current', message: 'The receipt passes the current issue and page snapshot checks. Jira evaluates the workflow transition when it is requested.' };
}
