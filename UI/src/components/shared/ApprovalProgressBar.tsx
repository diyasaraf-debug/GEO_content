import { useCallback, useEffect, useState } from 'react';
import { fetchApprovalStatus } from '../../lib/api';
import type { ApprovalBucket, ApprovalStatus } from '../../types';

type Kind = 'blog' | 'answer' | 'query';

const LABELS: Record<Kind, string> = {
  blog: 'Blogs',
  answer: 'FAQ answers',
  query: 'Queries',
};

/**
 * Compact daily-quota progress meter. Polls /api/approval-status every 30s.
 * Renders both the manual/auto split AND the remaining headroom so the
 * operator can see "if I don't approve N more by cutoff, the cron will".
 */
export default function ApprovalProgressBar({ kind }: { kind: Kind }) {
  const [status, setStatus] = useState<ApprovalStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await fetchApprovalStatus();
      setStatus(s);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Failed to load approval status');
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  if (error) {
    return (
      <div className="text-2xs text-red-600 border border-red-200 bg-red-50 rounded px-3 py-1.5 mb-3">
        approval-status: {error}
      </div>
    );
  }
  if (!status) return null;

  const bucket: ApprovalBucket = status[kind];
  const label = LABELS[kind];
  const manualPct = bucket.cap > 0 ? Math.min(100, (bucket.manual / bucket.cap) * 100) : 0;
  const autoPct = bucket.cap > 0 ? Math.min(100 - manualPct, (bucket.auto / bucket.cap) * 100) : 0;

  return (
    <div className="flex items-center gap-4 border border-cream-border rounded bg-cream-dark/30 px-3 py-2 mb-4">
      <div className="flex items-center gap-2 text-xs text-navy whitespace-nowrap">
        <span className="font-semibold">{label}</span>
        <span className="text-editorial-muted">·</span>
        <span>
          {bucket.total}/{bucket.cap} approved today
        </span>
      </div>

      <div className="relative flex-1 h-2 bg-cream-border/40 rounded overflow-hidden" title={`${bucket.manual} manual · ${bucket.auto} auto`}>
        <div
          className="absolute left-0 top-0 h-full bg-emerald-500/70"
          style={{ width: `${manualPct}%` }}
        />
        <div
          className="absolute top-0 h-full bg-blue-400/70"
          style={{ left: `${manualPct}%`, width: `${autoPct}%` }}
        />
      </div>

      <div className="flex items-center gap-3 text-2xs text-editorial-muted whitespace-nowrap">
        <span className="flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-sm bg-emerald-500/70" />
          {bucket.manual} manual
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-sm bg-blue-400/70" />
          {bucket.auto} auto
        </span>
        <span>· {bucket.remaining} remaining</span>
        <span>· top-up {status.cutoff_hhmm} IST</span>
      </div>
    </div>
  );
}
