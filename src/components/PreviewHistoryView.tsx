import { useCallback, useEffect, useState } from 'react';
import {
  Monitor,
  Smartphone,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useToast } from './Toast';
import type { CommitEntry, DeploymentStatus, StudioConfig } from '../types/studio';

interface PreviewHistoryViewProps {
  config: StudioConfig;
  refreshSignal: number;
  onReverted: (commitSha: string) => void;
}

function formatRelativeDate(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function PreviewHistoryView({
  config,
  refreshSignal,
  onReverted,
}: PreviewHistoryViewProps) {
  const { notify } = useToast();
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [iframeKey, setIframeKey] = useState(0);
  const [commits, setCommits] = useState<CommitEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [deployment, setDeployment] = useState<DeploymentStatus | null>(null);
  const [confirmCommit, setConfirmCommit] = useState<CommitEntry | null>(null);
  const [reverting, setReverting] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!config.githubConfigured) return;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const res = await apiRequest<{ configured: boolean; commits: CommitEntry[] }>(
        '/api/history?limit=25'
      );
      setCommits(res.commits ?? []);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load commit history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [config.githubConfigured]);

  const loadDeployment = useCallback(async () => {
    if (!config.vercelConfigured) {
      setDeployment({ configured: false });
      return;
    }
    try {
      const status = await apiRequest<DeploymentStatus>('/api/deployment');
      setDeployment(status);
    } catch {
      // Keep previous status silently during background polling
    }
  }, [config.vercelConfigured]);

  useEffect(() => {
    void loadHistory();
    void loadDeployment();
  }, [loadHistory, loadDeployment, refreshSignal]);

  // Auto-poll Vercel deployment status while building/queued
  useEffect(() => {
    if (!config.vercelConfigured) return;
    if (deployment?.state !== 'BUILDING' && deployment?.state !== 'QUEUED') return;

    const timer = window.setInterval(() => {
      void loadDeployment();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [config.vercelConfigured, deployment?.state, loadDeployment]);

  const handleConfirmRevert = async () => {
    if (!confirmCommit) return;
    setReverting(true);
    try {
      const res = await apiRequest<{ shortSha: string; branch: string }>('/api/revert', {
        method: 'POST',
        body: JSON.stringify({ sha: confirmCommit.sha }),
      });
      notify(
        'success',
        'Reverted live site safely',
        `Created commit ${res.shortSha} on ${res.branch} matching ${confirmCommit.shortSha}.`
      );
      setConfirmCommit(null);
      setIframeKey((k) => k + 1);
      onReverted(res.shortSha);
      await Promise.all([loadHistory(), loadDeployment()]);
    } catch (err) {
      notify(
        'error',
        'Revert failed',
        err instanceof Error ? err.message : 'Unable to revert to this commit.'
      );
    } finally {
      setReverting(false);
    }
  };

  const renderDeploymentStatus = () => {
    if (!config.vercelConfigured || !deployment?.configured) return null;
    const state = deployment.state ?? 'UNKNOWN';
    const meta =
      state === 'READY'
        ? { label: 'Ready', color: 'text-[#15803D]', Icon: CheckCircle2 }
        : state === 'BUILDING' || state === 'QUEUED'
        ? { label: state === 'BUILDING' ? 'Building' : 'Queued', color: 'text-[#B45309]', Icon: Loader2 }
        : state === 'ERROR'
        ? { label: 'Error', color: 'text-[#B91C1C]', Icon: AlertCircle }
        : { label: 'Unknown', color: 'text-[#526071]', Icon: Clock };

    const StatusIcon = meta.Icon;

    return (
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 bg-white border border-[#E3E6EC] rounded-xl text-sm">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <StatusIcon
            className={`w-4 h-4 shrink-0 ${meta.color} ${
              state === 'BUILDING' || state === 'QUEUED' ? 'animate-spin' : ''
            }`}
            aria-hidden="true"
          />
          <span className={`font-medium ${meta.color}`}>Vercel · {meta.label}</span>
          {deployment.commitSha && (
            <>
              <span aria-hidden="true" className="text-[#CBD2DC]">·</span>
              <span className="font-mono text-xs text-[#334155] tabular-nums">
                {deployment.commitSha}
              </span>
            </>
          )}
          {deployment.commitMessage && (
            <>
              <span aria-hidden="true" className="text-[#CBD2DC] hidden sm:inline">·</span>
              <span className="text-xs text-[#526071] truncate max-w-md hidden sm:inline">
                {deployment.commitMessage}
              </span>
            </>
          )}
          {deployment.error && (
            <span className="text-xs text-[#B91C1C]">{deployment.error}</span>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {deployment.createdAt && (
            <span className="text-xs text-[#667589] tabular-nums hidden md:inline">
              {formatRelativeDate(deployment.createdAt)}
            </span>
          )}
          {deployment.inspectorUrl && (
            <a
              href={deployment.inspectorUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4D47] hover:underline whitespace-nowrap"
            >
              Deployment log <ExternalLink className="w-3 h-3" />
            </a>
          )}
          <button
            type="button"
            onClick={() => void loadDeployment()}
            aria-label="Refresh deployment status"
            className="p-1.5 rounded-md border border-[#E3E6EC] text-[#526071] hover:text-[#111827] hover:bg-[#F7F8FA] transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E3E6EC]">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#111827]">
            Live Preview &amp; History
          </h1>
          <p className="text-sm text-[#526071] mt-1">
            Inspect the published site on desktop or phone, track deployments, and restore any earlier version safely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#EAECEF] rounded-lg">
            <button
              type="button"
              onClick={() => setViewport('desktop')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                viewport === 'desktop'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#526071] hover:text-[#111827]'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              Desktop
            </button>
            <button
              type="button"
              onClick={() => setViewport('mobile')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                viewport === 'mobile'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#526071] hover:text-[#111827]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Mobile
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIframeKey((k) => k + 1)}
            disabled={!config.liveSiteUrl}
            aria-label="Reload live preview"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[#D4DAE3] bg-white hover:bg-[#F7F8FA] disabled:opacity-50 text-[#526071] hover:text-[#111827] transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {config.liveSiteUrl && (
            <a
              href={config.liveSiteUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#1B4D47] hover:bg-[#143A35] text-white text-xs font-medium whitespace-nowrap transition-colors"
            >
              Open Live Site <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Optional Vercel status bar */}
      {renderDeploymentStatus()}

      {/* Embedded Live Preview */}
      <section className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E3E6EC] bg-[#F7F8FA] flex items-center justify-between gap-4 text-xs text-[#667589]">
          <span className="font-mono truncate">
            {config.liveSiteUrl || 'LIVE_SITE_URL not configured'}
          </span>
          <span className="shrink-0 tabular-nums">
            {viewport === 'desktop' ? '100% width' : '390px viewport'}
          </span>
        </div>

        <div className="p-4 sm:p-6 bg-[#ECEFF3] flex justify-center">
          {config.liveSiteUrl ? (
            <div
              className={`bg-white border border-[#D4DAE3] rounded-lg overflow-hidden shadow-xs transition-all duration-200 ${
                viewport === 'mobile' ? 'w-[390px] max-w-full h-[680px]' : 'w-full h-[620px]'
              }`}
            >
              <iframe
                key={iframeKey}
                title="Live deployed website"
                src={config.liveSiteUrl}
                sandbox="allow-scripts allow-same-origin allow-forms"
                className="w-full h-full border-0"
              />
            </div>
          ) : (
            <div className="w-full py-20 text-center space-y-2 bg-white rounded-lg border border-dashed border-[#CFD6E0]">
              <p className="font-display text-base font-semibold text-[#111827]">
                No live site URL configured
              </p>
              <p className="text-sm text-[#526071] max-w-md mx-auto">
                Set <code className="font-mono text-xs">LIVE_SITE_URL</code> in your server environment variables to embed your deployed site here.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Commit History */}
      <section className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E6EC] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827]">
              Version History
            </h2>
            <p className="text-xs text-[#667589] mt-0.5">
              {config.githubConfigured
                ? `${config.owner}/${config.repo} · ${config.branch}`
                : 'Connect GitHub environment variables to view commits'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={historyLoading || !config.githubConfigured}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E3E6EC] hover:bg-[#F7F8FA] disabled:opacity-50 text-xs font-medium text-[#334155] transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* Inline safe revert confirmation banner */}
        {confirmCommit && (
          <div className="px-5 py-4 bg-[#FFFBEB] border-b border-[#B45309]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5 text-sm">
              <p className="font-medium text-[#92400E]">
                Restore site to version <code className="font-mono">{confirmCommit.shortSha}</code>?
              </p>
              <p className="text-xs text-[#92400E]/85">
                This creates a new commit matching “{confirmCommit.message}” so history stays intact and Vercel redeploys automatically.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmCommit(null)}
                disabled={reverting}
                className="h-9 px-3.5 rounded-lg border border-[#D4DAE3] bg-white text-xs font-medium text-[#334155] hover:bg-[#F7F8FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRevert()}
                disabled={reverting}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#B45309] hover:bg-[#92400E] disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap"
              >
                {reverting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                Confirm Revert
              </button>
            </div>
          </div>
        )}

        {historyError && (
          <div className="px-5 py-4 text-sm text-[#991B1B] bg-[#FEF2F2] border-b border-[#B91C1C]/20">
            {historyError}
          </div>
        )}

        {!config.githubConfigured ? (
          <div className="px-5 py-12 text-center text-sm text-[#526071]">
            Add <code className="font-mono text-xs">GITHUB_TOKEN</code>,{' '}
            <code className="font-mono text-xs">GITHUB_OWNER</code>, and{' '}
            <code className="font-mono text-xs">GITHUB_REPO</code> to load recent commits.
          </div>
        ) : historyLoading && commits.length === 0 ? (
          <div className="divide-y divide-[#F1F3F6]">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
                <div className="space-y-1.5 flex-1">
                  <div className="h-3.5 w-2/3 bg-[#EAECEF] rounded animate-pulse" />
                  <div className="h-2.5 w-1/3 bg-[#F1F3F6] rounded animate-pulse" />
                </div>
                <div className="h-8 w-28 bg-[#F1F3F6] rounded-md animate-pulse" />
              </div>
            ))}
          </div>
        ) : commits.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-[#526071]">
            No commits found on branch <code className="font-mono text-xs">{config.branch}</code>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E3E6EC] text-[12px] font-medium text-[#667589] bg-[#FCFDFE]">
                  <th className="py-2.5 px-5">Commit message</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">SHA</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                  <th className="py-2.5 px-5 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F6] text-sm">
                {commits.map((commit, idx) => (
                  <tr key={commit.sha} className="hover:bg-[#F7F8FA]/80 transition-colors">
                    <td className="py-3.5 px-5 min-w-[240px]">
                      <p className="font-medium text-[#111827] leading-snug">{commit.message}</p>
                      <p className="text-xs text-[#667589] mt-0.5">
                        {commit.authorName}
                        {idx === 0 ? ' · Current live version' : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <a
                        href={commit.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs text-[#1B4D47] hover:underline tabular-nums"
                      >
                        {commit.shortSha}
                      </a>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-xs text-[#526071] tabular-nums">
                      {formatRelativeDate(commit.date)}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      {idx === 0 ? (
                        <span className="text-xs text-[#667589]">Active</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCommit(commit)}
                          disabled={reverting}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#D4DAE3] bg-white hover:bg-[#F7F8FA] text-xs font-medium text-[#111827] transition-colors whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Revert to this version
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
