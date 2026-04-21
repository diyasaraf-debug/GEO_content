import { useEffect, useState } from 'react';
import {
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  Loader2,
  CalendarClock,
  AlarmClock,
  ChevronDown,
  ChevronUp,
  Rss,
} from 'lucide-react';
import {
  getBlogRefreshStatus,
  triggerBlogRefresh,
  setBlogSchedule,
  type BlogRefreshConfig,
  type BlogRefreshRun,
  type BlogArticle,
} from '../api';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function StatusPill({ status }: { status: BlogRefreshRun['status'] }) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
        <CheckCircle2 size={11} /> Completed
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-50 text-red-700">
        <XCircle size={11} /> Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700">
      <Loader2 size={11} className="animate-spin" /> Running
    </span>
  );
}

// ---------------------------------------------------------------------------
// Article table row
// ---------------------------------------------------------------------------

function ArticleRow({ article }: { article: BlogArticle }) {
  return (
    <tr className="border-b border-gray-100 hover:bg-gray-50 text-sm">
      <td className="px-4 py-2.5 text-gray-800 font-medium max-w-xs truncate">{article.title}</td>
      <td className="px-4 py-2.5 text-gray-500">{article.blogTitle}</td>
      <td className="px-4 py-2.5 text-gray-500">{fmtDateShort(article.publishedAt)}</td>
      <td className="px-4 py-2.5 text-gray-800">{fmtDateShort(article.newPublishedAt)}</td>
      <td className="px-4 py-2.5">
        {article.updated ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
            <CheckCircle2 size={12} /> Updated
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-red-600">
            <XCircle size={12} /> {article.error ?? 'Failed'}
          </span>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Run history row (collapsible)
// ---------------------------------------------------------------------------

function RunRow({ run }: { run: BlogRefreshRun }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <>
      <tr
        className="border-b border-gray-100 hover:bg-gray-50 text-sm cursor-pointer"
        onClick={() => setExpanded((v) => !v)}
      >
        <td className="px-4 py-2.5 text-gray-600">{fmtDate(run.startedAt)}</td>
        <td className="px-4 py-2.5">
          <StatusPill status={run.status} />
        </td>
        <td className="px-4 py-2.5 text-gray-700">
          {run.articlesUpdated}/{run.articlesFound} articles
        </td>
        <td className="px-4 py-2.5 text-gray-400 text-xs">
          {run.completedAt
            ? `${Math.round((new Date(run.completedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)}s`
            : '—'}
        </td>
        <td className="px-4 py-2.5 text-gray-400">
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </td>
      </tr>

      {expanded && run.articles.length > 0 && (
        <tr>
          <td colSpan={5} className="px-4 pb-3 bg-gray-50">
            <table className="w-full text-xs mt-1">
              <thead>
                <tr className="text-gray-400 border-b border-gray-200">
                  <th className="text-left py-1 pr-4 font-medium">Article</th>
                  <th className="text-left py-1 pr-4 font-medium">Blog</th>
                  <th className="text-left py-1 pr-4 font-medium">Old date</th>
                  <th className="text-left py-1 pr-4 font-medium">New date</th>
                  <th className="text-left py-1 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {run.articles.map((a) => (
                  <tr key={a.gid} className="border-b border-gray-100">
                    <td className="py-1.5 pr-4 text-gray-700 max-w-xs truncate">{a.title}</td>
                    <td className="py-1.5 pr-4 text-gray-500">{a.blogTitle}</td>
                    <td className="py-1.5 pr-4 text-gray-500">{fmtDateShort(a.publishedAt)}</td>
                    <td className="py-1.5 pr-4 text-gray-700">{fmtDateShort(a.newPublishedAt)}</td>
                    <td className="py-1.5">
                      {a.updated ? (
                        <span className="text-emerald-600">✓</span>
                      ) : (
                        <span className="text-red-500">✗ {a.error}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export default function BlogRefreshScreen() {
  const [config, setConfig] = useState<BlogRefreshConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<BlogRefreshRun | null>(null);

  async function load() {
    try {
      const data = await getBlogRefreshStatus();
      setConfig(data);
      if (data.runs.length > 0) setLastRun(data.runs[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleRunNow() {
    setRunning(true);
    setError(null);
    try {
      const run = await triggerBlogRefresh();
      setLastRun(run);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRunning(false);
    }
  }

  async function handleToggle() {
    if (!config) return;
    setToggling(true);
    setError(null);
    try {
      const updated = await setBlogSchedule(!config.enabled);
      setConfig(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update schedule');
    } finally {
      setToggling(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-gray-400 gap-2">
        <Loader2 size={18} className="animate-spin" />
        <span className="text-sm">Loading...</span>
      </div>
    );
  }

  const latestRun = config?.runs[0] ?? null;

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">

      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Rss size={18} className="text-shopify-green" />
            <h1 className="text-lg font-semibold text-gray-900">Blog Date Refresh</h1>
          </div>
          <p className="text-sm text-gray-500">
            Refreshes <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">publishedAt</code> for
            articles published in the last 7 days, keeping them current in Shopify's feeds and sitemaps.
          </p>
        </div>
        <button
          onClick={handleRunNow}
          disabled={running}
          className="flex items-center gap-2 px-4 py-2 bg-shopify-green text-white text-sm font-medium rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors shrink-0"
        >
          {running ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <RefreshCw size={14} />
          )}
          {running ? 'Running…' : 'Run Now'}
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
          <XCircle size={15} />
          {error}
        </div>
      )}

      {/* Schedule card */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlarmClock size={16} className="text-gray-400" />
            <span className="text-sm font-semibold text-gray-700">Daily Schedule</span>
          </div>
          <button
            onClick={handleToggle}
            disabled={toggling}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              config?.enabled ? 'bg-shopify-green' : 'bg-gray-200'
            } ${toggling ? 'opacity-50' : ''}`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                config?.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 text-sm">
          <div className="space-y-0.5">
            <div className="text-xs text-gray-400 uppercase tracking-wider">Trigger time</div>
            <div className="text-gray-800 font-medium">
              {config?.cronHourIst ?? 7}:00 AM IST
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-xs text-gray-400 uppercase tracking-wider">Status</div>
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${config?.enabled ? 'bg-emerald-500' : 'bg-gray-300'}`}
              />
              <span className="text-gray-700 font-medium">
                {config?.enabled ? 'Active' : 'Paused'}
              </span>
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-xs text-gray-400 uppercase tracking-wider">Next run</div>
            <div className="flex items-center gap-1.5 text-gray-700">
              <CalendarClock size={13} className="text-gray-400" />
              {config?.enabled && config.nextRunAt ? fmtDate(config.nextRunAt) : '—'}
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-xs text-gray-400 uppercase tracking-wider">Last run</div>
            <div className="flex items-center gap-1.5 text-gray-600">
              <Clock size={13} className="text-gray-400" />
              {fmtDate(config?.lastRunAt)}
            </div>
          </div>
        </div>
      </div>

      {/* Last run summary */}
      {lastRun && (
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <span className="text-sm font-semibold text-gray-700">Last Run</span>
            <StatusPill status={lastRun.status} />
          </div>

          <div className="grid grid-cols-3 gap-4 text-sm mb-5">
            <div>
              <div className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">Started</div>
              <div className="text-gray-700 font-medium">{fmtDate(lastRun.startedAt)}</div>
            </div>
            <div>
              <div className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">Articles found</div>
              <div className="text-gray-800 font-semibold text-base">{lastRun.articlesFound}</div>
            </div>
            <div>
              <div className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">Updated</div>
              <div
                className={`font-semibold text-base ${
                  lastRun.articlesUpdated === lastRun.articlesFound && lastRun.articlesFound > 0
                    ? 'text-emerald-600'
                    : lastRun.articlesUpdated > 0
                    ? 'text-amber-600'
                    : 'text-gray-500'
                }`}
              >
                {lastRun.articlesUpdated}
              </div>
            </div>
          </div>

          {lastRun.error && (
            <div className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-4">
              {lastRun.error}
            </div>
          )}

          {lastRun.articles.length > 0 && (
            <>
              <div className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-2">
                Articles refreshed
              </div>
              <div className="rounded-lg border border-gray-200 overflow-hidden">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr className="text-xs text-gray-400 uppercase tracking-wider">
                      <th className="text-left px-4 py-2.5 font-medium">Title</th>
                      <th className="text-left px-4 py-2.5 font-medium">Blog</th>
                      <th className="text-left px-4 py-2.5 font-medium">Old date</th>
                      <th className="text-left px-4 py-2.5 font-medium">New date</th>
                      <th className="text-left px-4 py-2.5 font-medium">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastRun.articles.map((a) => (
                      <ArticleRow key={a.gid} article={a} />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {lastRun.articles.length === 0 && lastRun.status === 'completed' && (
            <div className="text-sm text-gray-400 text-center py-4">
              No articles published in the last 7 days were found.
            </div>
          )}
        </div>
      )}

      {/* Run history */}
      {config && config.runs.length > 1 && (
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="text-sm font-semibold text-gray-700 mb-3">Run History</div>
          <div className="rounded-lg border border-gray-200 overflow-hidden">
            <table className="w-full">
              <thead className="bg-gray-50">
                <tr className="text-xs text-gray-400 uppercase tracking-wider">
                  <th className="text-left px-4 py-2.5 font-medium">Started</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                  <th className="text-left px-4 py-2.5 font-medium">Articles</th>
                  <th className="text-left px-4 py-2.5 font-medium">Duration</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {config.runs.slice(1).map((run) => (
                  <RunRow key={run.id} run={run} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Empty state */}
      {(!config || config.runs.length === 0) && !loading && (
        <div className="bg-white border border-gray-200 rounded-xl p-10 text-center text-gray-400 space-y-2">
          <Rss size={32} className="mx-auto text-gray-300" />
          <p className="text-sm">No runs yet. Enable the schedule or click Run Now.</p>
        </div>
      )}
    </div>
  );
}
