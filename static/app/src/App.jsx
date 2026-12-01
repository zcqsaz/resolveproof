import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke, router, view } from '@forge/bridge';
import {
  MIN_VERIFICATION_NOTE_LENGTH,
  buildConfluencePagePath,
  buildDescriptionChecks,
  buildJiraIssuePath,
  evaluateReceiptState,
  formatDateInfo,
  formatDateTime,
  formatScore,
  formatTimeStamp,
  getPageReviewToken,
  getRequiredRelatedItems,
  getSignOffBlockers,
  isDefectIssueType,
  normalizeReceipt,
  normalizeReport,
  receiptExclusions,
  sameInstant,
  scoreFraction
} from './format.js';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ErrorCircleIcon,
  ExternalLinkIcon,
  InfoIcon,
  LinkIcon,
  RefreshIcon,
  ShieldCheckIcon
} from './icons.jsx';

const EXCERPT_COLLAPSE_THRESHOLD = 175;

function ScoreMeter({ score, label }) {
  const pctText = formatScore(score);
  const widthPct = `${Math.round(scoreFraction(score) * 100)}%`;

  return (
    <span className="score-meter" title={`${label}: ${pctText}`}>
      <span className="score-track" aria-hidden="true">
        <span className="score-fill" style={{ width: widthPct }} />
      </span>
      <span className="score-value">{pctText}</span>
    </span>
  );
}

function LoadingSkeleton() {
  return (
    <div className="panel-shell" aria-busy="true" aria-live="polite">
      <div className="verdict-band is-neutral">
        <div className="verdict-top">
          <div className="skeleton-stack">
            <div className="skeleton skeleton-title" />
            <div className="skeleton skeleton-subtitle" />
          </div>
        </div>
      </div>

      <div className="ledger-section">
        <div className="skeleton skeleton-heading" />
        <div className="skeleton-rows">
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row short" />
        </div>
      </div>

      <p className="loading-caption">
        Checking closure evidence, duplicate links, related Jira issues, Confluence pages, and sign-off receipt...
      </p>
    </div>
  );
}

function ErrorState({ message, onRetry, retrying }) {
  return (
    <div className="panel-shell" role="alert">
      <div className="error-panel">
        <div className="error-header">
          <ErrorCircleIcon className="icon-error" />
          <h1 className="verdict-title">Unable to load closure evidence</h1>
        </div>
        <p className="error-message">{message}</p>
        <p className="error-hint">
          Verify this panel is opened inside a Jira work item and that your account has permission to read project issues.
        </p>
        <div className="error-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={onRetry}
            disabled={retrying}
          >
            <RefreshIcon className={retrying ? 'spin' : undefined} />
            <span>{retrying ? 'Retrying...' : 'Retry analysis'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function ReceiptCard({
  receipt,
  receiptState,
  isDefect,
  isClosed,
  currentIssueUpdated,
  knowledgeById,
  hasBlockers,
  showResignForm,
  onToggleResignForm,
  onOpenLink
}) {
  const signedAtInfo = formatDateTime(receipt.signedAt);
  const signedRelative = formatDateInfo(receipt.signedAt);
  const snapshotUpdated = formatDateTime(receipt.issueUpdated);
  const expiresInfo = formatDateTime(receiptState.expiresAt);

  let badgeLabel = 'Historical receipt';
  let badgeTone = 'is-neutral';
  if (isClosed) {
    badgeLabel = 'Historical receipt';
    badgeTone = 'is-neutral';
  } else if (isDefect) {
    if (receiptState.status === 'valid' && hasBlockers) {
      badgeLabel = 'Recheck required';
      badgeTone = 'is-warn';
    } else if (receiptState.status === 'valid') {
      badgeLabel = 'Valid for closure';
      badgeTone = 'is-ok';
    } else if (receiptState.status === 'superseded') {
      badgeLabel = 'Superseded — evidence changed';
      badgeTone = 'is-warn';
    } else if (receiptState.status === 'expired') {
      badgeLabel = 'Expired (>24h)';
      badgeTone = 'is-warn';
    }
  }

  return (
    <section
      className={`receipt-card ${isClosed ? '' : isDefect && receiptState.valid && !hasBlockers ? 'is-valid' : 'is-stale-receipt'}`}
      aria-labelledby="heading-receipt"
    >
      <div className="receipt-head">
        <div className="receipt-title-group">
          <ShieldCheckIcon className="receipt-icon" />
          <h2 id="heading-receipt" className="section-title">
            Signed closure receipt
          </h2>
        </div>
        <span className={`status-cell ${badgeTone}`}>{badgeLabel}</span>
      </div>

      {isDefect && !isClosed && !receiptState.valid && receiptState.reason && (
        <p className="receipt-alert" role="status">
          {receiptState.reason}
        </p>
      )}

      {isDefect && !isClosed && receiptState.valid && hasBlockers && (
        <p className="receipt-alert" role="status">
          Current evidence checks flagged blocking items below. Resolve them before recording a new sign-off.
        </p>
      )}

      <dl className="receipt-grid">
        <div className="receipt-field">
          <dt className="receipt-label">Signed by</dt>
          <dd className="receipt-value">{receipt.signerName || receipt.signerAccountId || 'Unknown'}</dd>
        </div>

        <div className="receipt-field">
          <dt className="receipt-label">Signed at</dt>
          <dd className="receipt-value">
            {signedAtInfo ? (
              <time dateTime={signedAtInfo.iso} title={signedAtInfo.iso}>
                {signedAtInfo.formatted}
                {signedRelative ? ` (${signedRelative.relative})` : ''}
              </time>
            ) : (
              'Unavailable'
            )}
            {isDefect && receiptState.valid && expiresInfo && (
              <span className="receipt-sub-note">
                Valid until {expiresInfo.formatted}
              </span>
            )}
          </dd>
        </div>

        <div className="receipt-field">
          <dt className="receipt-label">Issue revision snapshot</dt>
          <dd className="receipt-value">
            {receipt.issueKey && <span className="mono-val">{receipt.issueKey}</span>}
            {snapshotUpdated ? (
              <>
                {receipt.issueKey && <span className="context-sep" aria-hidden="true"> · </span>}
                <time dateTime={snapshotUpdated.iso} title={snapshotUpdated.iso}>
                  Updated {snapshotUpdated.formatted}
                </time>
              </>
            ) : (
              'Unavailable'
            )}
            {isDefect && !isClosed && currentIssueUpdated && (
              <span className={`receipt-match ${sameInstant(receipt.issueUpdated, currentIssueUpdated) ? 'is-ok' : 'is-warn'}`}>
                {sameInstant(receipt.issueUpdated, currentIssueUpdated) ? 'Matches current issue' : 'Differs from current issue'}
              </span>
            )}
          </dd>
        </div>
      </dl>

      <div className="receipt-note-block">
        <div className="receipt-label">Verification note</div>
        <p className="receipt-note-text">{receipt.verificationNote}</p>
        {receipt.searchCoverage?.narrowed && (
          <p className="note-hint">Confluence search was narrowed to pages matching at least {receipt.searchCoverage.confluenceTermsPerPage} of: {(receipt.searchCoverage.terms || []).join(', ')}. Fewer-term pages were outside this query scope.</p>
        )}
      </div>

      <div className="receipt-snapshot">
        <div className="snapshot-group">
          <span className="receipt-label">Reviewed Jira records</span>
          {receipt.reviewedKeys.length === 0 ? (
            <span className="snapshot-empty">None required at sign-off</span>
          ) : (
            <ul className="snapshot-list">
              {receipt.reviewedKeys.map((key) => {
                const href = buildJiraIssuePath(key);
                return (
                  <li key={key} className="snapshot-chip">
                    {href ? (
                      <a
                        href={href}
                        className="snapshot-link"
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenLink(href, key);
                        }}
                      >
                        <span>{key}</span>
                        <ExternalLinkIcon className="link-icon" />
                      </a>
                    ) : (
                      <span>{key}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="snapshot-group">
          <span className="receipt-label">Reviewed Confluence pages</span>
          {receipt.reviewedPages.length === 0 ? (
            <span className="snapshot-empty">None matched at sign-off</span>
          ) : (
            <ul className="snapshot-list">
              {receipt.reviewedPages.map((entry) => {
                const currentMatch = knowledgeById.get(entry.id);
                const href = buildConfluencePagePath(currentMatch?.webui || null, entry.id);
                const updatedInfo = formatDateInfo(entry.updated);
                const label = currentMatch?.title
                  ? `${currentMatch.title} (#${entry.id})`
                  : `Page #${entry.id}`;
                return (
                  <li key={entry.id} className="snapshot-chip">
                    {href ? (
                      <a
                        href={href}
                        className="snapshot-link"
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenLink(href, label);
                        }}
                      >
                        <span>{label}</span>
                        <ExternalLinkIcon className="link-icon" />
                      </a>
                    ) : (
                      <span>{label}</span>
                    )}
                    <span className="snapshot-meta">
                      {updatedInfo ? `rev ${updatedInfo.formatted}` : 'date unavailable'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {receipt.excludedPages.length > 0 && (
          <div className="snapshot-group">
            <span className="receipt-label">Excluded search candidates</span>
            <ul className="snapshot-list">
              {receipt.excludedPages.map(page => (
                <li key={page.id} className="snapshot-chip">
                  <span>Page #{page.id}: {page.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {isDefect && !isClosed && receiptState.valid && !hasBlockers && (
        <div className="receipt-footer">
          <span className="receipt-footer-copy">
            Workflow validation accepts this receipt while the issue remains unchanged within 24 hours.
          </span>
          <button
            type="button"
            className="btn-secondary"
            onClick={onToggleResignForm}
          >
            {showResignForm ? 'Hide re-sign form' : 'Record updated sign-off'}
          </button>
        </div>
      )}
    </section>
  );
}

export default function App() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const [lastChecked, setLastChecked] = useState(null);
  const [expandedPages, setExpandedPages] = useState({});

  const [reviewedKeys, setReviewedKeys] = useState({});
  const [reviewedPages, setReviewedPages] = useState({});
  const [excludedPages, setExcludedPages] = useState({});
  const [verificationNote, setVerificationNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [signOffError, setSignOffError] = useState(null);
  const [showResignForm, setShowResignForm] = useState(false);

  const requestIdRef = useRef(0);
  const currentIssueKeyRef = useRef('');

  const loadEvidence = useCallback(async ({ isRefresh = false } = {}) => {
    const reqId = ++requestIdRef.current;

    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLinkError(null);

    try {
      const payload = await invoke('analyze');
      if (reqId !== requestIdRef.current) return;

      const normalized = normalizeReport(payload);
      const switchedIssue = Boolean(
        currentIssueKeyRef.current &&
        normalized.issue.key &&
        currentIssueKeyRef.current !== normalized.issue.key
      );
      currentIssueKeyRef.current = normalized.issue.key;

      setReport(normalized);
      setError(null);
      setSignOffError(null);
      setLastChecked(new Date());
      setExpandedPages({});

      if (switchedIssue) {
        setReviewedKeys({});
        setReviewedPages({});
        setExcludedPages({});
        setVerificationNote('');
        setShowResignForm(false);
      } else {
        const validKeys = new Set(getRequiredRelatedItems(normalized).map((item) => item.key));
        setReviewedKeys((prev) => {
          const next = {};
          for (const key of Object.keys(prev)) {
            if (prev[key] && validKeys.has(key)) next[key] = true;
          }
          return next;
        });

        const validPageTokens = new Map(
          normalized.knowledge.map((page) => [page.id, getPageReviewToken(page)])
        );
        setReviewedPages((prev) => {
          const next = {};
          for (const [id, token] of Object.entries(prev)) {
            if (token && validPageTokens.get(id) === token) {
              next[id] = token;
            }
          }
          return next;
        });
        setExcludedPages((prev) => {
          if (normalized.receipt) {
            const currentPages = normalized.receipt.excludedPages.every(snapshot => normalized.knowledge.some(page => page.id === snapshot.id && sameInstant(page.updated, snapshot.updated)));
            return (evaluateReceiptState(normalized.receipt, normalized.issueUpdated, normalized.knowledge).valid || (normalized.issue.statusCategory === 'done' && currentPages))
              ? receiptExclusions(normalized.receipt)
              : {};
          }
          return Object.fromEntries(Object.entries(prev).filter(([id, decision]) => validPageTokens.get(id) === decision.token));
        });
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      const msg = err instanceof Error && err.message
        ? err.message
        : typeof err === 'string' && err
          ? err
          : 'Unexpected error while analyzing this issue.';
      setError(msg);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (view?.theme?.enable) {
      Promise.resolve(view.theme.enable()).catch(() => {});
    }
    loadEvidence();
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadEvidence]);

  const handleOpenLink = useCallback(async (path, label) => {
    if (!path) return;
    setLinkError(null);
    try {
      await router.open(path);
    } catch (err) {
      const reason = err instanceof Error && err.message
        ? err.message
        : 'Unable to open link through Forge router.';
      setLinkError(`Could not open ${label}: ${reason}`);
    }
  }, []);

  const toggleExcerpt = useCallback((pageId) => {
    setExpandedPages((prev) => ({ ...prev, [pageId]: !prev[pageId] }));
  }, []);

  const toggleReviewedKey = useCallback((issueKey) => {
    setReviewedKeys((prev) => ({ ...prev, [issueKey]: !prev[issueKey] }));
    setSignOffError(null);
  }, []);

  const toggleReviewedPage = useCallback((page) => {
    const token = getPageReviewToken(page);
    setReviewedPages((prev) => ({
      ...prev,
      [page.id]: prev[page.id] === token ? '' : token
    }));
    setSignOffError(null);
  }, []);

  const toggleExcludedPage = useCallback((page) => {
    setExcludedPages(prev => {
      const next = { ...prev };
      if (next[page.id]) delete next[page.id];
      else next[page.id] = { token: getPageReviewToken(page), reason: '' };
      return next;
    });
    setReviewedPages(prev => ({ ...prev, [page.id]: '' }));
    setSignOffError(null);
  }, []);

  const descriptionChecks = useMemo(
    () => (report ? buildDescriptionChecks(report.missing) : []),
    [report]
  );

  const knowledgeById = useMemo(
    () => new Map((report?.knowledge || []).map((page) => [page.id, page])),
    [report]
  );

  const requiredRelated = useMemo(
    () => getRequiredRelatedItems(report),
    [report]
  );

  const blockers = useMemo(
    () => getSignOffBlockers(report, excludedPages),
    [report, excludedPages]
  );

  const isDefect = Boolean(report && isDefectIssueType(report.issue.type));
  const isClosed = report?.issue.statusCategory === 'done';
  const receiptState = useMemo(
    () => evaluateReceiptState(report?.receipt || null, report?.issueUpdated || null, report?.knowledge || []),
    [report]
  );

  const checkedRequiredKeys = useMemo(
    () => requiredRelated.filter((item) => Boolean(reviewedKeys[item.key])).map((item) => item.key),
    [requiredRelated, reviewedKeys]
  );

  const uncheckedRequiredKeys = useMemo(
    () => requiredRelated.filter((item) => !reviewedKeys[item.key]).map((item) => item.key),
    [requiredRelated, reviewedKeys]
  );

  const checkedPageIds = useMemo(
    () => (report?.knowledge || [])
      .filter((page) => !excludedPages[page.id] && reviewedPages[page.id] === getPageReviewToken(page))
      .map((page) => page.id),
    [report, reviewedPages, excludedPages]
  );

  const uncheckedPages = useMemo(
    () => (report?.knowledge || []).filter((page) => !excludedPages[page.id] && reviewedPages[page.id] !== getPageReviewToken(page)),
    [report, reviewedPages, excludedPages]
  );
  const staleApplicable = (report?.knowledge || []).filter(page => page.stale === true && !excludedPages[page.id]).length;
  const excludedCount = Object.keys(excludedPages).length;

  const trimmedNote = verificationNote.trim();
  const remainingNoteChars = Math.max(0, MIN_VERIFICATION_NOTE_LENGTH - trimmedNote.length);

  const canSubmitSignOff = Boolean(
    isDefect &&
    blockers.length === 0 &&
    uncheckedRequiredKeys.length === 0 &&
    uncheckedPages.length === 0 &&
    remainingNoteChars === 0 &&
    !submitting &&
    !refreshing
  );

  const handleSignOff = useCallback(async (event) => {
    event.preventDefault();
    if (!canSubmitSignOff || !report) return;

    setSubmitting(true);
    setSignOffError(null);

    try {
      const rawReceipt = await invoke('signOff', {
        issueUpdated: report.issueUpdated,
        pageVersions: report.knowledge.map(page => ({ id: page.id, updated: page.updated })),
        note: trimmedNote,
        reviewedKeys: checkedRequiredKeys,
        reviewedPageIds: checkedPageIds,
        excludedPages: Object.entries(excludedPages).map(([id, decision]) => ({ id, reason: decision.reason.trim() }))
      });
      const signedReceipt = normalizeReceipt(rawReceipt);
      setReport((prev) => (prev ? {
        ...prev,
        receipt: signedReceipt
      } : prev));
      setReviewedKeys({});
      setReviewedPages({});
      setExcludedPages(receiptExclusions(signedReceipt));
      setVerificationNote('');
      setShowResignForm(false);
      setLastChecked(new Date());
      await loadEvidence({ isRefresh: true });
    } catch (err) {
      const msg = err instanceof Error && err.message
        ? err.message
        : typeof err === 'string' && err
          ? err
          : 'Closure sign-off failed. Refresh evidence and try again.';
      setSignOffError(msg);
    } finally {
      setSubmitting(false);
    }
  }, [canSubmitSignOff, report, trimmedNote, checkedRequiredKeys, checkedPageIds, excludedPages, loadEvidence]);

  if (loading && !report) {
    return <LoadingSkeleton />;
  }

  if (error && !report) {
    return (
      <ErrorState
        message={error}
        onRetry={() => loadEvidence({ isRefresh: false })}
        retrying={loading}
      />
    );
  }

  if (!report) {
    return (
      <ErrorState
        message="No analysis data was returned."
        onRetry={() => loadEvidence({ isRefresh: false })}
        retrying={loading}
      />
    );
  }

  const hasBlockers = blockers.length > 0;
  const searchSkipped = report.searchCoverage.skipped;
  const showInteractiveSignOff = isDefect && !isClosed && (!receiptState.valid || showResignForm || hasBlockers);
  const showReviewCheckboxes = isDefect && !isClosed && (!receiptState.valid || showResignForm);
  const issueUpdatedInfo = formatDateTime(report.issueUpdated);

  let headerTone = 'is-neutral';
  let headerTitle = 'Closure sign-off skipped';
  let headerSub = '';

  if (!isDefect) {
    headerTone = 'is-neutral';
    headerTitle = 'Closure sign-off skipped';
    headerSub = report.issue.type
      ? `${report.issue.type} work items do not require defect closure sign-off.`
      : 'Non-defect work items do not require defect closure sign-off.';
  } else if (isClosed) {
    headerTone = 'is-neutral';
    headerTitle = report.receipt ? 'Closed · signed receipt on record' : 'Issue already closed';
    headerSub = report.receipt
      ? 'The recorded receipt is retained as closure history. Reopening and closing again requires a new sign-off.'
      : 'No ResolveProof closure receipt is recorded for this issue.';
  } else if (hasBlockers) {
    headerTone = 'is-blocked';
    headerTitle = 'Closure sign-off blocked';
    headerSub = `${blockers.length} blocking ${blockers.length === 1 ? 'condition' : 'conditions'} must be resolved before signing off.`;
  } else if (receiptState.valid) {
    headerTone = 'is-clear';
    headerTitle = 'Closure evidence signed off';
    headerSub = 'Current receipt satisfies the closure workflow validator.';
  } else if (receiptState.status === 'superseded') {
    headerTone = 'is-review';
    headerTitle = 'Re-sign required — evidence updated';
    headerSub = receiptState.reason;
  } else if (receiptState.status === 'expired') {
    headerTone = 'is-review';
    headerTitle = 'Re-sign required — receipt expired';
    headerSub = 'The previous closure receipt is older than 24 hours.';
  } else {
    headerTone = 'is-review';
    headerTitle = 'Pre-closure evidence sign-off required';
    headerSub = 'Review flagged records and record a verification note before closing.';
  }

  let nextActionHint = 'All prerequisites met — ready to record closure receipt.';
  if (uncheckedRequiredKeys.length > 0 && uncheckedPages.length > 0) {
    nextActionHint = `Confirm review of ${uncheckedRequiredKeys.length} flagged Jira ${uncheckedRequiredKeys.length === 1 ? 'issue' : 'issues'} and ${uncheckedPages.length} Confluence ${uncheckedPages.length === 1 ? 'page' : 'pages'} below.`;
  } else if (uncheckedRequiredKeys.length > 0) {
    nextActionHint = `Confirm review of ${uncheckedRequiredKeys.join(', ')} in Related Jira issues below.`;
  } else if (uncheckedPages.length > 0) {
    nextActionHint = `Confirm review of ${uncheckedPages.length} remaining Confluence ${uncheckedPages.length === 1 ? 'page' : 'pages'} below.`;
  } else if (remainingNoteChars > 0) {
    nextActionHint = `Add ${remainingNoteChars} more ${remainingNoteChars === 1 ? 'character' : 'characters'} to the verification note.`;
  }

  return (
    <main className="panel-shell">
      <header className={`verdict-band ${headerTone}`}>
        <div className="verdict-top">
          <div className="verdict-heading-group">
            <span className={`verdict-icon ${headerTone}`}>
              {headerTone === 'is-clear' ? (
                <CheckCircleIcon />
              ) : headerTone === 'is-blocked' ? (
                <ErrorCircleIcon />
              ) : headerTone === 'is-review' ? (
                <AlertTriangleIcon />
              ) : (
                <InfoIcon />
              )}
            </span>

            <div className="verdict-copy">
              <h1 className="verdict-title">{headerTitle}</h1>
              {headerSub && <p className="verdict-sub">{headerSub}</p>}
              <p className="issue-context">
                {report.issue.key && <span className="issue-key">{report.issue.key}</span>}
                {report.issue.type && (
                  <>
                    <span className="context-sep" aria-hidden="true">·</span>
                    <span className="issue-type">{report.issue.type}</span>
                  </>
                )}
                <span className="context-sep" aria-hidden="true">·</span>
                <span className="issue-status">{report.issue.status}</span>
                {issueUpdatedInfo && (
                  <>
                    <span className="context-sep" aria-hidden="true">·</span>
                    <time className="checked-time" dateTime={issueUpdatedInfo.iso}>
                      Updated {issueUpdatedInfo.formatted}
                    </time>
                  </>
                )}
                {lastChecked && (
                  <>
                    <span className="context-sep" aria-hidden="true">·</span>
                    <span className="checked-time">Checked {formatTimeStamp(lastChecked)}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadEvidence({ isRefresh: true })}
            disabled={refreshing || submitting}
            aria-label="Refresh closure evidence"
          >
            <RefreshIcon className={refreshing ? 'spin' : undefined} />
            <span>{refreshing ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>

        {isDefect && !isClosed && (
          <div className="signal-strip" aria-label="Closure readiness signals">
            <span className={`signal-pill ${report.missing.length > 0 ? 'is-err' : 'is-ok'}`}>
              Closure fields: {3 - Math.min(3, report.missing.length)}/3
            </span>
            <span className={`signal-pill ${!report.searchCoverage.complete ? 'is-err' : 'is-neutral'}`}>
              Search: {searchSkipped ? 'Skipped' : !report.searchCoverage.complete ? 'Truncated' : report.searchCoverage.narrowed ? 'Narrowed' : 'Results checked'}
            </span>
            <span
              className={`signal-pill ${
                requiredRelated.length === 0
                  ? 'is-neutral'
                  : (isClosed && report.receipt) || (receiptState.valid && !showResignForm) || uncheckedRequiredKeys.length === 0
                    ? 'is-ok'
                    : 'is-warn'
              }`}
            >
              Jira review:{' '}
              {requiredRelated.length === 0
                ? 'None required'
                : (isClosed && report.receipt) || (receiptState.valid && !showResignForm)
                  ? `${requiredRelated.length} signed off`
                  : `${checkedRequiredKeys.length}/${requiredRelated.length} checked`}
            </span>
            <span
              className={`signal-pill ${
                report.confluenceWarning || staleApplicable > 0 || report.searchCoverage.confluenceLimitReached
                  ? 'is-err'
                  : searchSkipped || report.knowledge.length === 0
                    ? 'is-neutral'
                    : (isClosed && report.receipt) || (receiptState.valid && !showResignForm) || uncheckedPages.length === 0
                      ? 'is-ok'
                      : 'is-warn'
              }`}
            >
              Confluence:{' '}
              {report.confluenceWarning
                ? 'Unavailable'
                : searchSkipped
                  ? 'Skipped'
                  : report.searchCoverage.confluenceLimitReached
                    ? `${report.knowledge.length} shown · more unreviewed`
                  : staleApplicable > 0
                    ? `${staleApplicable} need revision`
                    : report.knowledge.length === 0
                      ? '0 matched'
                      : (isClosed && report.receipt) || (receiptState.valid && !showResignForm)
                        ? `${report.knowledge.length} classified`
                        : `${checkedPageIds.length}/${report.knowledge.length - excludedCount} reviewed · ${excludedCount} excluded`}
            </span>
          </div>
        )}
      </header>

      {error && (
        <div className="inline-notice is-error" role="alert">
          <ErrorCircleIcon className="notice-icon" />
          <div className="notice-body">
            <strong>Refresh failed:</strong> {error} Showing the previous evidence snapshot.
          </div>
        </div>
      )}

      {isDefect && !isClosed && report.searchCoverage.complete && !report.confluenceWarning && report.related.length === 0 && report.knowledge.length === 0 && (
        <div className="inline-notice is-info" role="status">
          <InfoIcon className="notice-icon" />
          <div className="notice-body">No matching Jira issues or Confluence pages were found. Title-term search can miss paraphrases; review project history and runbooks manually before signing off.</div>
        </div>
      )}

      {isDefect && !isClosed && report.searchCoverage.narrowed && (
        <div className="inline-notice is-info" role="status">
          <InfoIcon className="notice-icon" />
          <div className="notice-body">The broad Confluence query exceeded 30 results. This search includes pages matching at least {report.searchCoverage.confluenceTermsPerPage} of these symptoms: {report.searchCoverage.terms.join(', ')}. Pages matching fewer terms are outside this query scope; check other relevant runbooks manually.</div>
        </div>
      )}

      {linkError && (
        <div className="inline-notice is-error" role="alert">
          <ErrorCircleIcon className="notice-icon" />
          <div className="notice-body">{linkError}</div>
          <button
            type="button"
            className="notice-dismiss"
            onClick={() => setLinkError(null)}
            aria-label="Dismiss link error"
          >
            Dismiss
          </button>
        </div>
      )}

      {report.receipt && (
        <ReceiptCard
          receipt={report.receipt}
          receiptState={receiptState}
          isDefect={isDefect}
          isClosed={isClosed}
          currentIssueUpdated={report.issueUpdated}
          knowledgeById={knowledgeById}
          hasBlockers={hasBlockers}
          showResignForm={showResignForm}
          onToggleResignForm={() => setShowResignForm((prev) => !prev)}
          onOpenLink={handleOpenLink}
        />
      )}

      {!isDefect ? (
        <section className="skip-notice" aria-labelledby="heading-skip">
          <InfoIcon className="notice-icon" />
          <div className="notice-body">
            <h2 id="heading-skip" className="skip-title">
              Sign-off not required for {report.issue.type || 'this'} work item
            </h2>
            <p className="skip-copy">
              ResolveProof closure sign-off and workflow validation only enforce receipts on bugs, defects, incidents, and problems. Reference records below are read-only.
            </p>
          </div>
        </section>
      ) : showInteractiveSignOff ? (
        <section className="signoff-section" aria-labelledby="heading-signoff">
          <div className="section-header">
            <h2 id="heading-signoff" className="section-title">
              {receiptState.valid ? 'Record updated closure sign-off' : 'Pre-closure sign-off'}
            </h2>
            <span className={`status-cell ${hasBlockers ? 'is-err' : canSubmitSignOff ? 'is-ok' : 'is-warn'}`}>
              {hasBlockers ? 'Blocked' : canSubmitSignOff ? 'Ready to sign' : 'Checklist incomplete'}
            </span>
          </div>

          {hasBlockers ? (
            <div className="blocker-panel" role="region" aria-label="Sign-off blocking reasons">
              <p className="blocker-intro">
                Sign-off is blocked until the following {blockers.length === 1 ? 'issue is' : 'issues are'} resolved and refreshed:
              </p>
              <ul className="blocker-list">
                {blockers.map((blocker) => (
                  <li key={blocker.id} className="blocker-item">
                    <ErrorCircleIcon className="blocker-icon" />
                    <div className="blocker-copy">
                      <span className="blocker-label">{blocker.label}:</span>{' '}
                      <span className="blocker-detail">{blocker.detail}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="signoff-actions">
                <button type="button" className="btn-primary" disabled>
                  <ShieldCheckIcon />
                  <span>Sign off closure evidence</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => loadEvidence({ isRefresh: true })}
                  disabled={refreshing}
                >
                  <RefreshIcon className={refreshing ? 'spin' : undefined} />
                  <span>{refreshing ? 'Refreshing...' : 'Refresh after fixing'}</span>
                </button>
              </div>
            </div>
          ) : (
            <form className="signoff-form" onSubmit={handleSignOff} noValidate>
              <div className="attestation-summary" aria-label="Sign-off requirements">
                <span className={`attest-item ${uncheckedRequiredKeys.length === 0 ? 'is-done' : 'is-pending'}`}>
                  {uncheckedRequiredKeys.length === 0 ? <CheckCircleIcon /> : <AlertTriangleIcon />}
                  <span>
                    Flagged Jira:{' '}
                    {requiredRelated.length === 0
                      ? 'None required'
                      : `${checkedRequiredKeys.length}/${requiredRelated.length} reviewed`}
                  </span>
                </span>

                <span className={`attest-item ${uncheckedPages.length === 0 ? 'is-done' : 'is-pending'}`}>
                  {uncheckedPages.length === 0 ? <CheckCircleIcon /> : <AlertTriangleIcon />}
                  <span>
                    Confluence pages:{' '}
                    {report.knowledge.length === 0
                      ? 'None matched'
                      : `${checkedPageIds.length}/${report.knowledge.length - excludedCount} reviewed · ${excludedCount} excluded`}
                  </span>
                </span>

                <span className={`attest-item ${remainingNoteChars === 0 ? 'is-done' : 'is-pending'}`}>
                  {remainingNoteChars === 0 ? <CheckCircleIcon /> : <AlertTriangleIcon />}
                  <span>
                    Verification note:{' '}
                    {remainingNoteChars === 0
                      ? `${trimmedNote.length} chars`
                      : `${trimmedNote.length}/${MIN_VERIFICATION_NOTE_LENGTH} min chars`}
                  </span>
                </span>
              </div>

              <div className="note-field">
                <div className="note-label-row">
                  <label htmlFor="verification-note" className="note-label">
                    Verification note
                  </label>
                  <span className={`char-counter ${remainingNoteChars === 0 ? 'is-ok' : 'is-pending'}`}>
                    {remainingNoteChars === 0
                      ? `${trimmedNote.length} characters`
                      : `${trimmedNote.length} / ${MIN_VERIFICATION_NOTE_LENGTH} minimum`}
                  </span>
                </div>
                <textarea
                  id="verification-note"
                  className="note-textarea"
                  rows={3}
                  value={verificationNote}
                  onChange={(e) => {
                    setVerificationNote(e.target.value);
                    if (signOffError) setSignOffError(null);
                  }}
                  placeholder="Describe how the fix or mitigation was verified (e.g., staging test steps, regression check, monitoring confirmation)..."
                  disabled={submitting}
                  aria-describedby="verification-note-hint"
                />
                <p id="verification-note-hint" className="note-hint">
                  Only the assigned owner{report.issue.assigneeName ? ` (${report.issue.assigneeName})` : ''} can sign. Your note, account ID, and evidence snapshot are recorded in the audit receipt.
                </p>
              </div>

              {signOffError && (
                <div className="inline-notice is-error is-contained" role="alert">
                  <ErrorCircleIcon className="notice-icon" />
                  <div className="notice-body">{signOffError}</div>
                </div>
              )}

              <div className="signoff-actions">
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={!canSubmitSignOff}
                >
                  <ShieldCheckIcon />
                  <span>{submitting ? 'Recording sign-off...' : 'Sign off closure evidence'}</span>
                </button>

                {receiptState.valid && showResignForm && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setShowResignForm(false)}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                )}

                <span className="action-hint">{nextActionHint}</span>
              </div>
            </form>
          )}
        </section>
      ) : null}

      {isDefect && (
        <section className="ledger-section" aria-labelledby="heading-description">
          <div className="section-header">
            <h2 id="heading-description" className="section-title">
              Closure evidence in description
            </h2>
            <span className="section-meta">
              {report.missing.length > 0
                ? isClosed ? `${report.missing.length} missing in current description` : `${report.missing.length} missing — blocks sign-off`
                : 'All 3 closure sections detected'}
            </span>
          </div>

          <ul className="check-list">
            {descriptionChecks.map((item) => (
              <li
                key={item.label}
                className={`check-row ${item.missing ? 'is-missing' : 'is-present'}`}
              >
                <span className="check-marker" aria-hidden="true">
                  {item.missing ? <AlertTriangleIcon /> : <CheckCircleIcon />}
                </span>
                <div className="check-copy">
                  <span className="check-label">{item.label}</span>
                  <span className="check-detail">{item.detail}</span>
                </div>
                <span className={`status-cell ${item.missing ? 'is-err' : 'is-ok'}`}>
                  {item.missing ? 'Missing' : 'Detected'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section id="section-related" className="ledger-section" aria-labelledby="heading-related">
        <div className="section-header">
          <h2 id="heading-related" className="section-title">
            Related Jira issues
          </h2>
          <span className="section-meta">
            {searchSkipped
              ? report.related.length > 0
                ? `${report.related.length} duplicate-linked · title search skipped`
                : 'Title search skipped (vague summary)'
              : report.searchCoverage.jiraLimitReached
                ? `${report.related.length} shown · Jira result limit reached`
                : report.related.length === 0
                  ? 'No matches above threshold'
                  : `${report.related.length} shown${isDefect && !isClosed && requiredRelated.length > 0 ? ` · ${requiredRelated.length} require review` : ''}`}
          </span>
        </div>

        {searchSkipped && report.related.length === 0 ? (
          <div className="empty-state">
            <p className="empty-title">Title search did not run</p>
            <p className="empty-copy">
              Fewer than 2 specific symptom terms were found in the issue summary
              {report.searchCoverage.terms.length > 0 ? ` (${report.searchCoverage.terms.join(', ')})` : ''}.
              Add specific symptoms to the title and refresh to check project history.
            </p>
          </div>
        ) : report.related.length === 0 ? (
          <div className="empty-state">
            <p className="empty-title">No duplicate links or similar project issues found</p>
            <p className="empty-copy">
              No explicit Jira duplicate links or project issues above the title-overlap threshold matched this work item.
            </p>
          </div>
        ) : (
          <ol className="ledger-list">
            {report.related.map((item, index) => {
              const href = buildJiraIssuePath(item.key);
              const resolvedDate = formatDateInfo(item.resolved);
              const createdDate = formatDateInfo(item.created);
              const requiresReview = item.linkedDuplicate || item.possibleRecurrence;
              const isReviewed = Boolean(reviewedKeys[item.key]);

              return (
                <li
                  key={item.key || `related-${index}`}
                  className={`ledger-row ${
                    requiresReview
                      ? isReviewed && showReviewCheckboxes
                        ? 'is-reviewed'
                        : 'is-flagged'
                      : ''
                  }`}
                >
                  <div className="row-head">
                    <div className="row-primary">
                      {href ? (
                        <a
                          href={href}
                          className="evidence-link"
                          onClick={(e) => {
                            e.preventDefault();
                            handleOpenLink(href, item.key || 'Jira issue');
                          }}
                        >
                          <span className="record-key">{item.key}</span>
                          <span className="record-title">{item.title || 'Untitled issue'}</span>
                          <ExternalLinkIcon className="link-icon" />
                        </a>
                      ) : (
                        <span className="evidence-static">
                          <span className="record-key">{item.key}</span>
                          <span className="record-title">{item.title || 'Untitled issue'}</span>
                        </span>
                      )}
                    </div>

                    <div className="row-statuses">
                      {item.linkedDuplicate && (
                        <span className="status-cell is-duplicate" title="Explicit Jira duplicate issue link">
                          <LinkIcon className="badge-icon" />
                          <span>Duplicate link</span>
                        </span>
                      )}
                      {item.possibleRecurrence && (
                        <span className="status-cell is-warn">Possible recurrence</span>
                      )}
                      <span className="status-cell is-neutral">{item.status}</span>
                    </div>
                  </div>

                  <div className="row-meta">
                    <span className="meta-pair">
                      <span className="meta-key">Title similarity</span>
                      <ScoreMeter score={item.score} label="Title-term similarity" />
                    </span>

                    <span className="meta-sep" aria-hidden="true">·</span>

                    <span className="meta-pair">
                      <span className="meta-key">Resolved</span>
                      {resolvedDate ? (
                        <time dateTime={resolvedDate.iso} className="meta-val">
                          {resolvedDate.formatted} ({resolvedDate.relative})
                        </time>
                      ) : (
                        <span className="meta-val is-muted">Unresolved</span>
                      )}
                    </span>

                    {item.resolution && (
                      <>
                        <span className="meta-sep" aria-hidden="true">·</span>
                        <span className="meta-pair">
                          <span className="meta-key">Resolution</span>
                          <span className="meta-val">{item.resolution}</span>
                        </span>
                      </>
                    )}

                    {!resolvedDate && createdDate && (
                      <>
                        <span className="meta-sep" aria-hidden="true">·</span>
                        <span className="meta-pair">
                          <span className="meta-key">Created</span>
                          <time dateTime={createdDate.iso} className="meta-val">
                            {createdDate.formatted}
                          </time>
                        </span>
                      </>
                    )}
                  </div>

                  {requiresReview && (
                    <div className="row-review-bar">
                      <p className="row-note">
                        {item.linkedDuplicate && item.possibleRecurrence
                          ? 'Explicitly linked as a duplicate and resolved before this issue was created.'
                          : item.linkedDuplicate
                            ? 'Explicitly linked as a duplicate in Jira, listed regardless of title wording.'
                            : 'Resolved before this issue was created — verify this fix does not repeat a prior regression.'}
                      </p>

                      {showReviewCheckboxes && (
                        <label className={`review-checkbox ${isReviewed ? 'is-checked' : ''}`}>
                          <input
                            type="checkbox"
                            checked={isReviewed}
                            onChange={() => toggleReviewedKey(item.key)}
                            disabled={submitting}
                          />
                          <span>{isReviewed ? 'Reviewed' : 'Mark reviewed'}</span>
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section id="section-knowledge" className="ledger-section" aria-labelledby="heading-knowledge">
        <div className="section-header">
          <h2 id="heading-knowledge" className="section-title">
            Confluence knowledge
          </h2>
          <span className="section-meta">
            {searchSkipped
              ? 'Skipped — vague title'
              : report.confluenceWarning
                ? 'Confluence unavailable'
                : report.searchCoverage.confluenceLimitReached
                  ? `${report.knowledge.length} shown · Confluence result limit reached`
                : report.knowledge.length === 0
                  ? 'No matching pages'
                  : `${report.knowledge.length} candidates${isDefect && !isClosed ? ' · classify each' : ''}`}
          </span>
        </div>

        {searchSkipped ? (
          <div className="empty-state">
            <p className="empty-title">Confluence search skipped</p>
            <p className="empty-copy">
              Add specific symptoms to the issue summary and refresh so runbooks and knowledge pages can be verified.
            </p>
          </div>
        ) : report.confluenceWarning && report.knowledge.length === 0 ? (
          <div className="empty-state is-warn-empty">
            <p className="empty-title">Confluence evidence unavailable</p>
            <p className="empty-copy">
              {report.confluenceWarning} Documentation freshness cannot be verified until Confluence search succeeds.
            </p>
          </div>
        ) : report.knowledge.length === 0 ? (
          <div className="empty-state">
            <p className="empty-title">No matching Confluence pages found</p>
            <p className="empty-copy">
              No accessible Confluence pages met the overlap threshold for this issue summary.
            </p>
          </div>
        ) : (
          <ol className="ledger-list">
            {report.knowledge.map((page, index) => {
              const href = buildConfluencePagePath(page.webui, page.id);
              const updatedDate = formatDateInfo(page.updated);
              const isLongExcerpt = page.excerpt.length > EXCERPT_COLLAPSE_THRESHOLD;
              const isExpanded = Boolean(expandedPages[page.id]);
              const displayedExcerpt = isLongExcerpt && !isExpanded
                ? `${page.excerpt.slice(0, EXCERPT_COLLAPSE_THRESHOLD).trimEnd()}...`
                : page.excerpt;
              const isExcluded = Boolean(excludedPages[page.id]);
              const isStale = page.stale === true && !isExcluded;
              const isReviewed = reviewedPages[page.id] === getPageReviewToken(page);

              let freshnessLabel = 'Update date unknown';
              let freshnessTone = 'is-uncertain';
              if (isExcluded) {
                freshnessLabel = 'Excluded with reason';
                freshnessTone = 'is-neutral';
              } else if (isStale) {
                freshnessLabel = isClosed ? 'Outdated now' : 'Revision needed · Blocks sign-off';
                freshnessTone = 'is-err';
              } else if (page.stale === false) {
                freshnessLabel = 'Updated within 180d';
                freshnessTone = 'is-ok';
              }

              return (
                <li
                  key={page.id || `page-${index}`}
                  className={`ledger-row ${
                    isStale
                      ? 'is-blocked-row'
                      : showReviewCheckboxes && isReviewed
                        ? 'is-reviewed'
                        : ''
                  }`}
                >
                  <div className="row-head">
                    <div className="row-primary">
                      {href ? (
                        <a
                          href={href}
                          className="evidence-link"
                          onClick={(e) => {
                            e.preventDefault();
                            handleOpenLink(href, page.title || `Page ${page.id}`);
                          }}
                        >
                          <span className="record-title">{page.title}</span>
                          <ExternalLinkIcon className="link-icon" />
                        </a>
                      ) : (
                        <span className="evidence-static">
                          <span className="record-title">{page.title}</span>
                        </span>
                      )}
                    </div>

                    <div className="row-statuses">
                      <span className={`status-cell ${freshnessTone}`}>{freshnessLabel}</span>
                    </div>
                  </div>

                  <div className="row-meta">
                    <span className="meta-pair">
                      <span className="meta-key">Content overlap</span>
                      <ScoreMeter score={page.score} label="Title and body overlap" />
                    </span>

                    <span className="meta-sep" aria-hidden="true">·</span>

                    <span className="meta-pair">
                      <span className="meta-key">Last updated</span>
                      {updatedDate ? (
                        <time dateTime={updatedDate.iso} className="meta-val">
                          {updatedDate.formatted} ({updatedDate.relative})
                        </time>
                      ) : (
                        <span className="meta-val is-muted">Unavailable</span>
                      )}
                    </span>

                    {page.id && (
                      <>
                        <span className="meta-sep" aria-hidden="true">·</span>
                        <span className="meta-pair">
                          <span className="meta-key">Page ID</span>
                          <span className="meta-val">#{page.id}</span>
                        </span>
                      </>
                    )}
                  </div>

                  {page.excerpt && (
                    <div className="excerpt-block">
                      <p className="excerpt-text">{displayedExcerpt}</p>
                      {isLongExcerpt && (
                        <button
                          type="button"
                          className="text-toggle"
                          onClick={() => toggleExcerpt(page.id)}
                        >
                          {isExpanded ? 'Show less' : 'Show full excerpt'}
                        </button>
                      )}
                    </div>
                  )}

                  {(isStale || showReviewCheckboxes) && (
                    <div className="row-review-bar">
                      <p className={`row-note ${isStale ? 'is-err-note' : 'is-muted-note'}`}>
                        {isExcluded
                          ? 'This search candidate is marked unrelated to the current incident. Its reason and page revision will be saved in the receipt.'
                          : isStale
                          ? isClosed ? `${page.staleReason || 'Guidance needs revision'}. Review the current page in Confluence.` : `${page.staleReason || 'Guidance needs revision'}. Update this page in Confluence and refresh ResolveProof before signing off.`
                          : 'Confirm this page applies to the issue, or explain why it is unrelated.'}
                      </p>

                      {showReviewCheckboxes && (
                        <label
                          className={`review-checkbox ${isReviewed ? 'is-checked' : ''} ${isStale ? 'is-disabled' : ''}`}
                          title={isStale ? 'Revise applicable stale guidance before confirming review' : undefined}
                        >
                          <input
                            type="checkbox"
                            checked={isReviewed}
                            onChange={() => toggleReviewedPage(page)}
                            disabled={submitting || isStale || isExcluded}
                          />
                          <span>{isStale ? 'Update required' : isReviewed ? 'Applicable · reviewed' : 'Applicable · mark reviewed'}</span>
                        </label>
                      )}
                      {showReviewCheckboxes && (
                        <label className={`review-checkbox ${isExcluded ? 'is-checked' : ''}`}>
                          <input type="checkbox" checked={isExcluded} onChange={() => toggleExcludedPage(page)} disabled={submitting} />
                          <span>Not relevant to this issue</span>
                        </label>
                      )}
                      {showReviewCheckboxes && isExcluded && (
                        <div className="note-field">
                          <label className="note-label" htmlFor={`exclude-${page.id}`}>Reason for excluding this page</label>
                          <textarea id={`exclude-${page.id}`} className="note-textarea" rows={2}
                            value={excludedPages[page.id].reason}
                            onChange={event => setExcludedPages(prev => ({ ...prev, [page.id]: { ...prev[page.id], reason: event.target.value } }))}
                            placeholder="Explain why this page does not apply to this incident (at least 20 characters)."
                            disabled={submitting} />
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <details className="methodology-disclosure">
        <summary className="methodology-summary">
          <InfoIcon className="methodology-icon" />
          <span>Methodology and scope</span>
        </summary>
        <div className="methodology-body">
          <p className="methodology-text">
            {report.methodology || 'Explicit duplicate links are listed first; other records are ranked by term overlap and require human verification.'}
          </p>
          {report.searchCoverage.terms.length > 0 && (
            <p className="methodology-terms">
              Search terms used: {report.searchCoverage.terms.join(', ')}
            </p>
          )}
          <p className="methodology-limits">
            Results cover the query shown above, not every page in the tenant. Workflow validation checks that a receipt matches the current issue revision and is less than 24 hours old, and blocks transitions that edit summary, description, issue links, or assignee without re-signing.
          </p>
        </div>
      </details>
    </main>
  );
}
