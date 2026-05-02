import { useState, useEffect, useCallback } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, ArrowLeft, RefreshCw, Save, Search, X, Eye, Code2, FileJson, Lightbulb, FileText, AlertTriangle } from 'lucide-react';
import { fetchBlogPosts, fetchBlogPost, approveBlogPost, rejectBlogPost, updateBlogPost, syncBlogTranslations, publishBlog, publishBlogsBulk } from '../../lib/api';
import type { ToastMessage } from '../../types';
import Toast from '../shared/Toast';
import ApprovalProgressBar from '../shared/ApprovalProgressBar';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

function formatApprovedAt(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  const isToday = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isToday) return time;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${time}`;
}

const statusColors: Record<string, string> = {
  pending_review: 'bg-amber-100 text-amber-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-600',
  published: 'bg-blue-100 text-blue-600',
};

const brandColors: Record<string, string> = {
  'Mamaearth': 'text-emerald-700 bg-emerald-50 border-emerald-200',
  "Dr. Sheth's": 'text-blue-600 bg-blue-50 border-blue-200',
  'The Derma Co': 'text-violet-600 bg-violet-50 border-violet-200',
  'Aqualogica': 'text-sky-600 bg-sky-50 border-sky-200',
  'BBlunt': 'text-amber-700 bg-amber-50 border-amber-200',
};

const BRANDS = ['Mamaearth', "Dr. Sheth's", 'The Derma Co', 'Aqualogica'];

type BlogSubTab = 'generated' | 'ideas';

export default function BlogTab() {
  const [selectedBlogId, setSelectedBlogId] = useState<number | null>(null);
  const [subTab, setSubTab] = useState<BlogSubTab>('generated');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, type, message }]);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <div className="max-w-full mx-auto px-6 py-10">
      {selectedBlogId ? (
        <DetailView blogId={selectedBlogId} addToast={addToast} onBack={() => setSelectedBlogId(null)} />
      ) : (
        <>
          <div className="flex items-center gap-1 mb-6 border-b border-cream-border">
            <button
              onClick={() => setSubTab('generated')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium border-b-2 -mb-px transition-colors ${subTab === 'generated' ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'}`}
            >
              <FileText size={13} />Generated Blogs
            </button>
            <button
              onClick={() => setSubTab('ideas')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium border-b-2 -mb-px transition-colors ${subTab === 'ideas' ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'}`}
            >
              <Lightbulb size={13} />Topic Ideas
            </button>
          </div>
          {subTab === 'generated'
            ? <TopicsView addToast={addToast} onSelectBlog={setSelectedBlogId} />
            : <TopicIdeasView />}
        </>
      )}
      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}


// ── Topic Ideas from Blog.csv ────────────────────────────────────────────

const CSV_BRANDS = ['The derma co', 'Dr sheth', 'Aqualogica', 'BBlunt', 'Mamaearth'];

function TopicIdeasView() {
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [brands, setBrands] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterBrand, setFilterBrand] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '500', offset: '0' });
      if (filterBrand) params.set('brand', filterBrand);
      const d = await fetch(`${API_BASE}/blog-topics?${params}`, { cache: 'no-store' }).then((r) => r.json());
      setRows(d.rows ?? []);
      setTotal(d.total ?? 0);
      setBrands(d.brands ?? []);
    } catch { /* ignore */ }
    setLoading(false);
  }, [filterBrand]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(0); }, [filterBrand, search]);

  const filtered = search
    ? rows.filter((r) => r.title.toLowerCase().includes(search.toLowerCase()))
    : rows;
  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  const slice = filtered.slice(page * pageSize, page * pageSize + pageSize);

  return (
    <>
      <div className="flex items-start justify-between mb-5">
        <div>
          <p className="section-label mb-1">Blog Module</p>
          <h2 className="editorial-heading text-2xl">Topic Ideas</h2>
        </div>
      </div>
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-xs">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-editorial-muted/50" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search topics…"
            className="w-full pl-7 pr-3 py-1.5 text-xs border border-cream-border rounded bg-cream focus:outline-none focus:ring-1 focus:ring-rust/30"
          />
          {search && <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-editorial-muted/40 hover:text-editorial-muted"><X size={11} /></button>}
        </div>
        <select value={filterBrand} onChange={(e) => setFilterBrand(e.target.value)} className="text-xs px-2.5 py-1.5 border border-cream-border rounded bg-cream">
          <option value="">All brands</option>
          {brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <span className="text-xs text-editorial-muted">{filtered.length} topics</span>
        <div className="flex items-center gap-1.5 ml-auto">
          <button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0} className="p-1 border border-cream-border rounded text-editorial-muted hover:text-navy disabled:opacity-30"><ChevronLeft size={14} /></button>
          <span className="text-xs text-editorial-muted w-20 text-center">Page {page + 1} of {totalPages}</span>
          <button onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1} className="p-1 border border-cream-border rounded text-editorial-muted hover:text-navy disabled:opacity-30"><ChevronRight size={14} /></button>
        </div>
      </div>

      {loading ? <div className="py-16 text-center text-editorial-muted text-sm">Loading…</div>
      : slice.length === 0 ? <div className="py-16 text-center text-editorial-muted border border-cream-border rounded text-sm">No topics found.</div>
      : (
        <div className="border border-cream-border rounded overflow-auto" style={{ maxHeight: 'calc(100vh - 260px)' }}>
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-cream-dark">
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border w-10">#</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border" style={{ minWidth: 360 }}>Title</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border w-28">Brand</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border w-20">Freq</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-cream-border w-16">Source</th>
              </tr>
            </thead>
            <tbody>
              {slice.map((r, i) => (
                <tr key={i} className="border-b border-cream-border/60 hover:bg-cream-dark/20">
                  <td className="px-3 py-2 text-editorial-muted border-r border-cream-border/50">{page * pageSize + i + 1}</td>
                  <td className="px-3 py-2 border-r border-cream-border/50 text-navy font-medium">{r.title}</td>
                  <td className="px-3 py-2 border-r border-cream-border/50">
                    <span className={`text-2xs font-medium ${(brandColors[r.brand] ?? 'text-editorial-muted').split(' ')[0]}`}>{r.brand}</span>
                  </td>
                  <td className="px-3 py-2 border-r border-cream-border/50 text-editorial-text font-semibold">{r.frequency}</td>
                  <td className="px-3 py-2">
                    {r.url ? (
                      <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-rust hover:underline flex items-center gap-0.5">
                        <ExternalLink size={11} />
                      </a>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}


// ── Topics List ───────────────────────────────────────────────────────────

function TopicsView({ addToast, onSelectBlog }: {
  addToast: (t: 'success' | 'error', m: string) => void;
  onSelectBlog: (id: number) => void;
}) {
  const [blogs, setBlogs] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [filterStatus, setFilterStatus] = useState('');
  const [filterBrand, setFilterBrand] = useState('');
  const pageSize = 50;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await fetchBlogPosts({ status: filterStatus || undefined, brand: filterBrand || undefined, limit: pageSize, offset: page * pageSize });
      setBlogs(d.rows); setTotal(d.total);
    } catch { addToast('error', 'Failed to load'); }
    setLoading(false);
  }, [page, filterStatus, filterBrand, addToast]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(0); }, [filterStatus, filterBrand]);
  const totalPages = Math.ceil(total / pageSize) || 1;

  const handleStatusChange = async (id: number, s: string) => {
    if (s === 'rejected' && !window.confirm('Reject this blog?')) return;
    try {
      if (s === 'approved') {
        const r: any = await approveBlogPost(id);
        setBlogs((prev) => prev.map((b) => b.id === id ? {
          ...b,
          status: s,
          approval_source: r?.approval_source || 'manual',
          _publishing: r?.publish_triggered ? true : b._publishing,
        } : b));
        if (r?.already_approved) addToast('success', 'Already approved — no change.');
        else if (r?.publish_triggered) addToast('success', 'Approved. Publishing in background…');
      } else if (s === 'rejected') {
        await rejectBlogPost(id);
        setBlogs((prev) => prev.map((b) => b.id === id ? { ...b, status: s } : b));
      }
    } catch (e: any) { addToast('error', e.message); }
  };

  const [publishingIds, setPublishingIds] = useState<Set<number>>(new Set());
  const [bulkPublishing, setBulkPublishing] = useState(false);

  const handlePublishOne = async (id: number) => {
    setPublishingIds((prev) => new Set(prev).add(id));
    try {
      const r = await publishBlog(id);
      setBlogs((prev) => prev.map((b) => b.id === id ? {
        ...b,
        status: 'published',
        published_url: r.urls.en || b.published_url,
        published_url_en: r.urls.en,
        published_url_hinglish: r.urls.hinglish,
        published_url_hindi: r.urls.hindi,
      } : b));
      const langCount = Object.keys(r.urls).length;
      addToast('success', `Published ${langCount} article${langCount === 1 ? '' : 's'} to Shopify`);
    } catch (e: any) {
      addToast('error', `Publish failed: ${e?.message || 'unknown error'}`);
    } finally {
      setPublishingIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
    }
  };

  const handleBulkPublish = async () => {
    const approvedCount = blogs.filter((b) => b.status === 'approved' && !b.published_url).length;
    if (approvedCount === 0) { addToast('error', 'No approved blogs awaiting publish.'); return; }
    const confirmed = window.confirm(
      `About to publish ${approvedCount} approved blog${approvedCount === 1 ? '' : 's'} to Shopify.\n\n` +
      `Each blog creates up to 3 live articles (EN + Hinglish + Hindi). They appear in the store's sitemap and search index within minutes.\n\nContinue?`,
    );
    if (!confirmed) return;
    setBulkPublishing(true);
    try {
      const r = await publishBlogsBulk({});
      addToast('success', `Published ${r.succeeded}/${r.count} blogs`);
      await load();
    } catch (e: any) {
      addToast('error', `Bulk publish failed: ${e?.message || 'unknown error'}`);
    } finally {
      setBulkPublishing(false);
    }
  };

  return (
    <>
      <div className="flex items-start justify-between mb-5">
        <div>
          <p className="section-label mb-1">Blog Module</p>
          <h2 className="editorial-heading text-2xl">Topics & Publishing</h2>
        </div>
        {blogs.some((b) => b.status === 'approved' && !b.published_url) && (
          <button
            onClick={handleBulkPublish}
            disabled={bulkPublishing}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 disabled:opacity-50"
            title="Publish all approved blogs (up to 3 articles each) to Shopify"
          >
            {bulkPublishing ? 'Publishing…' : 'Publish all approved to Shopify'}
          </button>
        )}
      </div>
      <ApprovalProgressBar kind="blog" />
      <div className="flex items-center gap-3 mb-4">
        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="text-xs px-2.5 py-1.5 border border-cream-border rounded bg-cream">
          <option value="">All statuses</option>
          <option value="pending_review">Pending review</option>
          <option value="approved">Approved</option>
          <option value="published">Published</option>
          <option value="rejected">Rejected</option>
        </select>
        <select value={filterBrand} onChange={(e) => setFilterBrand(e.target.value)} className="text-xs px-2.5 py-1.5 border border-cream-border rounded bg-cream">
          <option value="">All brands</option>
          {BRANDS.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <span className="text-xs text-editorial-muted">{total} blogs</span>
        <div className="flex items-center gap-1.5 ml-auto">
          <button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0} className="p-1 border border-cream-border rounded text-editorial-muted hover:text-navy disabled:opacity-30"><ChevronLeft size={14} /></button>
          <span className="text-xs text-editorial-muted w-20 text-center">Page {page + 1} of {totalPages}</span>
          <button onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1} className="p-1 border border-cream-border rounded text-editorial-muted hover:text-navy disabled:opacity-30"><ChevronRight size={14} /></button>
        </div>
      </div>

      {loading ? <div className="py-16 text-center text-editorial-muted text-sm">Loading...</div>
      : blogs.length === 0 ? <div className="py-16 text-center text-editorial-muted border border-cream-border rounded text-sm">No blogs yet.</div>
      : (
        <div className="border border-cream-border rounded overflow-auto" style={{ maxHeight: 'calc(100vh - 240px)' }}>
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-cream-dark">
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border w-10">ID</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border w-24">Brand</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border" style={{ minWidth: 300 }}>Title</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-r border-cream-border w-28">Slug</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-cream-border" style={{ minWidth: 180 }}>Status</th>
                <th className="px-3 py-2 text-2xs font-semibold text-editorial-muted uppercase border-b border-cream-border w-24">Created</th>
              </tr>
            </thead>
            <tbody>
              {blogs.map((b) => {
                const liveLangs: Array<{ k: 'en' | 'hinglish' | 'hindi'; label: string; url?: string }> = [
                  { k: 'en',       label: 'EN', url: b.published_url_en || b.published_url },
                  { k: 'hinglish', label: 'HI', url: b.published_url_hinglish },
                  { k: 'hindi',    label: 'हि', url: b.published_url_hindi },
                ];
                const liveCount = liveLangs.filter((l) => l.url).length;
                const isPublished = b.status === 'published';
                const partial = isPublished && liveCount > 0 && liveCount < 3;

                return (
                  <tr
                    key={b.id}
                    onClick={() => onSelectBlog(b.id)}
                    className={`border-b border-cream-border/60 hover:bg-cream-dark/30 cursor-pointer transition-colors ${b.status === 'rejected' ? 'opacity-40' : ''}`}
                  >
                    <td className="px-3 py-2 text-editorial-muted border-r border-cream-border/50">{b.id}</td>
                    <td className="px-3 py-2 border-r border-cream-border/50">
                      <span className={`text-2xs font-medium ${(brandColors[b.brand] || '').split(' ')[0]}`}>{b.brand}</span>
                    </td>
                    <td className="px-3 py-2 border-r border-cream-border/50 text-navy font-medium">
                      {b.title_cleaned || b.title_original}
                    </td>
                    <td className="px-3 py-2 text-editorial-muted border-r border-cream-border/50 truncate" title={b.seo_slug || ''} style={{ maxWidth: 120 }}>{b.seo_slug ? `/${b.seo_slug}` : '-'}</td>
                    <td className="px-3 py-2 border-r border-cream-border/50">
                      {isPublished ? (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-2xs font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">published</span>
                          <span className="text-2xs text-editorial-muted whitespace-nowrap">
                            {liveLangs.map((l, i) => (
                              <span key={l.k}>
                                {l.url ? (
                                  <a
                                    href={l.url}
                                    target="_blank" rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="text-blue-600 hover:text-blue-800 hover:underline font-medium"
                                    title={l.url}
                                  >
                                    {l.label}
                                  </a>
                                ) : (
                                  <span className="text-editorial-muted/40 line-through" title={`${l.label} not published`}>{l.label}</span>
                                )}
                                {i < liveLangs.length - 1 && <span className="text-editorial-muted/30 mx-1">·</span>}
                              </span>
                            ))}
                          </span>
                          {partial && (
                            <span title="Some language articles didn't publish" className="text-amber-600">
                              <AlertTriangle size={11} />
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                          {b.status === 'approved' ? (
                            <span
                              className={`text-2xs px-1.5 py-0.5 rounded border border-cream-border ${statusColors.approved}`}
                              title={b.approved_at ? `Approved ${b.approved_at}` : undefined}
                            >
                              approved{b.approval_source ? ` (${b.approval_source})` : ''}
                              {b.approved_at ? <span className="ml-1 opacity-60">· {formatApprovedAt(b.approved_at)}</span> : null}
                            </span>
                          ) : (
                            <select
                              value={b.status || 'pending_review'}
                              onChange={(e) => handleStatusChange(b.id, e.target.value)}
                              className={`text-2xs px-1.5 py-0.5 rounded border border-cream-border cursor-pointer focus:outline-none ${statusColors[b.status] || 'bg-gray-100'}`}
                            >
                              <option value="pending_review">pending review</option>
                              <option value="approved">approved</option>
                              <option value="rejected">rejected</option>
                            </select>
                          )}
                          {b.status === 'approved' && !b.published_url && !b._publishing && (
                            <button
                              onClick={() => handlePublishOne(b.id)}
                              disabled={publishingIds.has(b.id)}
                              className="text-2xs font-medium text-white bg-blue-600 hover:bg-blue-700 px-2 py-0.5 rounded disabled:opacity-50 whitespace-nowrap"
                              title="Publish 3 language articles to this brand's Shopify"
                            >
                              {publishingIds.has(b.id) ? 'Publishing…' : 'Publish'}
                            </button>
                          )}
                          {b._publishing && !b.published_url && (
                            <span className="text-2xs text-editorial-muted italic whitespace-nowrap">Publishing…</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-editorial-muted">{formatDate(b.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}


// ── Blog Detail View ──────────────────────────────────────────────────────

function DetailView({ blogId, addToast, onBack }: {
  blogId: number;
  addToast: (t: 'success' | 'error', m: string) => void;
  onBack: () => void;
}) {
  const [blog, setBlog] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [activeLang, setActiveLang] = useState<'en' | 'hinglish' | 'hindi'>('en');
  const [activeSubTab, setActiveSubTab] = useState<'rendered' | 'html' | 'schema'>('rendered');
  const [editedHtml, setEditedHtml] = useState('');
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);

  const handlePublishDetail = async () => {
    if (!blog) return;
    if (!window.confirm(
      `Publish this blog (up to 3 language articles) to ${blog.brand} Shopify?\n\nLive URLs appear in sitemap + search within minutes.`,
    )) return;
    setPublishing(true);
    try {
      const r = await publishBlog(blog.id);
      setBlog({ ...blog,
        status: 'published',
        published_url: r.urls.en || blog.published_url,
        published_url_en: r.urls.en,
        published_url_hinglish: r.urls.hinglish,
        published_url_hindi: r.urls.hindi,
      });
      const langCount = Object.keys(r.urls).length;
      addToast('success', `Published ${langCount} article${langCount === 1 ? '' : 's'} to Shopify`);
    } catch (e: any) {
      addToast('error', `Publish failed: ${e?.message || 'unknown error'}`);
    } finally {
      setPublishing(false);
    }
  };

  const loadBlog = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchBlogPost(blogId);
      setBlog(data);
      setEditedHtml(data.blog_html_en || '');
      setSelectedProducts(Array.isArray(data.products_json) ? data.products_json : []);
    } catch { addToast('error', 'Failed to load blog'); }
    setLoading(false);
  }, [blogId, addToast]);

  useEffect(() => { loadBlog(); }, [loadBlog]);

  const handleSaveAndSync = async () => {
    if (!blog) return;
    setSaving(true);
    try {
      await updateBlogPost(blogId, { blog_html_en: editedHtml });
      addToast('success', 'EN saved. Syncing translations...');
      setSyncing(true);
      await syncBlogTranslations(blogId);
      addToast('success', 'Sync triggered. Regenerating in background.');
      setTimeout(() => { loadBlog(); setSyncing(false); }, 8000);
    } catch (e: any) { addToast('error', e.message); setSyncing(false); }
    setSaving(false);
  };

  if (loading) return <div className="py-16 text-center text-editorial-muted text-sm">Loading...</div>;
  if (!blog) return <div className="py-16 text-center text-editorial-muted text-sm">Not found.</div>;

  const getHtml = () => {
    if (activeLang === 'en') return activeSubTab === 'html' ? editedHtml : blog.blog_html_en;
    if (activeLang === 'hinglish') return blog.blog_html_hinglish;
    return blog.blog_html_hindi;
  };
  const getSchema = () => {
    const key = `schema_jsonld_${activeLang}`;
    const val = blog[key] || blog.schema_jsonld;
    if (!val) return '';
    return typeof val === 'string' ? val : JSON.stringify(val, null, 2);
  };

  return (
    <div>
      {/* Back button */}
      <button onClick={onBack} className="flex items-center gap-2 mb-4 px-4 py-2 bg-navy text-white rounded hover:bg-navy/90 text-sm font-medium">
        <ArrowLeft size={16} /> Back to topics
      </button>

      {/* Header */}
      <div className="border border-cream-border rounded p-5 mb-4">
        <div className="flex items-center gap-3 mb-2 flex-wrap">
          <span className={`text-xs font-medium px-2 py-0.5 rounded border ${brandColors[blog.brand] || 'text-editorial-muted'}`}>{blog.brand}</span>
          <span className={`text-2xs px-1.5 py-0.5 rounded ${statusColors[blog.status] || 'bg-gray-100'}`}>{(blog.status || '').replace('_', ' ')}</span>
          <span className="text-2xs text-editorial-muted">{formatDate(blog.created_at)}</span>
          {blog.status === 'approved' && !blog.published_url && (
            <button
              onClick={handlePublishDetail}
              disabled={publishing}
              className="text-2xs font-medium px-2.5 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
            >
              {publishing ? 'Publishing…' : 'Publish to Shopify'}
            </button>
          )}
          {(blog.published_url_en || blog.published_url) && (
            <a href={blog.published_url_en || blog.published_url} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1 text-2xs font-medium text-blue-600 hover:text-blue-800 hover:underline bg-blue-50 px-2 py-0.5 rounded"
              title={blog.published_url_en || blog.published_url}>
              <ExternalLink size={11} /> English live
            </a>
          )}
          {blog.published_url_hinglish && (
            <a href={blog.published_url_hinglish} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1 text-2xs font-medium text-violet-600 hover:text-violet-800 hover:underline bg-violet-50 px-2 py-0.5 rounded"
              title={blog.published_url_hinglish}>
              <ExternalLink size={11} /> Hinglish live
            </a>
          )}
          {blog.published_url_hindi && (
            <a href={blog.published_url_hindi} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1 text-2xs font-medium text-emerald-600 hover:text-emerald-800 hover:underline bg-emerald-50 px-2 py-0.5 rounded"
              title={blog.published_url_hindi}>
              <ExternalLink size={11} /> Hindi live
            </a>
          )}
        </div>
        <h3 className="text-xl font-serif font-bold text-navy mb-1">{blog.title_cleaned}</h3>
        {blog.seo_slug && <p className="text-xs text-editorial-muted">/blog/{blog.seo_slug}</p>}
        <div className="flex gap-6 mt-2 text-2xs text-editorial-muted">
          {blog.meta_title && <span><strong className="text-editorial-text">Meta:</strong> {blog.meta_title}</span>}
          {blog.focus_keyword && <span><strong className="text-editorial-text">Keyword:</strong> {blog.focus_keyword}</span>}
        </div>
      </div>

      {/* Product Selector */}
      <ProductSelector
        selectedProducts={selectedProducts}
        onChangeProducts={setSelectedProducts}
        blogId={blogId}
        blogBrand={blog.brand}
        addToast={addToast}
      />

      {/* Language tabs */}
      <div className="flex items-center justify-between mb-2 mt-4">
        <div className="flex gap-0 border-b border-cream-border">
          {(['en', 'hinglish', 'hindi'] as const).map((lang) => {
            const has = lang === 'en' ? blog.blog_html_en : lang === 'hinglish' ? blog.blog_html_hinglish : blog.blog_html_hindi;
            return (
              <button key={lang} onClick={() => { setActiveLang(lang); setActiveSubTab('rendered'); }}
                className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
                  activeLang === lang ? 'border-rust text-rust bg-rust/5 rounded-t' : 'border-transparent text-editorial-muted hover:text-navy'
                } ${!has ? 'opacity-40' : ''}`}>
                {lang === 'en' ? 'English' : lang === 'hinglish' ? 'Hinglish' : 'Hindi'}
                {!has && ' (empty)'}
              </button>
            );
          })}
        </div>

        {activeLang === 'en' && (
          <button onClick={handleSaveAndSync} disabled={saving || syncing}
            className="flex items-center gap-2 px-4 py-2 bg-rust text-white rounded hover:bg-rust/90 text-xs font-medium disabled:opacity-50">
            {syncing ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />}
            {saving ? 'Saving...' : syncing ? 'Syncing...' : 'Save & Sync All'}
          </button>
        )}
      </div>

      {/* Sub-tabs: Preview | HTML | Schema */}
      <div className="flex gap-0 border-b border-cream-border mb-3">
        {([
          { id: 'rendered' as const, label: 'Preview', icon: Eye },
          { id: 'html' as const, label: 'HTML Source', icon: Code2 },
          { id: 'schema' as const, label: 'Schema', icon: FileJson },
        ]).map((tab) => (
          <button key={tab.id} onClick={() => setActiveSubTab(tab.id)}
            className={`px-3 py-1.5 text-2xs font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
              activeSubTab === tab.id ? 'border-navy text-navy bg-navy/5' : 'border-transparent text-editorial-muted hover:text-navy'}`}>
            <tab.icon size={11} /> {tab.label}
          </button>
        ))}
      </div>

      {syncing && (
        <div className="mb-3 px-3 py-2 rounded text-xs bg-amber-50 text-amber-700 border border-amber-200">
          <RefreshCw size={11} className="inline animate-spin mr-1.5" />
          Regenerating Hinglish, Hindi & schemas...
        </div>
      )}

      {/* Content */}
      <div className="border border-cream-border rounded overflow-auto" style={{ maxHeight: 'calc(100vh - 500px)' }}>
        {activeSubTab === 'rendered' && (
          activeLang === 'en' ? (
            <div className="p-6">
              <div contentEditable suppressContentEditableWarning
                className="text-sm text-editorial-text leading-relaxed outline-none focus:ring-2 focus:ring-rust/20 rounded min-h-[300px]"
                onBlur={(e) => setEditedHtml(e.currentTarget.innerHTML)}
                dangerouslySetInnerHTML={{ __html: editedHtml || '<p>No content yet.</p>' }}
              />
            </div>
          ) : (
            <div className="p-6 text-sm text-editorial-text leading-relaxed"
              dangerouslySetInnerHTML={{ __html: getHtml() || '<p class="text-editorial-muted italic">No content generated yet.</p>' }} />
          )
        )}
        {activeSubTab === 'html' && activeLang === 'en' && (
          <textarea value={editedHtml} onChange={(e) => setEditedHtml(e.target.value)}
            className="w-full p-4 text-xs font-mono text-editorial-text bg-cream-dark/10 border-none outline-none resize-y" style={{ minHeight: 400 }} />
        )}
        {activeSubTab === 'html' && activeLang !== 'en' && (
          <pre className="p-4 text-xs font-mono text-editorial-text whitespace-pre-wrap bg-cream-dark/10">{getHtml() || 'No content yet.'}</pre>
        )}
        {activeSubTab === 'schema' && (
          <pre className="p-4 text-xs font-mono text-editorial-text whitespace-pre-wrap bg-cream-dark/10">{getSchema() || 'No schema yet.'}</pre>
        )}
      </div>
    </div>
  );
}


// ── Product Selector ──────────────────────────────────────────────────────

function ProductSelector({ selectedProducts, onChangeProducts, blogId, blogBrand, addToast }: {
  selectedProducts: string[];
  onChangeProducts: (p: string[]) => void;
  blogId: number;
  blogBrand: string;
  addToast: (t: 'success' | 'error', m: string) => void;
}) {
  const [activeBrand, setActiveBrand] = useState(BRANDS.includes(blogBrand) ? blogBrand : BRANDS[0]);
  const [products, setProducts] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLoadingProducts(true);
    fetch(`${API_BASE}/products?brand=${encodeURIComponent(activeBrand)}&limit=200`)
      .then((r) => r.json())
      .then((data) => setProducts(Array.isArray(data) ? data : data.rows || []))
      .catch(() => setProducts([]))
      .finally(() => setLoadingProducts(false));
  }, [activeBrand]);

  const filtered = products.filter((p: any) =>
    !search || p.name?.toLowerCase().includes(search.toLowerCase())
  );

  const isSelected = (name: string) => selectedProducts.includes(name);

  const toggle = (name: string) => {
    if (isSelected(name)) {
      onChangeProducts(selectedProducts.filter((n) => n !== name));
    } else {
      onChangeProducts([...selectedProducts, name]);
    }
  };

  const handleSaveProducts = async () => {
    setSaving(true);
    try {
      await fetch(`${API_BASE}/blog-posts/${blogId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products_json: JSON.stringify(selectedProducts) }),
      });
      addToast('success', `${selectedProducts.length} products saved`);
    } catch (e: any) { addToast('error', e.message); }
    setSaving(false);
  };

  return (
    <div className="border border-cream-border rounded p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-editorial-text">Products Recommended</span>
          <span className={`text-2xs font-medium px-1.5 py-0.5 rounded border ${brandColors[blogBrand] || 'text-editorial-muted border-cream-border'}`}>{blogBrand}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-2xs text-editorial-muted">{selectedProducts.length} selected</span>
          <button onClick={handleSaveProducts} disabled={saving}
            className="text-2xs px-2.5 py-1 bg-navy text-white rounded hover:bg-navy/90 disabled:opacity-50">
            {saving ? 'Saving...' : 'Save products'}
          </button>
        </div>
      </div>

      {/* Selected products chips */}
      {selectedProducts.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {selectedProducts.map((name) => (
            <span key={name} className="text-2xs bg-violet-50 text-violet-700 px-2 py-0.5 rounded flex items-center gap-1">
              {name}
              <button onClick={() => toggle(name)} className="hover:text-red-500"><X size={10} /></button>
            </span>
          ))}
        </div>
      )}

      {/* Brand tabs */}
      <div className="flex gap-0 border-b border-cream-border mb-3">
        {BRANDS.map((b) => (
          <button key={b} onClick={() => { setActiveBrand(b); setSearch(''); }}
            className={`px-3 py-1.5 text-2xs font-medium border-b-2 transition-colors ${
              activeBrand === b ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'}`}>
            {b}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative mb-2">
        <Search size={12} className="absolute left-2.5 top-2 text-editorial-muted" />
        <input value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search ${activeBrand} products...`}
          className="w-full pl-7 pr-3 py-1.5 text-xs border border-cream-border rounded bg-cream focus:outline-none focus:bg-white" />
      </div>

      {/* Product list */}
      <div className="max-h-48 overflow-y-auto">
        {loadingProducts ? (
          <p className="text-2xs text-editorial-muted py-4 text-center">Loading...</p>
        ) : filtered.length === 0 ? (
          <p className="text-2xs text-editorial-muted py-4 text-center">No products found.</p>
        ) : (
          filtered.slice(0, 50).map((p: any) => (
            <label key={p.name} className="flex items-center gap-2 py-1.5 px-2 hover:bg-cream-dark/20 rounded cursor-pointer">
              <input type="checkbox" checked={isSelected(p.name)} onChange={() => toggle(p.name)}
                className="rounded border-cream-border text-rust focus:ring-rust" />
              <span className="text-2xs text-editorial-text flex-1">{p.name}</span>
              {p.price && <span className="text-2xs text-editorial-muted">₹{p.price}</span>}
            </label>
          ))
        )}
      </div>
    </div>
  );
}
