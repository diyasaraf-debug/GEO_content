import { useEffect, useState } from 'react';
import {
  RefreshCw, Clock, CheckCircle2, XCircle, Loader2,
  CalendarClock, AlarmClock, ChevronDown, ChevronUp, Rss, ExternalLink,
} from 'lucide-react';
import { WEBOPS_BASE } from '../webops/webops-api';

// ---------------------------------------------------------------------------
// Types (mirrors shopify-webops backend)
// ---------------------------------------------------------------------------

interface BlogArticle {
  id: string;
  gid: string;
  title: string;
  handle: string;
  blogTitle: string;
  blogHandle: string;
  blogGid: string;
  brand: string;
  domain: string;
  articleUrl: string;
  originalPublishedAt: string;
  publishedAt: string;
  newPublishedAt?: string;
  updated?: boolean;
  error?: string;
}

interface BlogRefreshRun {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: 'running' | 'completed' | 'failed';
  articlesFound: number;
  articlesUpdated: number;
  error?: string;
  articles: BlogArticle[];
}

interface BlogRefreshConfig {
  enabled: boolean;
  cronHourIst: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  runs: BlogRefreshRun[];
}

// ---------------------------------------------------------------------------
// API — calls the WebOps backend. Uses the shared WEBOPS_BASE constant so the
// URL cannot drift from the rest of the webops UI (single source of truth).
// ---------------------------------------------------------------------------

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${WEBOPS_BASE}${path}`, {
    headers: { 'content-type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error((err as { error?: string }).error ?? `${res.status}`);
  }
  return res.json() as Promise<T>;
}

const getBlogStatus    = ()               => apiFetch<BlogRefreshConfig>('/api/blogs/status');
const triggerRefresh   = ()               => apiFetch<BlogRefreshRun>('/api/blogs/refresh', { method: 'POST' });
const setSchedule      = (enabled: boolean) =>
  apiFetch<BlogRefreshConfig>('/api/blogs/schedule', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
  });
}
function fmtShort(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  });
}

function StatusPill({ status }: { status: BlogRefreshRun['status'] }) {
  if (status === 'completed')
    return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-emerald-50 text-emerald-700"><CheckCircle2 size={11} />Completed</span>;
  if (status === 'failed')
    return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-red-50 text-red-700"><XCircle size={11} />Failed</span>;
  return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-amber-50 text-amber-700"><Loader2 size={11} className="animate-spin" />Running</span>;
}

function RunRow({ run }: { run: BlogRefreshRun }) {
  const [open, setOpen] = useState(false);
  const dur = run.completedAt
    ? `${Math.round((new Date(run.completedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)}s`
    : '—';

  return (
    <>
      <tr className="border-b border-cream-border hover:bg-cream-dark/30 text-sm cursor-pointer" onClick={() => setOpen(v => !v)}>
        <td className="px-4 py-2.5 text-editorial-muted">{fmt(run.startedAt)}</td>
        <td className="px-4 py-2.5"><StatusPill status={run.status} /></td>
        <td className="px-4 py-2.5 text-editorial-text">{run.articlesUpdated}/{run.articlesFound}</td>
        <td className="px-4 py-2.5 text-editorial-muted text-xs">{dur}</td>
        <td className="px-4 py-2.5 text-editorial-muted">{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</td>
      </tr>
      {open && run.articles.length > 0 && (
        <tr>
          <td colSpan={5} className="px-4 pb-3 bg-cream-dark/20">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-xs mt-1">
              <thead>
                <tr className="text-editorial-muted/60 border-b border-cream-border">
                  <th className="text-left py-1 pr-4 font-medium">Article</th>
                  <th className="text-left py-1 pr-4 font-medium">Brand</th>
                  <th className="text-left py-1 pr-4 font-medium">Blog</th>
                  <th className="text-left py-1 pr-4 font-medium">Published at</th>
                  <th className="text-left py-1 pr-4 font-medium">Refreshed to</th>
                  <th className="text-left py-1 pr-4 font-medium">URL</th>
                  <th className="text-left py-1 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {run.articles.map(a => (
                  <tr key={a.gid} className="border-b border-cream-border/50">
                    <td className="py-1.5 pr-4 text-editorial-text max-w-xs truncate">{a.title}</td>
                    <td className="py-1.5 pr-4 text-editorial-muted font-medium">{a.brand ?? '—'}</td>
                    <td className="py-1.5 pr-4 text-editorial-muted">{a.blogTitle}</td>
                    <td className="py-1.5 pr-4 text-editorial-muted">{fmt(a.originalPublishedAt ?? a.publishedAt)}</td>
                    <td className="py-1.5 pr-4 text-editorial-text">{fmtShort(a.newPublishedAt)}</td>
                    <td className="py-1.5 pr-4">
                      {a.articleUrl ? <a href={a.articleUrl} target="_blank" rel="noopener noreferrer" className="text-rust hover:underline flex items-center gap-0.5"><ExternalLink size={10} />View</a> : '—'}
                    </td>
                    <td className="py-1.5">{a.updated ? <span className="text-emerald-600">✓</span> : <span className="text-red-500">✗ {a.error}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function BlogRefreshTab() {
  const [config, setConfig]   = useState<BlogRefreshConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [error, setError]     = useState<string | null>(null);

  async function load() {
    try {
      setConfig(await getBlogStatus());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach WebOps backend (port 3001)');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function handleRunNow() {
    setRunning(true); setError(null);
    try { await triggerRefresh(); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Refresh failed'); }
    finally { setRunning(false); }
  }

  async function handleToggle() {
    if (!config) return;
    setToggling(true); setError(null);
    try { setConfig(await setSchedule(!config.enabled)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
    finally { setToggling(false); }
  }

  if (loading) return (
    <div className="flex items-center justify-center h-64 text-editorial-muted gap-2">
      <Loader2 size={16} className="animate-spin" /><span className="text-sm">Loading…</span>
    </div>
  );

  const lastRun = config?.runs[0] ?? null;

  return (
    <div className="px-8 py-8 max-w-full space-y-6">

      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Rss size={16} className="text-rust" />
            <h2 className="text-base font-semibold text-navy">Blog Date Refresh</h2>
          </div>
          <p className="text-sm text-editorial-muted">
            Updates <code className="text-xs bg-cream-dark px-1 rounded">publishedAt</code> for
            articles from the last 7 days, keeping them fresh in Shopify feeds and sitemaps.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleRunNow}
            disabled={running}
            className="flex items-center gap-2 px-4 py-2 bg-rust text-white text-sm font-medium rounded hover:bg-rust/90 disabled:opacity-50 transition-colors"
          >
            {running ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {running ? 'Running…' : 'Run Now'}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded px-4 py-3">
          <XCircle size={14} />{error}
        </div>
      )}

      {/* Schedule card */}
      <div className="bg-white border border-cream-border rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlarmClock size={14} className="text-editorial-muted" />
            <span className="text-sm font-semibold text-navy">Daily Schedule</span>
          </div>
          <button
            onClick={handleToggle}
            disabled={toggling}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${config?.enabled ? 'bg-rust' : 'bg-gray-200'} ${toggling ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${config?.enabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Trigger time</div>
            <div className="text-navy font-medium">{config?.cronHourIst ?? 7}:00 AM IST</div>
          </div>
          <div>
            <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Status</div>
            <div className="flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full ${config?.enabled ? 'bg-emerald-500' : 'bg-gray-300'}`} />
              <span className="text-editorial-text font-medium">{config?.enabled ? 'Active' : 'Paused'}</span>
            </div>
          </div>
          <div>
            <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Next run</div>
            <div className="flex items-center gap-1.5 text-editorial-text">
              <CalendarClock size={12} className="text-editorial-muted" />
              {config?.enabled && config.nextRunAt ? fmt(config.nextRunAt) : '—'}
            </div>
          </div>
          <div>
            <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Last run</div>
            <div className="flex items-center gap-1.5 text-editorial-muted">
              <Clock size={12} className="text-editorial-muted" />
              {fmt(config?.lastRunAt)}
            </div>
          </div>
        </div>
      </div>

      {/* Last run detail */}
      {lastRun && (
        <div className="bg-white border border-cream-border rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <span className="text-sm font-semibold text-navy">Last Run</span>
            <StatusPill status={lastRun.status} />
          </div>
          <div className="grid grid-cols-3 gap-4 text-sm mb-5">
            <div>
              <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Started</div>
              <div className="text-editorial-text font-medium">{fmt(lastRun.startedAt)}</div>
            </div>
            <div>
              <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Found</div>
              <div className="text-navy font-semibold text-lg">{lastRun.articlesFound}</div>
            </div>
            <div>
              <div className="text-2xs text-editorial-muted/60 uppercase tracking-wider mb-0.5">Updated</div>
              <div className={`font-semibold text-lg ${lastRun.articlesUpdated === lastRun.articlesFound && lastRun.articlesFound > 0 ? 'text-emerald-600' : 'text-editorial-text'}`}>
                {lastRun.articlesUpdated}
              </div>
            </div>
          </div>

          {lastRun.error && (
            <div className="text-xs text-red-600 bg-red-50 rounded px-3 py-2 mb-4">{lastRun.error}</div>
          )}

          {lastRun.articles.length > 0 && (
            <>
              <div className="text-2xs font-semibold text-editorial-muted/60 uppercase tracking-wider mb-2">Articles refreshed</div>
              <div className="rounded border border-cream-border overflow-x-auto">
                <table className="w-full min-w-[860px]">
                  <thead className="bg-cream-dark/40">
                    <tr className="text-2xs text-editorial-muted/60 uppercase tracking-wider">
                      <th className="text-left px-4 py-2 font-medium">Title</th>
                      <th className="text-left px-4 py-2 font-medium">Brand</th>
                      <th className="text-left px-4 py-2 font-medium">Blog</th>
                      <th className="text-left px-4 py-2 font-medium">Published at</th>
                      <th className="text-left px-4 py-2 font-medium">Refreshed to</th>
                      <th className="text-left px-4 py-2 font-medium">URL</th>
                      <th className="text-left px-4 py-2 font-medium">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastRun.articles.map(a => (
                      <tr key={a.gid} className="border-b border-cream-border text-sm hover:bg-cream-dark/20">
                        <td className="px-4 py-2.5 text-editorial-text font-medium max-w-xs truncate">{a.title}</td>
                        <td className="px-4 py-2.5 text-editorial-muted font-medium text-xs">{a.brand ?? '—'}</td>
                        <td className="px-4 py-2.5 text-editorial-muted">{a.blogTitle}</td>
                        <td className="px-4 py-2.5 text-editorial-muted">{fmt(a.originalPublishedAt ?? a.publishedAt)}</td>
                        <td className="px-4 py-2.5 text-editorial-text">{fmtShort(a.newPublishedAt)}</td>
                        <td className="px-4 py-2.5">
                          {a.articleUrl
                            ? <a href={a.articleUrl} target="_blank" rel="noopener noreferrer" className="text-rust hover:underline flex items-center gap-1 text-xs"><ExternalLink size={11} />View</a>
                            : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          {a.updated
                            ? <span className="text-emerald-600 flex items-center gap-1"><CheckCircle2 size={12} />Updated</span>
                            : <span className="text-red-500 flex items-center gap-1"><XCircle size={12} />{a.error ?? 'Failed'}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {lastRun.articles.length === 0 && lastRun.status === 'completed' && (
            <p className="text-sm text-editorial-muted text-center py-4">No articles published in the last 7 days.</p>
          )}
        </div>
      )}

      {/* History */}
      {config && config.runs.length > 1 && (
        <div className="bg-white border border-cream-border rounded-lg p-5">
          <div className="text-sm font-semibold text-navy mb-3">Run History</div>
          <div className="rounded border border-cream-border overflow-hidden">
            <table className="w-full">
              <thead className="bg-cream-dark/40">
                <tr className="text-2xs text-editorial-muted/60 uppercase tracking-wider">
                  <th className="text-left px-4 py-2 font-medium">Started</th>
                  <th className="text-left px-4 py-2 font-medium">Status</th>
                  <th className="text-left px-4 py-2 font-medium">Articles</th>
                  <th className="text-left px-4 py-2 font-medium">Duration</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {config.runs.slice(1).map(run => <RunRow key={run.id} run={run} />)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!lastRun && !loading && (
        <div className="bg-white border border-cream-border rounded-lg p-12 text-center text-editorial-muted space-y-2">
          <Rss size={28} className="mx-auto text-editorial-muted/30" />
          <p className="text-sm">No runs yet. Enable the schedule or click Run Now.</p>
        </div>
      )}
    </div>
  );
}
