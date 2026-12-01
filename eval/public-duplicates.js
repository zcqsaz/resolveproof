import { overlap } from '../src/analyze.js';

// Public Jira Duplicate links are held-out labels for evaluating title ranking.
// At each query's creation time, only older issues are eligible candidates.
// The ranker never reads issue links. This does not measure Forge API search or closure quality.
const jql = 'project = JRASERVER AND issuetype = Bug AND created < "2026-12-02" ORDER BY created DESC';
const url = `https://jira.atlassian.com/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=1000&fields=summary,issuelinks,created`;
const response = await fetch(url);
if (!response.ok) throw new Error(`Public Jira search returned ${response.status}`);
const data = await response.json();
const issues = data.issues || [];
const byKey = new Map(issues.map(issue => [issue.key, issue]));
const cases = [];

for (const issue of issues) {
  const linked = (issue.fields.issuelinks || [])
    .filter(link => link.type?.name === 'Duplicate')
    .map(link => link.outwardIssue?.key || link.inwardIssue?.key)
    .filter(key => key && key !== issue.key && byKey.has(key) && new Date(byKey.get(key).fields.created) < new Date(issue.fields.created));
  if (!linked.length) continue;
  const ranked = issues
    .filter(candidate => candidate.key !== issue.key && new Date(candidate.fields.created) < new Date(issue.fields.created))
    .map(candidate => ({ key: candidate.key, score: overlap(issue.fields.summary || '', candidate.fields.summary || '') }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const linkedResults = linked.map(key => ({ key, rank: ranked.findIndex(item => item.key === key) + 1, score: ranked.find(item => item.key === key)?.score || 0 }));
  cases.push({ key: issue.key, linkedResults });
}

const count = cases.length;
const uniquePairs = new Set(cases.flatMap(item => item.linkedResults.map(link => [item.key, link.key].sort().join('|')))).size;
const atThreshold = cases.filter(item => item.linkedResults.some(link => link.score >= 0.34)).length;
const atFive = cases.filter(item => item.linkedResults.some(link => link.rank <= 5 && link.score >= 0.34)).length;
const missed = cases.filter(item => !item.linkedResults.some(link => link.score >= 0.34)).slice(0, 8);
console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  source: url,
  issuesFetched: issues.length,
  uniqueLinkedPairs: uniquePairs,
  linkedDuplicateQueries: count,
  linkedDuplicateRecallAtThreshold: count ? atThreshold / count : null,
  linkedDuplicateRecallAtFive: count ? atFive / count : null,
  missedExamples: missed
}, null, 2));
