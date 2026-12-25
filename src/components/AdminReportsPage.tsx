import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Flag,
  RefreshCw,
  Shield,
  Store,
  X,
} from 'lucide-react';
import {
  applyAdminListingActionApi,
  applyAdminReportActionApi,
  fetchAdminMeApi,
  fetchAdminQueueApi,
} from '../lib/apiClient';
import type {
  AdminReportAction,
  AdminReportItem,
  MarketplaceListingItem,
} from '../types';

function formatShortDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const AdminReportsPage: React.FC<{
  isSignedIn: boolean;
  onSignInGoogle: () => void;
  onExitAdmin: () => void;
}> = ({ isSignedIn, onSignInGoogle, onExitAdmin }) => {
  const [checking, setChecking] = useState(true);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [reports, setReports] = useState<AdminReportItem[]>([]);
  const [pendingListings, setPendingListings] = useState<MarketplaceListingItem[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    setError(null);
    try {
      const res = await fetchAdminQueueApi();
      if (res.ok) {
        setReports(res.data.reports);
        setPendingListings(res.data.pendingListings);
      } else {
        setError(res.message || 'Could not load moderation queue.');
      }
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!isSignedIn) {
      setChecking(false);
      setIsAdminUser(false);
      return;
    }

    setChecking(true);
    void fetchAdminMeApi().then((res) => {
      if (cancelled) return;
      const allowed = Boolean(res.ok && res.data.isAdmin);
      setIsAdminUser(allowed);
      setChecking(false);
      if (allowed) {
        void loadQueue();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, loadQueue]);

  const handleReportAction = async (reportId: string, action: AdminReportAction) => {
    setBusyKey(`${reportId}:${action}`);
    setError(null);
    setStatusNote(null);
    try {
      const res = await applyAdminReportActionApi(reportId, { action });
      if (res.ok) {
        setStatusNote(`Applied "${action}" to ${res.data.target}.`);
        await loadQueue();
      } else {
        setError(res.message || 'Could not apply moderation action.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleListingAction = async (
    listingId: string,
    action: 'approve_listing' | 'remove_listing'
  ) => {
    setBusyKey(`${listingId}:${action}`);
    setError(null);
    setStatusNote(null);
    try {
      const res = await applyAdminListingActionApi(listingId, action);
      if (res.ok) {
        setStatusNote(
          action === 'approve_listing'
            ? 'Marketplace listing approved and is now live.'
            : 'Marketplace listing removed.'
        );
        await loadQueue();
      } else {
        setError(res.message || 'Could not update listing.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-[var(--surface)] text-[var(--fg)] flex items-center justify-center p-6">
        <p className="text-[14px] text-[var(--fg2)]">Checking access…</p>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="min-h-screen bg-[var(--surface)] text-[var(--fg)] flex items-center justify-center p-6">
        <div className="max-w-[380px] w-full rounded-[16px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center space-y-4">
          <Shield className="w-7 h-7 mx-auto text-[var(--fg2)]" />
          <div className="space-y-1">
            <h1 className="text-[18px] font-semibold">Reports</h1>
            <p className="text-[13px] text-[var(--fg2)]">
              Sign in with an administrator account to view moderation reports.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={onExitAdmin}
              className="px-3.5 h-9 rounded-[9px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg)] cursor-pointer"
            >
              Back to HAI
            </button>
            <button
              type="button"
              onClick={onSignInGoogle}
              className="px-4 h-9 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold cursor-pointer"
            >
              Sign in with Google
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAdminUser) {
    return (
      <div className="min-h-screen bg-[var(--surface)] text-[var(--fg)] flex items-center justify-center p-6">
        <div className="max-w-[380px] w-full rounded-[16px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center space-y-3">
          <h1 className="text-[18px] font-semibold">Page not found</h1>
          <p className="text-[13px] text-[var(--fg2)]">
            This page is unavailable for your account.
          </p>
          <button
            type="button"
            onClick={onExitAdmin}
            className="px-4 h-9 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold cursor-pointer"
          >
            Return to HAI
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--surface)] text-[var(--fg)]">
      <div className="max-w-[920px] mx-auto px-4 sm:px-6 py-6 space-y-6">
        <header className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onExitAdmin}
              aria-label="Back to HAI"
              className="w-9 h-9 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] flex items-center justify-center hover:bg-[var(--fill)] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-[21px] font-bold tracking-tight">Reports</h1>
              <p className="text-[13px] text-[var(--fg2)]">
                Moderation queue and pending Marketplace listings. Every action is written to the
                audit log.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingQueue}
            onClick={() => void loadQueue()}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] text-[13px] font-medium hover:bg-[var(--fill)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingQueue ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </header>

        {error && (
          <div
            role="alert"
            className="rounded-[12px] bg-[var(--danger-soft)] px-4 py-3 text-[13px] text-[var(--danger)] flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {statusNote && (
          <div
            role="status"
            className="rounded-[12px] bg-[var(--accent-soft)] px-4 py-3 text-[13px] text-[var(--accent)] flex items-center gap-2"
          >
            <Check className="w-4 h-4 shrink-0" />
            <span>{statusNote}</span>
          </div>
        )}

        {/* Pending Marketplace Listings */}
        <section className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-[var(--fg2)]" />
              <h2 className="text-[14.5px] font-semibold">
                Pending Marketplace listings ({pendingListings.length})
              </h2>
            </div>
          </div>
          {pendingListings.length === 0 ? (
            <p className="px-4 py-5 text-[13px] text-[var(--fg2)]">
              No pending listings awaiting review.
            </p>
          ) : (
            <div className="divide-y divide-[var(--line)]/70">
              {pendingListings.map((listing) => (
                <div
                  key={listing.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[14.5px] font-semibold text-[var(--fg)]">
                        {listing.aiName}
                      </span>
                      <span className="text-[12px] text-[var(--fg2)]">
                        by {listing.creatorName} · {listing.tag} · v{listing.version}
                      </span>
                    </div>
                    <p className="text-[13px] text-[var(--fg2)]">{listing.about}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleListingAction(listing.id, 'approve_listing')}
                      className="inline-flex items-center gap-1 px-3 h-8 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleListingAction(listing.id, 'remove_listing')}
                      className="inline-flex items-center gap-1 px-3 h-8 rounded-[8px] border border-[var(--line)] text-[var(--danger)] text-[12.5px] font-semibold hover:bg-[var(--danger-soft)] disabled:opacity-50 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Reports Queue */}
        <section className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Flag className="w-4 h-4 text-[var(--fg2)]" />
              <h2 className="text-[14.5px] font-semibold">
                Reports ({reports.filter((r) => r.status === 'open').length} open · {reports.length}{' '}
                total)
              </h2>
            </div>
          </div>

          {reports.length === 0 ? (
            <p className="px-4 py-6 text-[13px] text-[var(--fg2)]">No reports in the queue.</p>
          ) : (
            <div className="divide-y divide-[var(--line)]/70">
              {reports.map((report) => {
                const isOpen = report.status === 'open';
                return (
                  <article key={report.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[14.5px] font-semibold text-[var(--fg)]">
                            {report.targetLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded-[6px] bg-[var(--fill)] text-[11.5px] font-medium text-[var(--fg2)]">
                            {report.targetType}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-[6px] text-[11.5px] font-semibold ${
                              isOpen
                                ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                                : 'bg-[var(--fill)] text-[var(--fg3)]'
                            }`}
                          >
                            {isOpen
                              ? 'Open'
                              : `${report.status}${
                                  report.resolutionAction ? ` · ${report.resolutionAction}` : ''
                                }`}
                          </span>
                        </div>
                        <p className="text-[13px] text-[var(--fg)]">
                          Reason: <strong>{report.reason}</strong> ·{' '}
                          <span className="text-[var(--fg2)]">
                            {formatShortDate(report.createdAtMs)}
                          </span>
                        </p>
                      </div>
                    </div>

                    {report.evidence.length > 0 && (
                      <div className="rounded-[10px] bg-[var(--fill)]/70 p-3 space-y-2">
                        <p className="text-[11.5px] font-semibold text-[var(--fg2)]">
                          Sanitized evidence ({report.evidence.length} messages)
                        </p>
                        <div className="space-y-1.5">
                          {report.evidence.map((ev) => (
                            <div
                              key={ev.messageId}
                              className="text-[12.5px] text-[var(--fg)] leading-snug"
                            >
                              <span className="font-semibold">{ev.senderLabel}: </span>
                              {ev.blocks.map((blk, i) => (
                                <span key={i}>
                                  {blk.type === 'text'
                                    ? blk.text
                                    : blk.type === 'tasks'
                                      ? `[Tasks: ${blk.title}]`
                                      : `[Table: ${blk.headers.join(', ')}]`}
                                  {i < ev.blocks.length - 1 ? ' · ' : ''}
                                </span>
                              ))}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {isOpen && (
                      <div className="flex items-center gap-2 flex-wrap pt-1">
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleReportAction(report.id, 'dismiss')}
                          className="px-3 h-8 rounded-[8px] bg-[var(--fill)] text-[12.5px] font-medium text-[var(--fg)] hover:opacity-85 disabled:opacity-50 cursor-pointer"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleReportAction(report.id, 'warn')}
                          className="px-3 h-8 rounded-[8px] border border-[var(--line)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-50 cursor-pointer"
                        >
                          Warn
                        </button>
                        {report.targetType === 'ai' && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleReportAction(report.id, 'suspend_ai')}
                            className="px-3 h-8 rounded-[8px] bg-[var(--danger-soft)] text-[var(--danger)] text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                          >
                            Suspend AI
                          </button>
                        )}
                        {(report.targetType === 'user' ||
                          report.targetType === 'ai' ||
                          report.targetType === 'listing') && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleReportAction(report.id, 'ban_user')}
                            className="px-3 h-8 rounded-[8px] bg-[var(--danger)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                          >
                            Ban user
                          </button>
                        )}
                        {report.targetType === 'listing' && (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleReportAction(report.id, 'remove_listing')}
                              className="px-3 h-8 rounded-[8px] bg-[var(--danger-soft)] text-[var(--danger)] text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                            >
                              Remove listing
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleReportAction(report.id, 'approve_listing')}
                              className="px-3 h-8 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                            >
                              Approve listing
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
