import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { needsClosureReview, sameInstant } from './analyze.js';

export function evaluateReceipt(current, receipt, changed = {}, now = Date.now()) {
  if (!receipt) return 'Open ResolveProof and sign off the closure evidence before this transition.';
  if (!sameInstant(receipt.issueUpdated, current.fields.updated)) return 'The issue changed after sign-off. Refresh ResolveProof and sign off again.';
  const age = now - new Date(receipt.signedAt).getTime();
  if (!Number.isFinite(age) || age < 0 || age > 86400000) return 'ResolveProof sign-off expired. Refresh the evidence and sign off again.';
  if (changed && ('summary' in changed || 'description' in changed || 'issuelinks' in changed || 'assignee' in changed)) return 'The transition changes evidence or ownership. Sign off after updating the issue.';
  return null;
}

export function evaluateKnowledgeSnapshot(receipt, pages) {
  if (pages.some(page => !page || page.readError || page.status !== 'current' || !page.version?.createdAt)) return 'ResolveProof could not verify a current reviewed Confluence page. Check app access and retry.';
  const snapshots = [...(receipt.reviewedPages || []), ...(receipt.excludedPages || [])];
  return snapshots.some((snapshot, index) => !sameInstant(pages[index]?.version?.createdAt, snapshot.updated))
    ? 'A reviewed Confluence page changed after sign-off. Refresh ResolveProof and sign off again.'
    : null;
}

export async function validateClosure({ issue, modifiedFields }) {
  const denied = message => {
    console.info('ResolveProof validator', JSON.stringify({ key: issue.key, allowed: false, reason: message }));
    return { result: false, errorMessage: message };
  };
  try {
    const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issue.key}?fields=updated,issuetype`);
    if (!response.ok) return denied('ResolveProof could not read this issue. Retry the transition.');
    const current = await response.json();
    if (!needsClosureReview(current.fields.issuetype?.name)) return { result: true };

    const receipt = (await kvs.get(`receipt:${issue.key}`))?.latest;
    const problem = evaluateReceipt(current, receipt, modifiedFields);
    if (problem) return denied(problem);
    const snapshots = [...(receipt.reviewedPages || []), ...(receipt.excludedPages || [])];
    const pages = await Promise.all(snapshots.map(async page => {
      const result = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${page.id}`);
      return result.ok ? result.json() : { readError: result.status };
    }));
    const knowledgeProblem = evaluateKnowledgeSnapshot(receipt, pages);
    if (knowledgeProblem) return denied(knowledgeProblem);
    console.info('ResolveProof validator', JSON.stringify({ key: issue.key, allowed: true, verifiedPages: pages.length }));
    return { result: true };
  } catch (error) {
    console.error('ResolveProof validator runtime error', error.message);
    return denied('ResolveProof validation is temporarily unavailable. Retry the transition.');
  }
}
