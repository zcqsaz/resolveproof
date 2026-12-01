const STOP = new Set('the a an and or but with from that this into your our for on in to of by at is are was were be as can will after before issue ticket bug task service request error failure problem when user users page docs documentation guide'.split(' '));

export function plainText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.replace(/<[^>]*>/g, ' ').replace(/@@@(?:hl|endhl)@@@/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  if (Array.isArray(value)) return value.map(plainText).join(' ');
  if (value.type === 'hardBreak') return '\n';
  const content = [value.text, value.content && plainText(value.content)].filter(Boolean).join(' ');
  return value.type === 'paragraph' ? `${content}\n` : content;
}

export function terms(text) {
  const words = text.toLowerCase().match(/[a-z][a-z0-9-]{1,}|\b\d{3,}\b|[\u4e00-\u9fff]{2,}/g) || [];
  return [...new Set(words.flatMap(word => /[\u4e00-\u9fff]/.test(word) && word.length > 2
    ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))
    : [word]).filter(word => !STOP.has(word)))];
}

export function overlap(a, b) {
  const left = new Set(terms(a));
  const right = new Set(terms(b));
  if (!left.size || !right.size) return 0;
  return [...left].filter(w => right.has(w)).length / Math.min(left.size, right.size);
}

export function needsClosureReview(type) {
  return /bug|incident|problem|defect|故障|缺陷|事故/i.test(type || '');
}

export function sameInstant(left, right) {
  const a = Date.parse(left);
  return Number.isFinite(a) && a === Date.parse(right);
}

export function confluenceQuery(words, minimumTerms) {
  const groups = [[]];
  for (const word of words) groups.push(...groups.map(group => [...group, word]));
  return `type = page AND (${groups.filter(group => group.length === minimumTerms).map(group => `(${group.map(word => `text ~ "${word}"`).join(' AND ')})`).join(' OR ')})`;
}

export function confluenceHasMore(search) {
  return Boolean(search._links?.next || (search.results || []).length > 30 || search.totalSize > 30);
}

export async function searchConfluenceAdaptively(words, search) {
  let result;
  for (let minimumTerms = 2; minimumTerms <= words.length; minimumTerms++) {
    result = await search(confluenceQuery(words, minimumTerms));
    if (!confluenceHasMore(result)) return { results: result.results || [], minimumTerms, overflow: false };
  }
  return { results: result.results || [], minimumTerms: words.length, overflow: true };
}

export function resolvePageDecisions(pages, reviewedIds, excludedRecords) {
  const excluded = new Map((Array.isArray(excludedRecords) ? excludedRecords : []).map(item => [String(item.id), String(item.reason || '').trim()]));
  if ([...excluded].some(([id, reason]) => !pages.some(page => page.id === id) || reason.length < 20)) throw new Error('Give a specific reason of at least 20 characters for each unrelated Confluence page.');
  if (pages.some(page => excluded.has(page.id) && !page.updated)) throw new Error('An unrelated page has no verifiable revision. Restore Confluence page metadata before signing off.');
  const applicable = pages.filter(page => !excluded.has(page.id));
  if (applicable.some(page => page.stale)) throw new Error('Revise stale applicable Confluence guidance before signing off, or explain why a candidate is unrelated.');
  if (applicable.some(page => page.stale === null)) throw new Error('Applicable Confluence page freshness could not be verified.');
  if (applicable.some(page => !reviewedIds.has(page.id))) throw new Error('Review each applicable Confluence page before signing off.');
  return {
    reviewedPages: applicable.map(page => ({ id: page.id, updated: page.updated })),
    excludedPages: pages.filter(page => excluded.has(page.id)).map(page => ({ id: page.id, updated: page.updated, reason: excluded.get(page.id) }))
  };
}

export function verifyPresentedSnapshot(report, snapshot) {
  const pages = Array.isArray(snapshot?.pageVersions) ? snapshot.pageVersions : [];
  const seen = new Map(pages.map(page => [String(page.id), page.updated || null]));
  if (!sameInstant(snapshot?.issueUpdated, report.issueUpdated) || seen.size !== report.knowledge.length || report.knowledge.some(page => !sameInstant(seen.get(page.id), page.updated))) {
    throw new Error('Issue or Confluence evidence changed since the panel was loaded. Refresh and review the current records before signing off.');
  }
}

export function assess(issue, jiraIssues, pages, now = new Date()) {
  const title = issue.fields.summary || '';
  const description = plainText(issue.fields.description);
  const created = new Date(issue.fields.created);
  const sections = [...description.matchAll(/(?<![\p{L}\p{N}-])(Root cause|根因|原因分析|Fix(?: or mitigation)?|Mitigation|Workaround|Rollback|修复|缓解|回滚|Verification|验证)\s*[:：]\s*/giu)];
  const evidenced = new Set(sections.flatMap((match, index) => {
    const value = description.slice(match.index + match[0].length, sections[index + 1]?.index ?? description.length).trim();
    if (value.length < 10 || /^(?:pending(?: investigation| verification)?|tbd|todo|unknown|none|n\/a|not (?:yet )?(?:supplied|provided|known|available)|to be determined|待补充|未提供|未知)[.!。]*$/i.test(value)) return [];
    const label = match[1];
    return [/^(root cause|根因|原因分析)$/i.test(label) ? 'Root cause' : /^(verification|验证)$/i.test(label) ? 'Verification' : 'Fix or mitigation'];
  }));
  const issueType = issue.fields.issuetype?.name || '';
  const missing = needsClosureReview(issueType) ? ['Root cause', 'Fix or mitigation', 'Verification'].filter(label => !evidenced.has(label)) : [];
  const rankedIssues = jiraIssues
    .filter(x => x.key !== issue.key && (x.linkedDuplicate || !x.fields.created || new Date(x.fields.created) <= created))
    .map(x => ({
      key: x.key,
      title: x.fields.summary || '',
      status: x.fields.status?.name || 'Unknown',
      statusCategory: x.fields.status?.statusCategory?.key || '',
      resolved: x.fields.resolutiondate || null,
      resolution: x.fields.resolution?.name || null,
      created: x.fields.created || null,
      score: overlap(title, x.fields.summary || ''),
      linkedDuplicate: Boolean(x.linkedDuplicate)
    }))
    .filter(x => x.linkedDuplicate || x.score >= 0.34)
    .sort((a, b) => Number(b.linkedDuplicate) - Number(a.linkedDuplicate) || b.score - a.score || String(b.resolved || '').localeCompare(String(a.resolved || '')));
  const related = [...rankedIssues.filter(x => x.linkedDuplicate), ...rankedIssues.filter(x => !x.linkedDuplicate).slice(0, 5)]
    .map(x => ({ ...x, possibleRecurrence: Boolean(x.statusCategory === 'done' && x.resolved && new Date(x.resolved) < created && !/duplicate|won.t do|declined|canceled|cancelled/i.test(x.resolution || '')) }));
  const knowledge = pages
    .map(x => ({
      id: String(x.id),
      title: x.title || '',
      fullText: plainText(x.body?.storage?.value || x.excerpt || ''),
      updated: x.version?.createdAt || x.version?.when || x.lastModified || null,
      webui: x.webui || x._links?.webui || null,
      score: 0.7 * overlap(title, x.title || '') + 0.3 * overlap(title, plainText(x.body?.storage?.value || x.excerpt || ''))
    }))
    .filter(x => x.score >= 0.2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 30)
    .map(x => {
      const markedOutdated = /\bstatus\s*:\s*(?:outdated|obsolete)\b/i.test(x.fullText);
      const oldRevision = x.updated ? (now - new Date(x.updated)) / 86400000 > 180 : false;
      const { fullText, ...visible } = x;
      return { ...visible, excerpt: fullText.slice(0, 480), stale: markedOutdated ? true : x.updated ? oldRevision : null, staleReason: markedOutdated ? 'Page explicitly marked outdated' : oldRevision ? 'Last updated over 180 days ago' : null };
    });
  const recurrenceCount = related.filter(x => x.possibleRecurrence).length;
  const staleCount = knowledge.filter(x => x.stale).length;
  return {
    issue: { key: issue.key, title, type: issueType, status: issue.fields.status?.name || 'Unknown', statusCategory: issue.fields.status?.statusCategory?.key || '', assigneeId: issue.fields.assignee?.accountId || null, assigneeName: issue.fields.assignee?.displayName || null },
    verdict: missing.length || recurrenceCount || staleCount ? 'Review evidence before closing' : related.length || knowledge.length ? 'No flagged signals in matched records' : 'No matching records found; manual review needed',
    missing,
    related,
    knowledge,
    counts: { related: related.length, recurrence: recurrenceCount, knowledge: knowledge.length, stale: staleCount },
    methodology: 'Explicit Jira duplicate links are listed first; remaining candidates are ranked by shared title terms divided by the shorter title term set. A 100% score means the shorter term set is contained in the longer one, not that titles are identical. An earlier resolved matching or linked issue is a possible recurrence. Bug and incident descriptions are checked for root cause, fix or mitigation, and verification. A knowledge page marked Status: outdated or last updated over 180 days ago needs revision. Review the linked records before taking action.'
  };
}
