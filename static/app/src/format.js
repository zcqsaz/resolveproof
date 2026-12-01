export const MIN_VERIFICATION_NOTE_LENGTH = 30;
export const RECEIPT_MAX_AGE_MS = 86400000;

const CLOSURE_SECTIONS = [
  {
    label: 'Root cause',
    detail: 'Write Root cause: followed by the specific cause in the issue description'
  },
  {
    label: 'Fix or mitigation',
    detail: 'Write Fix: or Mitigation: followed by the action taken'
  },
  {
    label: 'Verification',
    detail: 'Write Verification: followed by the test or monitoring result'
  }
];

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric'
});

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
});

const DEFECT_TYPE_PATTERN = /bug|incident|problem|defect|故障|缺陷|事故/i;

export function isDefectIssueType(issueType) {
  return Boolean(issueType) && DEFECT_TYPE_PATTERN.test(String(issueType));
}

export function buildJiraIssuePath(issueKey) {
  const key = typeof issueKey === 'string' ? issueKey.trim() : '';
  if (!key) return null;
  return `/browse/${encodeURIComponent(key)}`;
}

export function buildConfluencePagePath(webui, pageId) {
  const raw = typeof webui === 'string' ? webui.trim() : '';

  if (raw && !raw.startsWith('//') && !/^(?:javascript|data|vbscript):/i.test(raw)) {
    if (/^https?:\/\//i.test(raw)) {
      try {
        const parsed = new URL(raw);
        if (parsed.pathname === '/wiki' || parsed.pathname.startsWith('/wiki/')) {
          return `${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
      } catch {
        // Fall through to pageId fallback
      }
    } else {
      const withLeadingSlash = raw.startsWith('/') ? raw : `/${raw}`;
      if (/^\/wiki(?:\/|\?|$)/i.test(withLeadingSlash)) {
        return withLeadingSlash;
      }
      return `/wiki${withLeadingSlash}`;
    }
  }

  const id = pageId !== null && pageId !== undefined ? String(pageId).trim() : '';
  if (!id) return null;
  return `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(id)}`;
}

export function formatScore(score) {
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) return '0%';
  const clamped = Math.max(0, Math.min(1, numeric));
  return `${Math.round(clamped * 100)}%`;
}

export function scoreFraction(score) {
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(1, numeric));
}

export function formatDateInfo(isoValue, now = new Date()) {
  if (!isoValue) return null;
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) return null;

  const formatted = SHORT_DATE_FORMAT.format(parsed);
  const diffMs = now.getTime() - parsed.getTime();
  const days = Math.floor(diffMs / 86400000);

  let relative;
  if (days < 0) {
    relative = 'Scheduled later';
  } else if (days === 0) {
    relative = 'Today';
  } else if (days === 1) {
    relative = '1 day ago';
  } else if (days < 60) {
    relative = `${days} days ago`;
  } else if (days < 365) {
    const months = Math.round(days / 30);
    relative = `${months} mo ago`;
  } else {
    const years = Math.floor(days / 365);
    const remMonths = Math.floor((days % 365) / 30);
    relative = remMonths > 0 ? `${years} yr ${remMonths} mo ago` : `${years} yr ago`;
  }

  return { formatted, relative, days, iso: parsed.toISOString() };
}

export function formatDateTime(isoValue) {
  if (!isoValue) return null;
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    formatted: DATE_TIME_FORMAT.format(parsed),
    iso: parsed.toISOString()
  };
}

export function formatTimeStamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  }).format(date);
}

export function buildDescriptionChecks(missingList) {
  const missing = Array.isArray(missingList) ? missingList.filter(Boolean) : [];
  const missingSet = new Set(missing);

  const checks = CLOSURE_SECTIONS.map((item) => ({
    label: item.label,
    detail: item.detail,
    missing: missingSet.has(item.label)
  }));

  for (const extraLabel of missing) {
    if (!CLOSURE_SECTIONS.some((item) => item.label === extraLabel)) {
      checks.push({
        label: extraLabel,
        detail: 'Reported missing from current issue description',
        missing: true
      });
    }
  }

  return checks;
}

export function normalizeReceipt(raw) {
  if (!raw || typeof raw !== 'object') return null;

  return {
    issueKey: String(raw.issueKey || ''),
    issueUpdated: raw.issueUpdated ? String(raw.issueUpdated) : null,
    signedAt: raw.signedAt ? String(raw.signedAt) : null,
    signerAccountId: String(raw.signerAccountId || ''),
    signerName: String(raw.signerName || ''),
    verificationNote: String(raw.verificationNote || ''),
    searchCoverage: raw.searchCoverage || null,
    reviewedKeys: Array.isArray(raw.reviewedKeys)
      ? raw.reviewedKeys.map(String).filter(Boolean)
      : [],
    reviewedPages: Array.isArray(raw.reviewedPages)
      ? raw.reviewedPages
          .filter((item) => item && typeof item === 'object')
          .map((item) => ({
            id: String(item.id || ''),
            updated: item.updated ? String(item.updated) : null
          }))
          .filter((item) => item.id)
      : [],
    excludedPages: Array.isArray(raw.excludedPages)
      ? raw.excludedPages.map(item => ({ id: String(item.id || ''), updated: item.updated || null, reason: String(item.reason || '') })).filter(item => item.id)
      : []
  };
}

export function normalizeReport(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Resolver returned an empty response.');
  }

  const issue = payload.issue && typeof payload.issue === 'object'
    ? {
        key: String(payload.issue.key || ''),
        title: String(payload.issue.title || ''),
        type: String(payload.issue.type || ''),
        status: String(payload.issue.status || 'Unknown'),
        statusCategory: String(payload.issue.statusCategory || ''),
        assigneeId: payload.issue.assigneeId ? String(payload.issue.assigneeId) : null,
        assigneeName: payload.issue.assigneeName ? String(payload.issue.assigneeName) : null
      }
    : { key: '', title: '', type: '', status: 'Unknown', assigneeName: null };

  const missing = Array.isArray(payload.missing) ? payload.missing.map(String) : [];

  const related = Array.isArray(payload.related)
    ? payload.related.map((item) => ({
        key: String(item.key || ''),
        title: String(item.title || ''),
        status: String(item.status || 'Unknown'),
        statusCategory: String(item.statusCategory || ''),
        resolved: item.resolved || null,
        resolution: item.resolution ? String(item.resolution) : null,
        created: item.created || null,
        score: Number.isFinite(Number(item.score)) ? Number(item.score) : 0,
        linkedDuplicate: Boolean(item.linkedDuplicate),
        possibleRecurrence: Boolean(item.possibleRecurrence)
      }))
    : [];

  const knowledge = Array.isArray(payload.knowledge)
    ? payload.knowledge.map((item) => ({
        id: String(item.id || ''),
        title: String(item.title || 'Untitled page'),
        excerpt: String(item.excerpt || '').trim(),
        updated: item.updated || null,
        webui: item.webui ? String(item.webui) : null,
        score: Number.isFinite(Number(item.score)) ? Number(item.score) : 0,
        stale: item.stale === true ? true : item.stale === false ? false : null,
        staleReason: item.staleReason ? String(item.staleReason) : null
      }))
    : [];

  const counts = {
    related: Number.isFinite(Number(payload.counts?.related))
      ? Number(payload.counts.related)
      : related.length,
    recurrence: Number.isFinite(Number(payload.counts?.recurrence))
      ? Number(payload.counts.recurrence)
      : related.filter((item) => item.possibleRecurrence).length,
    knowledge: Number.isFinite(Number(payload.counts?.knowledge))
      ? Number(payload.counts.knowledge)
      : knowledge.length,
    stale: Number.isFinite(Number(payload.counts?.stale))
      ? Number(payload.counts.stale)
      : knowledge.filter((item) => item.stale === true).length
  };

  const searchCoverage = payload.searchCoverage && typeof payload.searchCoverage === 'object'
    ? {
        complete: Boolean(payload.searchCoverage.complete),
        skipped: Boolean(payload.searchCoverage.skipped),
        jiraLimitReached: Boolean(payload.searchCoverage.jiraLimitReached),
        confluenceLimitReached: Boolean(payload.searchCoverage.confluenceLimitReached),
        narrowed: Boolean(payload.searchCoverage.narrowed),
        confluenceTermsPerPage: Number(payload.searchCoverage.confluenceTermsPerPage || 2),
        terms: Array.isArray(payload.searchCoverage.terms)
          ? payload.searchCoverage.terms.map(String).filter(Boolean)
          : []
      }
    : { complete: false, skipped: true, jiraLimitReached: false, confluenceLimitReached: false, narrowed: false, confluenceTermsPerPage: 2, terms: [] };

  return {
    issue,
    viewerAccountId: payload.viewerAccountId ? String(payload.viewerAccountId) : null,
    verdict: String(payload.verdict || ''),
    missing,
    related,
    knowledge,
    counts,
    searchCoverage,
    confluenceWarning: payload.confluenceWarning ? String(payload.confluenceWarning) : null,
    issueUpdated: payload.issueUpdated ? String(payload.issueUpdated) : null,
    receipt: normalizeReceipt(payload.receipt),
    methodology: String(payload.methodology || '')
  };
}

export function getRequiredRelatedItems(report) {
  if (!report || !Array.isArray(report.related)) return [];
  return report.related.filter((item) => item.linkedDuplicate || item.possibleRecurrence);
}

export function getPageReviewToken(page) {
  return `${page.id}::${Date.parse(page.updated)}`;
}

export function sameInstant(left, right) {
  const a = Date.parse(left);
  return Number.isFinite(a) && a === Date.parse(right);
}

export function receiptExclusions(receipt) {
  return Object.fromEntries((receipt?.excludedPages || []).map(page => [page.id, { token: getPageReviewToken(page), reason: page.reason }]));
}

export function getSignOffBlockers(report, excludedPages = {}) {
  if (!report || !isDefectIssueType(report.issue.type)) return [];

  const blockers = [];

  if (!report.searchCoverage.complete) {
    const details = report.searchCoverage.skipped
      ? `Only ${report.searchCoverage.terms.length} specific symptom terms detected. Add symptoms to the Jira summary.`
      : `${report.searchCoverage.jiraLimitReached ? 'Jira returned more than 300 issues. ' : ''}${report.searchCoverage.confluenceLimitReached ? 'Even the strictest Confluence symptom query returned more than 30 pages. ' : ''}Replace generic words in the Jira summary with distinctive symptoms.`;
    blockers.push({
      id: 'incomplete-search',
      label: 'Evidence search incomplete',
      detail: `${details} Refresh after editing.`
    });
  }

  if (report.confluenceWarning) {
    blockers.push({
      id: 'confluence-unavailable',
      label: 'Confluence unavailable',
      detail: `${report.confluenceWarning} Connect or restore Confluence access, then refresh.`
    });
  }

  if (report.viewerAccountId && report.issue.assigneeId !== report.viewerAccountId && !evaluateReceiptState(report.receipt, report.issueUpdated, report.knowledge).valid) {
    blockers.push({ id: 'assignee', label: 'Owner assignment required', detail: 'Assign this issue to yourself in Jira, then refresh before signing off.' });
  }

  if (report.missing.length > 0) {
    blockers.push({
      id: 'missing-evidence',
      label: 'Missing closure evidence',
      detail: `Add ${report.missing.join(', ')} to the issue description, then refresh.`
    });
  }

  const applicablePages = report.knowledge.filter(page => !excludedPages[page.id]);
  const stalePages = applicablePages.filter(page => page.stale === true);
  if (stalePages.length > 0) {
    const staleTitles = report.knowledge
      .filter((page) => page.stale === true && !excludedPages[page.id])
      .map((page) => page.title)
      .filter(Boolean)
      .slice(0, 3);
    const titleHint = staleTitles.length > 0 ? ` (${staleTitles.join(', ')})` : '';
    blockers.push({
      id: 'stale-kb',
      label: 'Confluence guidance needs revision',
      detail: `${stalePages.length} applicable ${stalePages.length === 1 ? 'page requires' : 'pages require'} an update${titleHint}. Revise in Confluence, or mark an unrelated candidate with a reason below.`
    });
  }

  if (applicablePages.some(page => page.stale === null)) {
    blockers.push({ id: 'unknown-freshness', label: 'Knowledge freshness unknown', detail: 'A matching Confluence page has no reliable update date. Restore page metadata and refresh.' });
  }

  if (Object.values(excludedPages).some(item => String(item.reason || '').trim().length < 20)) {
    blockers.push({ id: 'exclusion-reason', label: 'Explain unrelated page', detail: 'Each excluded Confluence candidate needs a specific reason of at least 20 characters.' });
  }

  return blockers;
}

export function evaluateReceiptState(receipt, issueUpdated, knowledge = [], now = Date.now()) {
  if (!receipt) {
    return { status: 'none', valid: false, reason: null, expiresAt: null };
  }

  if (issueUpdated && !sameInstant(receipt.issueUpdated, issueUpdated)) {
    return {
      status: 'superseded',
      valid: false,
      reason: 'The issue was modified after sign-off. Refresh evidence and sign off again before closing.',
      expiresAt: null
    };
  }

  const snapshots = [...(receipt.reviewedPages || []), ...(receipt.excludedPages || [])];
  if (knowledge.length !== snapshots.length || snapshots.some(snapshot => !sameInstant(knowledge.find(page => page.id === snapshot.id)?.updated, snapshot.updated))) {
    return {
      status: 'superseded',
      valid: false,
      reason: 'Matched Confluence evidence changed after sign-off. Refresh, classify the current pages, and sign off again before closing.',
      expiresAt: null
    };
  }

  const signedMs = receipt.signedAt ? new Date(receipt.signedAt).getTime() : NaN;
  const age = now - signedMs;
  if (!Number.isFinite(age) || age < 0 || age > RECEIPT_MAX_AGE_MS) {
    return {
      status: 'expired',
      valid: false,
      reason: 'Closure sign-off expired after 24 hours. Refresh evidence and sign off again before closing.',
      expiresAt: null
    };
  }

  return {
    status: 'valid',
    valid: true,
    reason: null,
    expiresAt: new Date(signedMs + RECEIPT_MAX_AGE_MS).toISOString()
  };
}
