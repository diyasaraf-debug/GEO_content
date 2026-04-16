import { useState, useEffect, useCallback } from 'react';
import { ExternalLink, Minus, Plus, RefreshCw, PlusCircle, Trash2 } from 'lucide-react';
import { fetchSubreddits, addSubreddit, removeSubreddit, updateSubreddit, triggerScrape } from '../../lib/api';
import type { ToastMessage } from '../../types';
import Toast from '../shared/Toast';

function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

type SignalSource = 'reddit' | 'keyword-planner' | 'youtube';

export default function RedditTab() {
  const [source, setSource] = useState<SignalSource>('reddit');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, type, message }]);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <div className="max-w-7xl mx-auto px-8 py-10">
      <div className="mb-6">
        <p className="section-label mb-1">Signal Capture</p>
        <h2 className="editorial-heading text-2xl">Source Monitor</h2>
      </div>

      <div className="flex gap-0 mb-6 border-b border-cream-border">
        {([
          { id: 'reddit' as const, label: 'Reddit' },
          { id: 'keyword-planner' as const, label: 'Keyword Planner' },
          { id: 'youtube' as const, label: 'YouTube Comments' },
        ]).map((tab) => (
          <button key={tab.id} onClick={() => setSource(tab.id)}
            className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
              source === tab.id ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'}`}>
            {tab.label}
          </button>
        ))}
      </div>

      {source === 'reddit' && <RedditSection addToast={addToast} />}
      {source === 'keyword-planner' && <StubSection title="Keyword Planner" desc="Connect Google Keyword Planner or import CSV." />}
      {source === 'youtube' && <StubSection title="YouTube Comments" desc="Add YouTube video URLs to scrape comments." />}

      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}


function RedditSection({ addToast }: { addToast: (type: 'success' | 'error', msg: string) => void }) {
  const [subs, setSubs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [scraping, setScraping] = useState<string | null>(null);
  const [scrapeProgress, setScrapeProgress] = useState({ current: 0, total: 0, name: '', posts: 0, target: 0 });
  const [newSub, setNewSub] = useState('');

  // Session-only global controls (reset on page load)
  const [globalDays, setGlobalDays] = useState(7);
  const [globalThreads, setGlobalThreads] = useState(100);

  // Session-only per-sub overrides (reset on page load)
  const [perSubDays, setPerSubDays] = useState<Record<string, number>>({});
  const [perSubThreads, setPerSubThreads] = useState<Record<string, number>>({});

  // Auto-adjust thread cap based on days
  const threadCap = globalDays <= 30 ? 100 : 200;
  useEffect(() => {
    setGlobalThreads((prev) => Math.min(prev, threadCap) || threadCap);
  }, [threadCap]);

  const reload = useCallback(async () => {
    try { setSubs(await fetchSubreddits()); }
    catch { addToast('error', 'Failed to load subreddits'); }
  }, [addToast]);

  useEffect(() => { reload().finally(() => setLoading(false)); }, [reload]);

  // Get effective values for a sub (session override or global)
  const getDays = (name: string) => perSubDays[name] ?? globalDays;
  const getThreads = (name: string) => perSubThreads[name] ?? globalThreads;

  const doScrapeAll = async () => {
    const activeSubs = subs.filter((s: any) => s.mode !== 'none');
    if (!activeSubs.length) { addToast('error', 'No active subreddits'); return; }
    setScraping('all');
    let totalPosts = 0;
    const totalTarget = activeSubs.reduce((_a: number, s: any) => _a + getThreads(s.name), 0);

    for (let i = 0; i < activeSubs.length; i++) {
      const sub = activeSubs[i];
      const days = getDays(sub.name);
      const threads = getThreads(sub.name);
      setScrapeProgress({ current: i + 1, total: activeSubs.length, name: sub.name, posts: totalPosts, target: totalTarget });
      try {
        const data = await triggerScrape({
          subreddits: [{ name: sub.name, lookback_days: days, max_posts: threads }],
        });
        totalPosts += data.posts_imported || 0;
      } catch { /* continue */ }
    }
    setScrapeProgress({ current: activeSubs.length, total: activeSubs.length, name: 'Done', posts: totalPosts, target: totalTarget });
    addToast('success', `Scraped ${activeSubs.length} subs - ${totalPosts} posts imported`);
    await reload();
    setTimeout(() => { setScraping(null); setScrapeProgress({ current: 0, total: 0, name: '', posts: 0, target: 0 }); }, 3000);
  };

  const doScrapeSingle = async (sub: any) => {
    const days = getDays(sub.name);
    const threads = getThreads(sub.name);
    setScraping(sub.name);
    setScrapeProgress({ current: 1, total: 1, name: sub.name, posts: 0, target: threads });
    try {
      const data = await triggerScrape({
        subreddits: [{ name: sub.name, lookback_days: days, max_posts: threads }],
      });
      setScrapeProgress({ current: 1, total: 1, name: sub.name, posts: data.posts_imported || 0, target: threads });
      addToast('success', `r/${sub.name}: ${data.posts_imported} posts imported`);
      await reload();
    } catch (e: any) { addToast('error', e.message); }
    setTimeout(() => { setScraping(null); setScrapeProgress({ current: 0, total: 0, name: '', posts: 0, target: 0 }); }, 3000);
  };

  const handleAddSub = async () => {
    const name = newSub.trim().replace(/^r\//, '');
    if (!name) return;
    if (subs.find((s: any) => s.name.toLowerCase() === name.toLowerCase())) {
      addToast('error', `r/${name} already exists`); return;
    }
    try {
      const added = await addSubreddit(name, 'weekly');
      setSubs((prev) => [...prev, added]);
      setNewSub('');
      addToast('success', `Added r/${name}`);
    } catch (e: any) { addToast('error', e.message); }
  };

  const handleRemoveSub = async (name: string) => {
    try {
      await removeSubreddit(name);
      setSubs((prev) => prev.filter((s: any) => s.name !== name));
      addToast('success', `Removed r/${name}`);
    } catch (e: any) { addToast('error', e.message); }
  };

  const handleModeChange = async (name: string, mode: string) => {
    try {
      await updateSubreddit(name, { mode });
      setSubs((prev) => prev.map((s: any) => s.name === name ? { ...s, mode } : s));
    } catch (e: any) { addToast('error', e.message); }
  };

  const totalPosts = subs.reduce((a: number, s: any) => a + (s.post_count || 0), 0);
  const scrapedCount = subs.filter((s: any) => s.post_count > 0).length;

  if (loading) return <div className="py-8 text-center text-editorial-muted text-sm">Loading...</div>;

  return (
    <>
      {/* Controls bar */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-editorial-muted">
          {subs.length} subreddits &middot; {scrapedCount} scraped &middot; {totalPosts.toLocaleString()} posts
        </p>
        <div className="flex items-center gap-2">
          <div className="flex items-center border border-cream-border rounded overflow-hidden">
            <input value={newSub} onChange={(e) => setNewSub(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddSub()}
              placeholder="Add subreddit" className="text-xs px-2.5 py-1.5 bg-cream outline-none w-28 focus:bg-white" />
            <button onClick={handleAddSub} className="px-2 py-1.5 text-editorial-muted hover:text-navy border-l border-cream-border">
              <PlusCircle size={15} />
            </button>
          </div>
          <div className="flex items-center gap-1 border border-cream-border rounded px-2 py-1.5" title="Lookback days (this session only)">
            <button onClick={() => setGlobalDays(Math.max(1, globalDays - 1))} className="text-editorial-muted hover:text-navy"><Minus size={12} /></button>
            <span className="text-xs font-semibold text-navy w-5 text-center">{globalDays}</span>
            <button onClick={() => setGlobalDays(Math.min(90, globalDays + 1))} className="text-editorial-muted hover:text-navy"><Plus size={12} /></button>
            <span className="text-2xs text-editorial-muted">days</span>
          </div>
          <div className="flex items-center gap-1 border border-cream-border rounded px-2 py-1.5" title={`Max threads (cap: ${threadCap}, this session only)`}>
            <button onClick={() => setGlobalThreads(Math.max(10, globalThreads - 10))} className="text-editorial-muted hover:text-navy"><Minus size={12} /></button>
            <span className="text-xs font-semibold text-navy w-6 text-center">{globalThreads}</span>
            <button onClick={() => setGlobalThreads(Math.min(threadCap, globalThreads + 10))} className="text-editorial-muted hover:text-navy"><Plus size={12} /></button>
            <span className="text-2xs text-editorial-muted">threads</span>
          </div>
          <button onClick={doScrapeAll} disabled={scraping !== null}
            className="btn-primary flex items-center gap-2 text-xs">
            <RefreshCw size={12} className={scraping === 'all' ? 'animate-spin' : ''} />
            {scraping === 'all' ? 'Scraping...' : 'Scrape all'}
          </button>
        </div>
      </div>

      {/* Progress */}
      {scraping && (
        <div className="mb-3 px-3 py-2 rounded text-xs bg-amber-50 text-amber-700 border border-amber-200">
          <RefreshCw size={11} className="inline animate-spin mr-1.5" />
          Scraping r/{scrapeProgress.name}
          {' - '}{scrapeProgress.posts}/{scrapeProgress.target} threads scraped
          {scrapeProgress.total > 1 && ` (sub ${scrapeProgress.current}/${scrapeProgress.total})`}
        </div>
      )}

      {/* Table */}
      <div className="border border-cream-border rounded overflow-hidden">
        <table className="w-full text-left text-sm table-fixed">
          <thead>
            <tr className="border-b border-cream-border bg-cream-dark/40">
              <th className="px-4 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-48">Subreddit</th>
              <th className="px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-20">Mode</th>
              <th className="px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-16 text-right">Posts</th>
              <th className="px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-24">Last Run</th>
              <th className="px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-20">Days</th>
              <th className="px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-20">Threads</th>
              <th className="px-2 py-2 text-2xs font-semibold text-editorial-muted uppercase tracking-wider w-20"></th>
            </tr>
          </thead>
          <tbody>
            {subs.map((sub: any) => {
              const days = getDays(sub.name);
              const threads = getThreads(sub.name);
              const subThreadCap = days <= 30 ? 100 : (sub.mode === 'monthly' ? 200 : 500);
              return (
                <tr key={sub.name} className={`border-b border-cream-border/60 hover:bg-cream-dark/20 ${sub.post_count === 0 ? 'opacity-60' : ''} ${scraping === sub.name ? 'bg-amber-50/50' : ''}`}>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-1.5 truncate">
                      <span className={`text-sm truncate ${sub.post_count > 0 ? 'font-medium text-navy' : 'text-editorial-muted'}`}>r/{sub.name}</span>
                      <a href={`https://reddit.com/r/${sub.name}`} target="_blank" rel="noopener noreferrer" className="text-editorial-muted/50 hover:text-navy flex-shrink-0"><ExternalLink size={10} /></a>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <select value={sub.mode || 'weekly'}
                      onChange={(e) => handleModeChange(sub.name, e.target.value)}
                      className="text-2xs px-1 py-0.5 rounded border border-cream-border bg-cream cursor-pointer focus:outline-none w-full">
                      <option value="none">no cron</option>
                      <option value="weekly">weekly</option>
                      <option value="monthly">monthly</option>
                    </select>
                  </td>
                  <td className="px-2 py-2 text-right">
                    <span className={`text-xs ${sub.post_count > 0 ? 'text-editorial-text' : 'text-editorial-muted'}`}>{sub.post_count > 0 ? sub.post_count.toLocaleString() : '-'}</span>
                  </td>
                  <td className="px-2 py-2"><span className="text-xs text-editorial-muted">{formatDate(sub.last_scraped_at)}</span></td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-0.5">
                      <button onClick={() => setPerSubDays((p) => ({ ...p, [sub.name]: Math.max(1, days - 1) }))} className="text-editorial-muted hover:text-navy"><Minus size={10} /></button>
                      <span className="text-xs font-medium text-navy w-5 text-center">{days}d</span>
                      <button onClick={() => setPerSubDays((p) => ({ ...p, [sub.name]: Math.min(365, days + 1) }))} className="text-editorial-muted hover:text-navy"><Plus size={10} /></button>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-0.5">
                      <button onClick={() => setPerSubThreads((p) => ({ ...p, [sub.name]: Math.max(10, threads - 10) }))} className="text-editorial-muted hover:text-navy"><Minus size={10} /></button>
                      <span className="text-xs font-medium text-navy w-6 text-center">{threads}</span>
                      <button onClick={() => setPerSubThreads((p) => ({ ...p, [sub.name]: Math.min(subThreadCap, threads + 10) }))} className="text-editorial-muted hover:text-navy"><Plus size={10} /></button>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => doScrapeSingle(sub)} disabled={scraping !== null}
                        className="text-xs text-rust hover:text-rust-light font-medium flex items-center gap-1">
                        <RefreshCw size={10} className={scraping === sub.name ? 'animate-spin' : ''} />
                        {scraping === sub.name ? '...' : 'Scrape'}
                      </button>
                      <button onClick={() => handleRemoveSub(sub.name)} className="text-editorial-muted/30 hover:text-red-500">
                        <Trash2 size={10} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}


function StubSection({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="border border-cream-border rounded px-6 py-12 text-center">
      <p className="text-sm text-editorial-muted mb-2">{title}</p>
      <p className="text-xs text-editorial-muted">{desc}</p>
    </div>
  );
}
