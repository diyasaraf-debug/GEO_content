import { useState, useEffect, useCallback } from 'react';
import {
  Search, ChevronRight, ChevronDown, RefreshCw,
  ArrowLeft, CheckCircle2, XCircle, AlertCircle, AlertTriangle,
  ImageIcon, FileText, Lock, RefreshCw as Periodic, Wand2, Plus,
  Loader2, DownloadCloud, Layers, Tag,
} from 'lucide-react';
import { wapi, type FillRateEntry, type Product } from '../webops-api';

// ─── Collection types (live from /api/collections) ───────────────────────────

interface CatalogCollection {
  id: string;
  title: string;
  handle: string;
  descriptionHtml?: string;
  productCount: number;
  type: 'smart' | 'manual';
  condition?: string;
}

interface CollectionsListResponse {
  brand: string;
  collections: CatalogCollection[];
  generatedAt: string;
  error?: string;
}

interface ClinicalExtraction {
  spf?: string;
  pa?: string;
  activeIngredients?: Array<{ name: string; percent?: string }>;
  claims?: string[];
  certifications?: string[];
  warnings?: string[];
  rawText?: string;
}

// ─── List view ────────────────────────────────────────────────────────────────

type CatalogView = 'products' | 'collections';

export default function CatalogScreen({ brand }: { brand: string }) {
  const [fillRates, setFillRates] = useState<FillRateEntry[]>([]);
  const [products, setProducts]   = useState<Product[]>([]);
  const [loading, setLoading]     = useState(true);
  const [syncing, setSyncing]     = useState(false);
  const [syncMsg, setSyncMsg]     = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch]         = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [showIssuesOnly, setShowIssuesOnly] = useState(false);
  const [catalogView, setCatalogView] = useState<CatalogView>('products');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = brand ? `?brand=${encodeURIComponent(brand)}` : '';
      const [fr, prods] = await Promise.all([
        wapi<FillRateEntry[]>(`/api/catalog/health${q}`),
        wapi<Product[]>(`/api/products${q}`),
      ]);
      setFillRates(Array.isArray(fr)    ? fr    : []);
      setProducts(Array.isArray(prods) ? prods : []);
    } finally { setLoading(false); }
  }, [brand]);

  const syncNow = useCallback(async () => {
    setSyncing(true); setSyncMsg(null);
    try {
      const res = await wapi<{ synced: number; message?: string }>('/api/shopify/sync', { method: 'POST' });
      setSyncMsg(`Synced ${res.synced ?? '?'} products from Shopify`);
      await load();
    } catch {
      setSyncMsg('Sync failed — check Shopify credentials');
    } finally { setSyncing(false); }
  }, [load]);

  useEffect(() => { load(); }, [load]);

  const productTypes = [...new Set(fillRates.map(r => r.productType).filter(Boolean) as string[])].sort();

  const filtered = fillRates.filter(r => {
    if (search && !r.productTitle.toLowerCase().includes(search.toLowerCase())) return false;
    if (typeFilter && r.productType !== typeFilter) return false;
    if (showIssuesOnly && r.fillRate.overall >= 70) return false;
    return true;
  });

  const selectedProduct  = selectedId ? products.find(p => p.id === selectedId) ?? null : null;
  const selectedFillRate = selectedId ? fillRates.find(r => r.productId === selectedId) ?? null : null;

  if (loading) return <div className="py-20 text-center text-sm text-editorial-muted">Loading catalog…</div>;

  if (selectedId) {
    return <ProductDetail product={selectedProduct} fillRate={selectedFillRate} onBack={() => setSelectedId(null)} onRefresh={load} brand={brand} />;
  }

  return (
    <div>
      {/* ── Header ── */}
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 className="editorial-heading text-xl">Catalog</h2>
          <p className="text-sm text-editorial-muted mt-0.5">
            {fillRates.length} products across {productTypes.length} types
            {brand && <span className="text-rust font-medium"> · {brand}</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={syncNow} disabled={syncing}
            className="flex items-center gap-1.5 text-sm border border-cream-border text-editorial-text px-3 py-2 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
            {syncing ? <Loader2 size={13} className="animate-spin" /> : <DownloadCloud size={13} />}
            {syncing ? 'Syncing…' : 'Sync Shopify'}
          </button>
          <button className="flex items-center gap-1.5 text-sm bg-rust text-white px-3 py-2 rounded hover:bg-rust-dark transition-colors font-medium">
            <Plus size={14} /> Add
          </button>
        </div>
      </div>

      {syncMsg && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-cream-dark border border-cream-border rounded text-xs text-editorial-muted mb-4">
          {syncMsg}
          <button onClick={() => setSyncMsg(null)} className="ml-auto"><XCircle size={12} /></button>
        </div>
      )}

      {/* ── View toggle + filters ── */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {/* Products / Collections toggle */}
        <div className="flex border border-cream-border rounded overflow-hidden text-xs shrink-0">
          <button onClick={() => setCatalogView('products')}
            className={`px-3 py-2 transition-colors ${catalogView === 'products' ? 'bg-navy text-white' : 'text-editorial-muted hover:bg-cream-dark'}`}>
            Products
          </button>
          <button onClick={() => setCatalogView('collections')}
            className={`px-3 py-2 border-l border-cream-border transition-colors ${catalogView === 'collections' ? 'bg-navy text-white' : 'text-editorial-muted hover:bg-cream-dark'}`}>
            Collections
          </button>
        </div>

        {catalogView === 'products' && (
          <>
            <div className="flex items-center gap-1.5 flex-1 min-w-48 bg-cream border border-cream-border rounded px-3 py-2">
              <Search size={13} className="text-editorial-muted/50 shrink-0" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="product name, SKU, or handle…"
                className="text-sm outline-none flex-1 bg-transparent text-editorial-text placeholder:text-editorial-muted/40" />
            </div>
            <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
              className="text-xs border border-cream-border text-editorial-muted px-3 py-2 rounded bg-cream focus:outline-none">
              <option value="">Type</option>
              {productTypes.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button onClick={() => setShowIssuesOnly(v => !v)}
              className={`flex items-center gap-1 text-xs border px-3 py-2 rounded transition-colors ${showIssuesOnly ? 'bg-amber-50 border-amber-300 text-amber-700' : 'border-cream-border text-editorial-muted bg-cream hover:bg-cream-dark'}`}>
              <ChevronDown size={11} /> Issues only
            </button>
          </>
        )}

        <button onClick={load} className="p-2 text-editorial-muted hover:text-navy transition-colors ml-auto">
          <RefreshCw size={13} />
        </button>
      </div>

      {/* ── Content ── */}
      {catalogView === 'collections' ? (
        <CollectionsView brand={brand} />
      ) : (
        <div className="bg-white rounded border border-cream-border overflow-hidden">
          <div className="grid grid-cols-[1fr_120px_160px_80px_40px] gap-4 px-4 py-2.5 border-b border-cream-border bg-cream-dark">
            {['Product', 'Type', 'Fill rate', 'Pending', ''].map(h => (
              <span key={h} className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">{h}</span>
            ))}
          </div>

          <div className="divide-y divide-cream-border/60">
            {filtered.map(row => (
              <div key={row.productId}
                className="grid grid-cols-[1fr_120px_160px_80px_40px] gap-4 px-4 py-3 hover:bg-cream-dark/30 transition-colors cursor-pointer items-center"
                onClick={() => setSelectedId(row.productId)}>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-navy truncate">{row.productTitle}</p>
                  <p className="text-2xs text-editorial-muted/60">{row.status}</p>
                </div>
                <span className="text-xs text-editorial-muted bg-cream-dark px-2 py-1 rounded w-fit">{row.productType ?? '—'}</span>
                <FillBar pct={row.fillRate.overall} />
                <span className={`flex items-center gap-1 text-xs ${row.pendingApprovals > 0 ? 'text-amber-600 font-medium' : 'text-editorial-muted/30'}`}>
                  {row.pendingApprovals > 0 && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />}
                  {row.pendingApprovals > 0 ? row.pendingApprovals : '—'}
                </span>
                <ChevronRight size={14} className="text-editorial-muted/30 justify-self-center" />
              </div>
            ))}
          </div>

          <div className="px-4 py-3 border-t border-cream-border flex items-center justify-between bg-cream-dark">
            <span className="text-xs text-editorial-muted/60">{filtered.length} products</span>
            {filtered.length === 0 && <span className="text-xs text-editorial-muted/40">No products match filters</span>}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Collections view ─────────────────────────────────────────────────────────

function CollectionsView({ brand }: { brand: string }) {
  const [collections, setCollections] = useState<CatalogCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<CatalogCollection | null>(null);

  const load = useCallback(async () => {
    if (!brand) return;
    setLoading(true);
    try {
      const r = await wapi<CollectionsListResponse>(`/api/collections?brand=${encodeURIComponent(brand)}`);
      if (r.error) {
        setError(r.error);
        setCollections([]);
      } else {
        setError(null);
        setCollections(r.collections ?? []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load collections');
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="py-10 text-center text-sm text-editorial-muted">Loading collections…</div>;
  if (error) return <div className="py-10 text-center text-sm text-red-600">{error}</div>;

  return (
    <div className="bg-white rounded border border-cream-border overflow-hidden">
      <div className="grid gap-4 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
        style={{ gridTemplateColumns: '1fr 140px 70px 70px 1fr 60px' }}>
        <span>Collection</span>
        <span>Handle</span>
        <span>Type</span>
        <span>Products</span>
        <span>Condition</span>
        <span />
      </div>

      <div className="divide-y divide-cream-border/60">
        {collections.map(c => (
          <div key={c.id}
            className="grid gap-4 px-4 py-3 items-center hover:bg-cream-dark/30 transition-colors"
            style={{ gridTemplateColumns: '1fr 140px 70px 70px 1fr 60px' }}>
            <div className="min-w-0">
              <p className="text-sm font-medium text-navy">{c.title}</p>
            </div>
            <code className="text-xs font-mono text-editorial-muted/60 truncate">/{c.handle}</code>
            <span className={`text-xs px-2 py-0.5 rounded-full w-fit ${
              c.type === 'smart' ? 'bg-rust/8 text-rust' : 'bg-cream-dark text-editorial-muted border border-cream-border'
            }`}>
              {c.type}
            </span>
            <span className="text-xs text-editorial-muted">{c.productCount}</span>
            <span className="text-xs text-editorial-muted/50 font-mono truncate" title={c.condition ?? ''}>{c.condition ?? '—'}</span>
            <button onClick={() => setEditing(c)}
              className="text-xs border border-cream-border text-editorial-text px-2.5 py-1 rounded hover:bg-cream-dark transition-colors w-fit">
              Edit
            </button>
          </div>
        ))}
      </div>

      {collections.length === 0 && (
        <div className="px-4 py-10 text-center text-sm text-editorial-muted">No collections for this brand</div>
      )}

      {editing && (
        <CollectionEditModal
          collection={editing}
          brand={brand}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
    </div>
  );
}

// ─── FillBar ──────────────────────────────────────────────────────────────────

function FillBar({ pct }: { pct: number }) {
  const color = pct >= 70 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-red-400';
  return (
    <div className="flex items-center gap-2">
      <div className="w-20 h-1.5 bg-cream-dark rounded-full overflow-hidden border border-cream-border">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-editorial-muted font-medium w-8">{pct}%</span>
    </div>
  );
}

// ─── Product detail ───────────────────────────────────────────────────────────

type DetailTab = 'content' | 'metafields' | 'images' | 'variants' | 'collections' | 'activity';

const DETAIL_TABS: { id: DetailTab; label: string }[] = [
  { id: 'content',     label: 'Content'     },
  { id: 'metafields',  label: 'Metafields'  },
  { id: 'images',      label: 'Images'      },
  { id: 'variants',    label: 'Variants'    },
  { id: 'collections', label: 'Collections' },
  { id: 'activity',    label: 'Activity'    },
];

function ProductDetail({ product, fillRate, onBack, onRefresh, brand }: {
  product: Product | null;
  fillRate: FillRateEntry | null;
  onBack: () => void;
  onRefresh: () => void;
  brand: string;
}) {
  const [activeTab, setActiveTab] = useState<DetailTab>('content');
  const [assigningSpt, setAssigningSpt] = useState(false);
  const [detailMsg, setDetailMsg] = useState<string | null>(null);
  if (!product || !fillRate) return <div className="py-16 text-center text-editorial-muted text-sm">Product data unavailable</div>;

  const sptValue = product.sptCategory?.value;

  async function handleSuggestSpt() {
    setAssigningSpt(true);
    setDetailMsg(null);
    try {
      await wapi('/api/workflows/run', {
        method: 'POST',
        body: JSON.stringify({ trigger: 'product_updated', productId: product.id }),
      });
      setActiveTab('content');
      setDetailMsg('SPT suggestion refreshed. Review the inline SPT row or pending approvals.');
      onRefresh();
    } catch (e) {
      setDetailMsg(`SPT suggestion failed: ${e instanceof Error ? e.message : 'Unknown error'}`);
    } finally {
      setAssigningSpt(false);
    }
  }

  return (
    <div>
      {/* ── Breadcrumb + SPT ── */}
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-editorial-muted hover:text-navy transition-colors shrink-0">
          <ArrowLeft size={14} /> Back
        </button>
        <span className="text-editorial-muted/40">/</span>
        <nav className="text-sm text-editorial-muted flex items-center gap-1 min-w-0">
          <span className="shrink-0">{product.vendor}</span>
          <span className="mx-1 text-editorial-muted/40 shrink-0">›</span>
          <span className="shrink-0">{product.productType?.value ?? 'Unknown'}</span>
          <span className="mx-1 text-editorial-muted/40 shrink-0">›</span>
          <span className="text-navy font-medium truncate">{product.title.value}</span>
        </nav>
      </div>

      {/* SPT badge row */}
      <div className="flex items-center gap-2 mb-4">
        {sptValue ? (
          <span className="flex items-center gap-1 text-2xs bg-navy/8 text-navy border border-navy/15 px-2 py-0.5 rounded">
            <Tag size={9} /> SPT: {sptValue}
          </span>
        ) : (
          <button
            onClick={handleSuggestSpt}
            disabled={assigningSpt}
            className="flex items-center gap-1 text-2xs text-editorial-muted/50 border border-dashed border-cream-border px-2 py-0.5 rounded hover:text-navy hover:border-navy/30 transition-colors disabled:opacity-60"
          >
            {assigningSpt ? <Loader2 size={9} className="animate-spin" /> : <Plus size={9} />}
            {assigningSpt ? 'Suggesting SPT…' : 'Suggest SPT'}
          </button>
        )}
        <span className="text-2xs text-editorial-muted/40">Fill rate: <span className="font-medium text-editorial-muted">{fillRate.fillRate.overall}%</span></span>
      </div>
      {detailMsg && (
        <div className="mb-4 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-sm text-editorial-text flex items-center justify-between">
          <span>{detailMsg}</span>
          <button onClick={() => setDetailMsg(null)} className="text-editorial-muted hover:text-navy text-xs">×</button>
        </div>
      )}

      {/* ── Tab bar ── */}
      <div className="flex items-center gap-0 border-b border-cream-border mb-5">
        {DETAIL_TABS.map(({ id, label }) => (
          <button key={id} onClick={() => setActiveTab(id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors shrink-0 ${
              activeTab === id ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy hover:border-cream-border'
            }`}>
            {label}
          </button>
        ))}
      </div>

      {/* ── Tab content ── */}
      {activeTab === 'content'     && <ContentTab product={product} onRefresh={onRefresh} onViewHistory={() => setActiveTab('activity')} />}
      {activeTab === 'metafields'  && <MetafieldsTab product={product} onRefresh={onRefresh} />}
      {activeTab === 'images'      && <ImagesTab product={product} onRefresh={onRefresh} />}
      {activeTab === 'variants'    && <VariantsTab product={product} brand={brand} onRefresh={onRefresh} />}
      {activeTab === 'collections' && <CollectionsTab product={product} brand={brand} onRefresh={onRefresh} />}
      {activeTab === 'activity'    && <ActivityTab product={product} brand={brand} onRefresh={onRefresh} />}
    </div>
  );
}

// ─── Status icon ──────────────────────────────────────────────────────────────

function StatusIcon({ status }: { status: 'ok' | 'empty' | 'warn' | 'ocr' }) {
  if (status === 'ok')    return <CheckCircle2 size={14} className="text-emerald-500" />;
  if (status === 'empty') return <XCircle      size={14} className="text-editorial-muted/30" />;
  if (status === 'ocr')   return <AlertCircle  size={14} className="text-amber-400" />;
  return <AlertTriangle size={14} className="text-amber-500" />;
}

// ─── Content tab ──────────────────────────────────────────────────────────────

// Minimal shape of /api/approvals/queue item for inline use.
type PendingSuggestion = {
  id: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: string;
  suggestion: {
    entityId: string;
    field: string;
    proposedValue: unknown;
    rationale?: string;
    confidence: number;
    riskClass?: string;
  };
};

function ContentTab({ product, onRefresh, onViewHistory }: { product: Product; onRefresh: () => void; onViewHistory: () => void }) {
  const [regen, setRegen] = useState(false);
  const [pending, setPending] = useState<PendingSuggestion[]>([]);
  const [actingId, setActingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const rows = [
    { field: 'Title',           key: 'title',           value: product.title?.value,                                                   reviewed: product.title?.reviewed           },
    { field: 'Description',     key: 'descriptionHtml', value: product.descriptionHtml?.value?.replace(/<[^>]*>/g, ''),               reviewed: product.descriptionHtml?.reviewed },
    { field: 'SEO Title',       key: 'seoTitle',        value: product.seoTitle?.value,                                                reviewed: product.seoTitle?.reviewed        },
    { field: 'SEO Description', key: 'seoDescription',  value: product.seoDescription?.value,                                         reviewed: product.seoDescription?.reviewed  },
    { field: 'SPT Category',    key: 'sptCategory',     value: product.sptCategory?.value,                                             reviewed: product.sptCategory?.reviewed     },
  ];

  // Group pending suggestions by field for inline render
  const pendingByField: Record<string, PendingSuggestion> = {};
  for (const p of pending) {
    if (p.status === 'pending') pendingByField[p.suggestion.field] = p;
  }

  const reloadPending = useCallback(async () => {
    try {
      const res = await wapi<{ items?: PendingSuggestion[] } | PendingSuggestion[]>(
        `/api/approvals/queue?status=pending&entityId=${encodeURIComponent(product.id)}`
      );
      const items: PendingSuggestion[] = Array.isArray(res) ? res : (res.items ?? []);
      setPending(items);
    } catch (e) {
      console.warn('reloadPending failed:', e);
    }
  }, [product.id]);

  useEffect(() => { reloadPending(); }, [reloadPending]);

  async function handleRegen() {
    setRegen(true);
    setToast(null);
    try {
      const res = await wapi<{ autoApplied?: unknown[]; toQueue?: unknown[] }>('/api/run', {
        method: 'POST',
        body: JSON.stringify({
          scope: { type: 'byProduct', productIds: [product.id] },
          categories: ['content'],
          dryRun: false,
          minConfidenceForAutoApply: 85,
          actor: 'ui',
        }),
      });
      const auto = (res?.autoApplied?.length) ?? 0;
      const queued = (res?.toQueue?.length) ?? 0;
      setToast(`Regen complete: ${auto} auto-applied, ${queued} queued for review.`);
      onRefresh();
      await reloadPending();
    } catch (e) {
      setToast(`Regen failed: ${(e as Error).message}`);
    } finally { setRegen(false); }
  }

  async function handleApprove(queueId: string) {
    setActingId(queueId);
    try {
      await wapi('/api/approvals/apply-by-id', {
        method: 'POST',
        body: JSON.stringify({ queueId, actor: 'ui' }),
      });
      setToast('Suggestion applied.');
      onRefresh();
      await reloadPending();
    } catch (e) {
      setToast(`Approve failed: ${(e as Error).message}`);
    } finally { setActingId(null); }
  }

  async function handleReject(queueId: string) {
    setActingId(queueId);
    try {
      await wapi('/api/approvals/reject-by-id', {
        method: 'POST',
        body: JSON.stringify({ queueId, actor: 'ui' }),
      });
      setToast('Suggestion rejected.');
      await reloadPending();
    } catch (e) {
      setToast(`Reject failed: ${(e as Error).message}`);
    } finally { setActingId(null); }
  }

  function renderPendingValue(v: unknown): string {
    if (v == null) return '';
    if (typeof v === 'string') return v.replace(/<[^>]*>/g, '');
    try { return JSON.stringify(v); } catch { return String(v); }
  }

  return (
    <div>
      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        This is the product content review surface. Yellow cards are draft suggestions that still need a human approve or reject decision before they become trusted store content.
      </div>
      <div className="rounded border border-cream-border overflow-hidden bg-white">
        <div className="grid grid-cols-[160px_1fr_60px] gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border">
          {['Field', 'Value', 'Status'].map(h => (
            <span key={h} className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">{h}</span>
          ))}
        </div>
        {rows.map((r, i) => {
          const p = pendingByField[r.key];
          return (
            <div key={r.key} className={i < rows.length - 1 ? 'border-b border-cream-border/60' : ''}>
              <div className="grid grid-cols-[160px_1fr_60px] gap-3 px-4 py-3 items-center hover:bg-cream-dark/30 transition-colors">
                <span className="text-sm text-editorial-muted">{r.field}</span>
                <span className={`text-sm truncate ${r.value ? 'text-navy' : 'text-editorial-muted/40 italic'}`}>
                  {r.value || 'Not set'}
                </span>
                <StatusIcon status={p ? 'warn' : (r.value ? (r.reviewed ? 'ok' : 'warn') : 'empty')} />
              </div>
              {p && (
                <div className="mx-4 mb-3 rounded border border-yellow-300 bg-yellow-50 px-3 py-2.5">
                  <div className="flex items-start gap-2 text-xs text-yellow-900 mb-1.5">
                    <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
                    <div className="flex-1">
                      <div className="font-medium mb-0.5">Pending suggestion · confidence {Math.round(p.suggestion.confidence)}{p.suggestion.riskClass ? ` · risk ${p.suggestion.riskClass}` : ''}</div>
                      <div className="text-yellow-800 text-sm break-words">
                        {renderPendingValue(p.suggestion.proposedValue) || '(empty proposal)'}
                      </div>
                      {p.suggestion.rationale && (
                        <div className="text-yellow-700 text-2xs mt-1 italic">{p.suggestion.rationale}</div>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2 mt-2">
                    <button
                      onClick={() => handleApprove(p.id)}
                      disabled={actingId === p.id}
                      className="text-xs bg-green-600 text-white px-3 py-1.5 rounded hover:bg-green-700 disabled:opacity-60">
                      {actingId === p.id ? 'Applying…' : 'Approve & Apply'}
                    </button>
                    <button
                      onClick={() => handleReject(p.id)}
                      disabled={actingId === p.id}
                      className="text-xs border border-cream-border px-3 py-1.5 rounded hover:bg-cream-dark disabled:opacity-60">
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {toast && (
        <div className="mt-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-sm text-editorial-text flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="text-editorial-muted hover:text-navy text-xs">×</button>
        </div>
      )}
      <div className="flex gap-2 mt-4">
        <button onClick={handleRegen} disabled={regen}
          className="flex items-center gap-1.5 text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
          {regen ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          {regen ? 'Running…' : 'Regenerate Content'}
        </button>
        <button onClick={onViewHistory} className="text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors">
          View Change History
        </button>
      </div>
    </div>
  );
}

// ─── Metafields tab ───────────────────────────────────────────────────────────

type MetafieldRegistryRow = {
  namespace: string;
  key: string;
  owner: string;
  label?: string;
};

function MetafieldsTab({ product, onRefresh }: { product: Product; onRefresh: () => void }) {
  const [filling, setFilling]     = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [registryKeys, setRegistryKeys] = useState<Set<string>>(new Set());

  // Fetch the registry so we can render expected-but-empty rows alongside
  // the metafields actually present on this product. Without this, an
  // unfilled metafield is invisible — user can't tell why fill rate < 100%.
  useEffect(() => {
    let cancelled = false;
    wapi<{ rows: MetafieldRegistryRow[] }>('/api/metafields/registry')
      .then(res => {
        if (cancelled) return;
        const productOwnerKeys = (res.rows ?? [])
          .filter(r => r.owner === 'product')
          .map(r => `${r.namespace}.${r.key}`);
        setRegistryKeys(new Set(productOwnerKeys));
      })
      .catch(() => { /* fall back to product-only keys */ });
    return () => { cancelled = true; };
  }, []);

  // Union: registry-defined keys + keys actually present on the product.
  // Sort: present-and-non-empty first, then expected-but-empty, then any
  // unknown extras (e.g. shopify--discovery--*) last.
  const productKeys = new Set(Object.keys(product.metafields));
  const allKeys = Array.from(new Set<string>([...registryKeys, ...productKeys])).sort((a, b) => {
    const aFilled = product.metafields[a]?.value != null && product.metafields[a]?.value !== '';
    const bFilled = product.metafields[b]?.value != null && product.metafields[b]?.value !== '';
    if (aFilled !== bFilled) return aFilled ? -1 : 1;
    return a.localeCompare(b);
  });
  const keys = allKeys;

  async function handleFillEmpty() {
    setFilling(true); setActionMsg(null);
    try {
      await wapi('/api/run', {
        method: 'POST',
        body: JSON.stringify({
          scope: { type: 'byProduct', productIds: [product.id] },
          categories: ['data'],
          dryRun: false,
          minConfidenceForAutoApply: 85,
          actor: 'ui',
        }),
      });
      setActionMsg('Fill job queued — check Review for pending changes');
      onRefresh();
    } finally { setFilling(false); }
  }

  async function handleRerunAI() {
    setRerunning(true); setActionMsg(null);
    try {
      await wapi('/api/workflows/run', {
        method: 'POST',
        body: JSON.stringify({ trigger: 'product_updated', productId: product.id }),
      });
      setActionMsg('AI re-run triggered — check Review for pending changes');
      onRefresh();
    } finally { setRerunning(false); }
  }

  if (!keys.length) return <EmptyState msg="No metafields defined" />;

  return (
    <div>
      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        This is the structured field layer for the product. Filled rows already exist on the product. Empty rows are expected fields from the registry that automation, PDP content, or AI flows may still need.
      </div>
      <div className="rounded border border-cream-border overflow-hidden bg-white">
        <div className="grid grid-cols-[280px_1fr_60px] gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border">
          {['Field', 'Value', 'Status'].map(h => (
            <span key={h} className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">{h}</span>
          ))}
        </div>
        {keys.map((k, i) => {
          const mf = product.metafields[k];
          const hasValue = mf?.value != null && mf.value !== '';
          const fullVal = hasValue ? String(mf!.value) : '';
          return (
            <div key={k} className={`grid grid-cols-[280px_1fr_60px] gap-3 px-4 py-3 items-start hover:bg-cream-dark/30 transition-colors ${i < keys.length - 1 ? 'border-b border-cream-border/60' : ''}`}>
              <span className="text-xs font-mono text-editorial-muted break-all" title={k}>{k}</span>
              <span className={`text-sm break-words ${hasValue ? 'text-navy' : 'text-editorial-muted/40 italic'}`} title={fullVal}>
                {hasValue ? fullVal : '—'}
              </span>
              <StatusIcon status={hasValue ? 'ok' : 'empty'} />
            </div>
          );
        })}
      </div>
      {actionMsg && <p className="text-xs text-editorial-muted mt-2 px-1">{actionMsg}</p>}
      <div className="flex gap-2 mt-4">
        <button onClick={handleFillEmpty} disabled={filling || rerunning}
          className="flex items-center gap-1.5 text-sm bg-rust text-white px-4 py-2 rounded hover:bg-rust-dark transition-colors font-medium disabled:opacity-60">
          {filling && <Loader2 size={13} className="animate-spin" />}
          {filling ? 'Running…' : 'Fill Empty'}
        </button>
        <button onClick={handleRerunAI} disabled={filling || rerunning}
          className="flex items-center gap-1.5 text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
          {rerunning ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          {rerunning ? 'Running…' : 'Re-run AI'}
        </button>
      </div>
    </div>
  );
}

function StabilityBadge({ type }: { type: 'one-time' | 'periodic' }) {
  return (
    <span className="flex items-center gap-1 text-xs px-1.5 py-0.5 rounded w-fit bg-cream-dark text-editorial-muted border border-cream-border">
      {type === 'one-time' ? <Lock size={9} /> : <Periodic size={9} />}
      {type === 'one-time' ? 'One-time' : 'Periodic'}
    </span>
  );
}

// ─── Images tab ───────────────────────────────────────────────────────────────

function ImagesTab({ product, onRefresh }: { product: Product; onRefresh: () => void }) {
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [ocringId, setOcringId] = useState<string | null>(null);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<{ imageId: string; imageUrl: string; data: ClinicalExtraction } | null>(null);

  async function handleGenerate(imageId: string, forceRegenerateAlt = false) {
    setGeneratingId(imageId);
    try {
      await wapi('/api/workflows/run', {
        method: 'POST',
        body: JSON.stringify({ trigger: 'image_uploaded', productId: product.id, imageId, forceRegenerateAlt }),
      });
      setToast(forceRegenerateAlt ? 'Alt text regenerated.' : 'Alt text generated.');
      onRefresh();
    } catch (e) {
      setToast(`Image generation failed: ${e instanceof Error ? e.message : 'Unknown error'}`);
    } finally { setGeneratingId(null); }
  }

  async function handleOcr(imageId: string, imageUrl: string) {
    setOcringId(imageId);
    try {
      const result = await wapi<{ ok: true; data: ClinicalExtraction } | { ok: false; error: string }>('/api/ocr/clinical', {
        method: 'POST',
        body: JSON.stringify({
          imageUrl,
          productTitle: product.title.value,
          vendor: product.vendor,
        }),
      });
      if ('ok' in result && result.ok) {
        setOcrResult({ imageId, imageUrl, data: result.data });
        setToast('OCR extraction complete.');
      } else {
        setToast(`OCR failed: ${'error' in result ? result.error : 'Unknown error'}`);
      }
    } catch (e) {
      setToast(`OCR failed: ${e instanceof Error ? e.message : 'Unknown error'}`);
    } finally {
      setOcringId(null);
    }
  }

  // Bulk: generate alt text for every image on the product that doesn't
  // already have one. Hits the same workflow trigger per image so the same
  // pipeline (with the tightened "no scene description" prompt from
  // commit 5e3547d) runs for each.
  async function handleBulkGenerate() {
    const missing = product.images.filter(i => !i.altText?.value);
    if (!missing.length) {
      setToast('All images already have alt text. Use Regenerate per image to refresh.');
      return;
    }
    setBulkRunning(true);
    setToast(`Generating alt text for ${missing.length} image${missing.length !== 1 ? 's' : ''}…`);
    let ok = 0, failed = 0;
    for (const img of missing) {
      try {
        await wapi('/api/workflows/run', {
          method: 'POST',
          body: JSON.stringify({ trigger: 'image_uploaded', productId: product.id, imageId: img.id }),
        });
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setToast(`Generated alt text — ${ok} OK${failed ? `, ${failed} failed` : ''}.`);
    setBulkRunning(false);
    onRefresh();
  }

  if (!product.images.length) return <EmptyState msg="No images found" />;

  const missingCount = product.images.filter(i => !i.altText?.value).length;

  return (
    <div>
      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        Use image actions for two different jobs: refresh alt text for customer-facing accessibility, or extract packaging claims and ingredients from the artwork using OCR.
      </div>
      <div className="flex items-center gap-2 mb-3">
        <button
          onClick={handleBulkGenerate}
          disabled={bulkRunning || missingCount === 0}
          className="flex items-center gap-1.5 text-xs bg-rust text-white px-3 py-1.5 rounded hover:bg-rust-dark transition-colors disabled:opacity-50">
          {bulkRunning ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />}
          {bulkRunning ? 'Generating…' : `Generate alt text for ${missingCount} missing`}
        </button>
        {toast && (
          <span className="text-2xs text-editorial-muted">{toast}
            <button onClick={() => setToast(null)} className="ml-1.5 hover:text-navy">×</button>
          </span>
        )}
      </div>
    <div className="grid grid-cols-3 gap-4">
      {product.images.map(img => (
        <div key={img.id} className="bg-white rounded border border-cream-border overflow-hidden">
          <div className="aspect-square overflow-hidden bg-cream-dark">
            <img src={img.url} alt={img.altText?.value ?? ''} className="w-full h-full object-cover" />
          </div>
          <div className="p-3">
            <div className="flex items-start gap-2 mb-2">
              <StatusIcon status={img.altText?.value ? 'ok' : 'empty'} />
              <div className="min-w-0">
                {img.altText?.value
                  ? <p className="text-xs text-navy leading-relaxed line-clamp-2">{img.altText.value}</p>
                  : <p className="text-xs text-editorial-muted/50 italic">No alt text</p>}
                {img.imageType && (
                  <p className="mt-1 text-2xs text-editorial-muted/60 uppercase tracking-wider">{img.imageType}</p>
                )}
              </div>
            </div>
            {/* Regenerate always visible — not just when missing */}
            <div className="flex gap-1.5">
              <button onClick={() => handleGenerate(img.id, Boolean(img.altText?.value))} disabled={generatingId === img.id || ocringId === img.id}
                className="flex items-center gap-1 text-2xs bg-rust text-white px-2.5 py-1 rounded hover:bg-rust-dark transition-colors disabled:opacity-60">
                {generatingId === img.id ? <Loader2 size={10} className="animate-spin" /> : <Wand2 size={10} />}
                {generatingId === img.id ? 'Generating…' : img.altText?.value ? 'Refresh alt text' : 'Generate alt text'}
              </button>
              <button
                onClick={() => handleOcr(img.id, img.url)}
                disabled={ocringId === img.id || generatingId === img.id}
                className="text-2xs border border-cream-border text-editorial-muted px-2.5 py-1 rounded hover:bg-cream-dark transition-colors disabled:opacity-60"
              >
                {ocringId === img.id ? 'Extracting…' : 'Extract packaging text'}
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
    {ocrResult && (
      <OcrPreviewModal result={ocrResult} onClose={() => setOcrResult(null)} />
    )}
    </div>
  );
}

function OcrPreviewModal({
  result,
  onClose,
}: {
  result: { imageId: string; imageUrl: string; data: ClinicalExtraction };
  onClose: () => void;
}) {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'SPF', value: result.data.spf ?? '—' },
    { label: 'PA', value: result.data.pa ?? '—' },
    {
      label: 'Active ingredients',
      value: result.data.activeIngredients?.length
        ? result.data.activeIngredients.map((item) => item.percent ? `${item.name} (${item.percent})` : item.name).join(', ')
        : '—'
    },
    { label: 'Claims', value: result.data.claims?.length ? result.data.claims.join(', ') : '—' },
    { label: 'Certifications', value: result.data.certifications?.length ? result.data.certifications.join(', ') : '—' },
    { label: 'Warnings', value: result.data.warnings?.length ? result.data.warnings.join(', ') : '—' },
  ];

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded border border-cream-border shadow-xl max-w-2xl w-full p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="editorial-heading text-base">OCR Preview</h3>
          <button onClick={onClose} className="text-editorial-muted hover:text-navy"><XCircle size={16} /></button>
        </div>
        <div className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2 mb-4">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <span className="text-2xs font-semibold uppercase tracking-wider text-editorial-muted">{row.label}</span>
              <span className="text-sm text-navy break-words">{row.value}</span>
            </div>
          ))}
        </div>
        <label className="block text-2xs font-semibold uppercase tracking-wider text-editorial-muted mb-1">Raw text</label>
        <textarea
          readOnly
          value={result.data.rawText ?? ''}
          rows={8}
          className="w-full text-xs font-mono border border-cream-border rounded px-3 py-2 bg-cream resize-none"
        />
      </div>
    </div>
  );
}

// ─── Variants tab ─────────────────────────────────────────────────────────────

function VariantsTab({ product, brand, onRefresh }: { product: Product; brand: string; onRefresh: () => void }) {
  const [fixing, setFixing]       = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  async function handleFixTitles() {
    setFixing(true); setActionMsg(null);
    try {
      await wapi('/api/run', {
        method: 'POST',
        body: JSON.stringify({
          scope: { type: 'byProduct', productIds: [product.id] },
          categories: ['structure'],
          dryRun: false,
          minConfidenceForAutoApply: 85,
          actor: 'ui',
        }),
      });
      setActionMsg('Structure run queued — check Review for pending title changes');
      onRefresh();
    } finally { setFixing(false); }
  }

  if (!product.variants.length) return <EmptyState msg="No variants found" />;

  return (
    <div>
      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        This tab is for lightweight variant cleanup. Use <span className="font-semibold">Fix Titles</span> when placeholder names like <span className="font-mono">Default Title</span> should be replaced with size or pack information derived from the product data.
      </div>
      <div className="rounded border border-cream-border overflow-hidden bg-white">
        <div className="grid grid-cols-[1fr_1fr_80px_100px_80px] gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border">
          {['Variant', 'Title', 'Price', 'Inventory', 'Status'].map(h => (
            <span key={h} className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">{h}</span>
          ))}
        </div>
        <div className="divide-y divide-cream-border/60">
          {product.variants.map(v => (
            <div key={v.id} className="grid grid-cols-[1fr_1fr_80px_100px_80px] gap-3 px-4 py-3 items-center hover:bg-cream-dark/30 transition-colors">
              <span className="text-sm font-medium text-navy">{v.title}</span>
              <span className="text-sm text-editorial-muted truncate">
                {v.title === 'Default Title' ? 'Placeholder variant title detected' : v.title}
              </span>
              <span className="text-sm font-medium text-navy">{v.priceInr != null ? `₹${v.priceInr.toLocaleString('en-IN')}` : '—'}</span>
              <span className="text-sm text-editorial-text">{v.inventoryQuantity ?? '—'}</span>
              <span className={`text-xs font-medium px-2 py-1 rounded-full w-fit ${
                (v.inventoryQuantity ?? 0) > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-500'
              }`}>
                {(v.inventoryQuantity ?? 0) > 0 ? 'Active' : 'Out'}
              </span>
            </div>
          ))}
        </div>
      </div>
      {actionMsg && <p className="text-xs text-editorial-muted mt-2 px-1">{actionMsg}</p>}
      <div className="flex gap-2 mt-4">
        <button onClick={handleFixTitles} disabled={fixing}
          className="flex items-center gap-1.5 text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
          {fixing && <Loader2 size={13} className="animate-spin" />}
          {fixing ? 'Running…' : 'Fix Titles'}
        </button>
        <SyncInventoryButton brand={brand} onDone={onRefresh} />
      </div>
    </div>
  );
}

function SyncInventoryButton({ brand, onDone }: { brand: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function run() {
    if (!brand) return;
    setBusy(true); setMsg(null);
    try {
      const r = await wapi<{ synced?: number; message?: string }>(
        `/api/shopify/sync?brand=${encodeURIComponent(brand)}`,
        { method: 'POST' }
      );
      setMsg(r.message ?? `Refreshed ${r.synced ?? '?'} from Shopify`);
      onDone();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setBusy(false);
      setTimeout(() => setMsg(null), 4000);
    }
  }
  return (
    <div className="flex items-center gap-2">
      <button onClick={run} disabled={busy || !brand}
        className="flex items-center gap-1.5 text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
        {busy ? 'Refreshing…' : 'Refresh from Shopify'}
      </button>
      {msg && <span className="text-2xs text-editorial-muted/70">{msg}</span>}
    </div>
  );
}

// ─── Collections tab (product detail) ─────────────────────────────────────────

function CollectionsTab({ product, brand, onRefresh }: { product: Product; brand: string; onRefresh: () => void }) {
  const [allCollections, setAllCollections] = useState<CatalogCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [acting, setActing] = useState<string | null>(null);

  const loadCollections = useCallback(async () => {
    if (!brand) return;
    setLoading(true);
    try {
      const r = await wapi<CollectionsListResponse>(`/api/collections?brand=${encodeURIComponent(brand)}`);
      if (r.error) {
        setError(r.error);
        setAllCollections([]);
      } else {
        setError(null);
        setAllCollections(r.collections ?? []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load collections');
    } finally {
      setLoading(false);
    }
  }, [brand]);

  useEffect(() => { loadCollections(); }, [loadCollections]);

  // Product's current collection memberships (handles array on the product).
  const memberHandles = new Set(product.collections ?? []);
  const memberCollections = allCollections.filter(c => memberHandles.has(c.handle));
  const availableCollections = allCollections.filter(c => !memberHandles.has(c.handle));

  async function handleAdd(c: CatalogCollection) {
    setActing(c.id);
    try {
      await wapi('/api/shopify/collection/add-products', {
        method: 'POST',
        body: JSON.stringify({ brand, id: c.id, productIds: [product.id] }),
      });
      setPickerOpen(false);
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Add failed');
    } finally {
      setActing(null);
    }
  }

  async function handleRemove(c: CatalogCollection) {
    if (!confirm(`Remove this product from "${c.title}"?`)) return;
    setActing(c.id);
    try {
      await wapi('/api/shopify/collection/remove-products', {
        method: 'POST',
        body: JSON.stringify({ brand, id: c.id, productIds: [product.id] }),
      });
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Remove failed');
    } finally {
      setActing(null);
    }
  }

  if (loading) return <div className="py-8 text-center text-sm text-editorial-muted">Loading collections…</div>;

  return (
    <div>
      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        This tab manages collection membership only. It shows which collections already include this product and lets you manually add or remove it from existing store collections.
      </div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-editorial-muted">
          Collections this product belongs to
          {error && <span className="text-red-500 ml-2 text-xs">· {error}</span>}
        </p>
        <button onClick={() => setPickerOpen(p => !p)}
          className="text-xs border border-cream-border text-editorial-text px-3 py-1.5 rounded hover:bg-cream-dark transition-colors flex items-center gap-1.5">
          <Plus size={11} />
          {pickerOpen ? 'Cancel' : 'Add to Collection'}
        </button>
      </div>

      {pickerOpen && (
        <div className="bg-cream rounded border border-cream-border p-3 mb-3 max-h-64 overflow-auto">
          {availableCollections.length === 0 ? (
            <p className="text-xs text-editorial-muted/60 italic">Already in every collection.</p>
          ) : (
            <div className="space-y-1">
              {availableCollections.map(c => (
                <button key={c.id} onClick={() => handleAdd(c)} disabled={acting === c.id}
                  className="w-full text-left flex items-center gap-3 px-3 py-2 rounded hover:bg-white border border-transparent hover:border-cream-border transition-colors disabled:opacity-60">
                  <span className="text-sm font-medium text-navy flex-1 truncate">{c.title}</span>
                  <span className={`text-2xs px-1.5 py-0.5 rounded ${
                    c.type === 'smart' ? 'bg-rust/8 text-rust' : 'bg-cream-dark text-editorial-muted border border-cream-border'
                  }`}>{c.type}</span>
                  <span className="text-2xs text-editorial-muted/60">{c.productCount} products</span>
                  {acting === c.id ? <Loader2 size={11} className="animate-spin text-rust" /> : <Plus size={11} className="text-rust" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded border border-cream-border overflow-hidden">
        <div className="grid gap-4 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '1fr 140px 70px 70px 60px' }}>
          <span>Collection</span>
          <span>Handle</span>
          <span>Type</span>
          <span>Products</span>
          <span />
        </div>

        {memberCollections.map(c => (
          <div key={c.id}
            className={`grid gap-4 px-4 py-3 items-center border-b border-cream-border/60 last:border-0 hover:bg-cream-dark/30 transition-colors ${
              acting === c.id ? 'opacity-50' : ''
            }`}
            style={{ gridTemplateColumns: '1fr 140px 70px 70px 60px' }}>
            <p className="text-sm font-medium text-navy">{c.title}</p>
            <code className="text-xs font-mono text-editorial-muted/60">/{c.handle}</code>
            <span className={`text-xs px-2 py-0.5 rounded-full w-fit ${
              c.type === 'smart' ? 'bg-rust/8 text-rust' : 'bg-cream-dark text-editorial-muted border border-cream-border'
            }`}>
              {c.type}
            </span>
            <span className="text-xs text-editorial-muted">{c.productCount}</span>
            <button onClick={() => handleRemove(c)} disabled={acting === c.id}
              className="text-2xs text-red-500 hover:text-red-700 hover:underline disabled:opacity-50">
              {acting === c.id ? '…' : 'Remove'}
            </button>
          </div>
        ))}

        {memberCollections.length === 0 && (
          <div className="px-4 py-10 text-center text-sm text-editorial-muted">Not in any collections</div>
        )}
      </div>
    </div>
  );
}

// ─── Collection edit modal ────────────────────────────────────────────────────

function CollectionEditModal({
  collection, brand, onClose, onSaved,
}: {
  collection: CatalogCollection;
  brand: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(collection.title);
  const [descriptionHtml, setDescriptionHtml] = useState(collection.descriptionHtml ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setSaving(true); setErr(null);
    try {
      await wapi('/api/shopify/collection/update', {
        method: 'POST',
        body: JSON.stringify({
          brand,
          input: { id: collection.id, title, descriptionHtml },
        }),
      });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded border border-cream-border shadow-xl max-w-lg w-full p-5"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="editorial-heading text-base">Edit collection</h3>
          <button onClick={onClose} className="text-editorial-muted hover:text-navy"><XCircle size={16} /></button>
        </div>

        <p className="text-2xs text-editorial-muted/60 mb-3">
          /{collection.handle} · <span className="font-mono">{collection.id.split('/').pop()}</span>
          {collection.type === 'smart' && (
            <span className="ml-2 text-amber-600">Smart collection — rule edits not supported here</span>
          )}
        </p>

        <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Title</label>
        <input value={title} onChange={e => setTitle(e.target.value)}
          className="w-full text-sm border border-cream-border rounded px-3 py-2 mb-3 outline-none focus:border-navy bg-white" />

        <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Description (HTML)</label>
        <textarea value={descriptionHtml} onChange={e => setDescriptionHtml(e.target.value)} rows={5}
          className="w-full text-xs font-mono border border-cream-border rounded px-3 py-2 mb-3 outline-none focus:border-navy bg-white resize-none" />

        {err && <p className="text-xs text-red-600 mb-3">{err}</p>}

        <div className="flex gap-2 justify-end">
          <button onClick={onClose}
            className="text-xs border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors">
            Cancel
          </button>
          <button onClick={save} disabled={saving || !title.trim()}
            className="flex items-center gap-1.5 text-xs bg-rust text-white px-4 py-2 rounded hover:bg-rust-dark transition-colors disabled:opacity-50 font-semibold">
            {saving && <Loader2 size={11} className="animate-spin" />}
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Activity tab — per-product timeline + revert ────────────────────────────

interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  field?: string;
  status: string;
  message: string;
  timestamp: string;
  actor: string;
  shopifyApplied?: boolean;
  suggestion?: { proposedValue?: unknown; currentValue?: unknown };
}

interface RollbackSnapshot {
  id: string;
  createdAt: string;
  actor: string;
  entityType: string;
  entityId: string;
  field?: string;
  previousValue: unknown;
  queueId?: string;
  auditEntryId?: string;
}

const ACTION_LABEL: Record<string, string> = {
  workflow_run:        'Workflow run',
  approval_applied:    'Approved',
  approval_rejected:   'Rejected',
  suggestion_replaced: 'Suggestion replaced',
  shopify_sync:        'Shopify sync',
  manual_update:       'Manual update',
  webhook_received:    'Webhook',
  app_uninstalled:     'App uninstalled',
};

const ACTION_COLOR: Record<string, string> = {
  approval_applied:    'bg-emerald-50 text-emerald-700 border-emerald-200',
  approval_rejected:   'bg-red-50 text-red-600 border-red-200',
  suggestion_replaced: 'bg-amber-50 text-amber-700 border-amber-200',
  shopify_sync:        'bg-blue-50 text-blue-700 border-blue-200',
  webhook_received:    'bg-violet-50 text-violet-700 border-violet-200',
  workflow_run:        'bg-cream-dark text-editorial-muted border-cream-border',
  manual_update:       'bg-cream-dark text-editorial-muted border-cream-border',
  app_uninstalled:     'bg-red-50 text-red-600 border-red-200',
};

function fmtPreview(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string') return v.length > 80 ? v.slice(0, 80) + '…' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try { const s = JSON.stringify(v); return s.length > 80 ? s.slice(0, 80) + '…' : s; } catch { return '—'; }
}

type ActivityFilter = 'all' | 'shopify' | 'approved' | 'rejected' | 'failed';

function bucketForTimestamp(ts: string): { key: string; label: string; order: number } {
  const d = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startOfToday) return { key: 'today', label: 'Today', order: 0 };
  if (t >= startOfToday - 86400000) return { key: 'yesterday', label: 'Yesterday', order: 1 };
  if (t >= startOfToday - 7 * 86400000) return { key: 'week', label: 'Earlier this week', order: 2 };
  if (t >= startOfToday - 30 * 86400000) return { key: 'month', label: 'Earlier this month', order: 3 };
  return { key: 'older', label: 'Older', order: 4 };
}

type ActivityFieldType = 'all' | 'title' | 'description' | 'seo' | 'metafield' | 'image' | 'variant';

function categoriseField(e: AuditEntry): ActivityFieldType {
  const f = (e.field ?? '').toLowerCase();
  if (e.entityType === 'image' || f === 'alttext') return 'image';
  if (e.entityType === 'variant' || f.startsWith('variant:')) return 'variant';
  if (f === 'title') return 'title';
  if (f === 'descriptionhtml' || f === 'description') return 'description';
  if (f === 'seotitle' || f === 'seodescription' || f.startsWith('global.title_tag') || f.startsWith('global.description_tag')) return 'seo';
  if (f.includes('.')) return 'metafield'; // custom.x, shopify.x, etc.
  return 'metafield';
}

function ActivityTab({ product, brand, onRefresh }: { product: Product; brand: string; onRefresh: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [rollbacks, setRollbacks] = useState<RollbackSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [typeFilter, setTypeFilter] = useState<ActivityFieldType>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkReverting, setBulkReverting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Pull product-level audit + image-level audit (so image alt approvals
      // show up in the product's timeline too).
      const imageIds = product.images.map(i => i.id);
      const auditResponses = await Promise.all([
        wapi<{ entries: AuditEntry[] }>(`/api/audit-log?entityId=${encodeURIComponent(product.id)}&limit=200`),
        ...imageIds.map(id =>
          wapi<{ entries: AuditEntry[] }>(`/api/audit-log?entityId=${encodeURIComponent(id)}&limit=50`).catch(() => ({ entries: [] }))
        ),
      ]);
      const allEntries = auditResponses.flatMap(r => r.entries ?? [])
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      const rb = await wapi<RollbackSnapshot[]>(`/api/rollbacks?entityId=${encodeURIComponent(product.id)}`);
      setEntries(allEntries);
      setRollbacks(Array.isArray(rb) ? rb : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load activity');
    } finally {
      setLoading(false);
    }
  }, [product.id, product.images]);

  useEffect(() => { load(); }, [load]);

  // Index rollback snapshots by auditEntryId for quick lookup
  const rollbackByAuditId = new Map(rollbacks.filter(r => r.auditEntryId).map(r => [r.auditEntryId!, r]));

  async function revert(rb: RollbackSnapshot) {
    if (!confirm(`Revert "${rb.field ?? 'change'}" back to the previous value?\n\n${fmtPreview(rb.previousValue)}`)) return;
    setActing(rb.id);
    try {
      await wapi('/api/approvals/rollback', {
        method: 'POST',
        body: JSON.stringify({ rollbackId: rb.id, brand, actor: 'ui' }),
      });
      await load();
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Revert failed');
    } finally {
      setActing(null);
    }
  }

  if (loading) return <div className="py-8 text-center text-sm text-editorial-muted">Loading activity…</div>;

  // Apply filter chips + type filter + date range
  const fromMs = dateFrom ? new Date(dateFrom + 'T00:00:00').getTime() : null;
  const toMs = dateTo ? new Date(dateTo + 'T23:59:59').getTime() : null;
  const filtered = entries.filter(e => {
    // Status chip
    if (filter === 'shopify' && !e.shopifyApplied) return false;
    if (filter === 'approved' && !(e.action === 'suggestion_approved' || e.action === 'suggestion_applied')) return false;
    if (filter === 'rejected' && e.action !== 'suggestion_rejected') return false;
    if (filter === 'failed' && !(e.status === 'failure' || (e.action === 'suggestion_applied' && !e.shopifyApplied))) return false;
    // Type filter
    if (typeFilter !== 'all' && categoriseField(e) !== typeFilter) return false;
    // Date range
    const t = new Date(e.timestamp).getTime();
    if (fromMs != null && t < fromMs) return false;
    if (toMs != null && t > toMs) return false;
    return true;
  });

  // Multiselect bulk revert: only over rows that have a rollback snapshot
  const selectableRevertable = filtered.filter(e => rollbackByAuditId.has(e.id));
  const allSelectableSelected = selectableRevertable.length > 0 && selectableRevertable.every(e => selected.has(e.id));

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleSelectAll() {
    if (allSelectableSelected) setSelected(new Set());
    else setSelected(new Set(selectableRevertable.map(e => e.id)));
  }

  async function bulkRevert() {
    const ids = [...selected];
    if (!ids.length) return;
    if (!confirm(`Revert ${ids.length} change${ids.length !== 1 ? 's' : ''} back to previous values?`)) return;
    setBulkReverting(true);
    try {
      for (const id of ids) {
        const rb = rollbackByAuditId.get(id);
        if (!rb) continue;
        try {
          await wapi('/api/approvals/rollback', {
            method: 'POST',
            body: JSON.stringify({ rollbackId: rb.id, brand, actor: 'ui' }),
          });
        } catch (e) {
          console.error('bulk revert failed for', id, e);
        }
      }
      setSelected(new Set());
      await load();
      onRefresh();
    } finally { setBulkReverting(false); }
  }

  // Group filtered entries by date bucket. Order preserved within each bucket
  // (already sorted desc by load).
  const groups: Record<string, { label: string; order: number; rows: AuditEntry[] }> = {};
  for (const e of filtered) {
    const b = bucketForTimestamp(e.timestamp);
    if (!groups[b.key]) groups[b.key] = { label: b.label, order: b.order, rows: [] };
    groups[b.key].rows.push(e);
  }
  const orderedGroups = Object.entries(groups).sort((a, b) => a[1].order - b[1].order);

  const filterChips: Array<{ id: ActivityFilter; label: string; count: number }> = [
    { id: 'all',      label: 'All',           count: entries.length },
    { id: 'shopify',  label: 'Applied to Shopify', count: entries.filter(e => !!e.shopifyApplied).length },
    { id: 'approved', label: 'Approved',      count: entries.filter(e => e.action === 'suggestion_approved' || e.action === 'suggestion_applied').length },
    { id: 'rejected', label: 'Rejected',      count: entries.filter(e => e.action === 'suggestion_rejected').length },
    { id: 'failed',   label: 'Failed',        count: entries.filter(e => e.status === 'failure' || (e.action === 'suggestion_applied' && !e.shopifyApplied)).length },
  ];

  return (
    <div>
      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        Activity is the operational history for this product. Use it to see what automation changed, what was approved or rejected, and which applied changes can still be reverted safely.
      </div>
      <div className="flex items-baseline justify-between mb-3">
        <p className="text-sm text-editorial-muted">
          {entries.length} event{entries.length !== 1 ? 's' : ''} on this product. Reverts are available for changes that were applied to Shopify and have a stored rollback snapshot.
        </p>
        <button onClick={load}
          className="text-xs flex items-center gap-1.5 text-editorial-muted hover:text-navy">
          <RefreshCw size={11} /> Refresh
        </button>
      </div>

      {/* Filter chips + type dropdown + bulk-revert */}
      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        {filterChips.map(c => (
          <button key={c.id}
            onClick={() => setFilter(c.id)}
            className={`text-xs px-3 py-1 rounded-full border transition-colors ${
              filter === c.id
                ? 'bg-rust text-white border-rust'
                : 'bg-white text-editorial-muted border-cream-border hover:border-navy/40 hover:text-navy'
            }`}>
            {c.label} <span className={filter === c.id ? 'text-white/70' : 'text-editorial-muted/60'}>({c.count})</span>
          </button>
        ))}
        <div className="ml-2 flex items-center gap-1.5">
          <label className="text-2xs uppercase tracking-wider text-editorial-muted">Type</label>
          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value as ActivityFieldType)}
            className="text-xs border border-cream-border rounded px-2 py-1 bg-white text-navy">
            <option value="all">All</option>
            <option value="title">Title</option>
            <option value="description">Description</option>
            <option value="seo">SEO meta</option>
            <option value="metafield">Metafield</option>
            <option value="image">Image</option>
            <option value="variant">Variant</option>
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="text-2xs uppercase tracking-wider text-editorial-muted">From</label>
          <input
            type="date"
            value={dateFrom}
            onChange={e => setDateFrom(e.target.value)}
            className="text-xs border border-cream-border rounded px-2 py-1 bg-white text-navy"
          />
          <label className="text-2xs uppercase tracking-wider text-editorial-muted">To</label>
          <input
            type="date"
            value={dateTo}
            onChange={e => setDateTo(e.target.value)}
            className="text-xs border border-cream-border rounded px-2 py-1 bg-white text-navy"
          />
          {(dateFrom || dateTo || typeFilter !== 'all' || filter !== 'all') && (
            <button
              onClick={() => { setDateFrom(''); setDateTo(''); setTypeFilter('all'); setFilter('all'); }}
              className="text-2xs text-editorial-muted hover:text-rust underline">
              Clear
            </button>
          )}
        </div>
        {selected.size > 0 && (
          <button
            onClick={bulkRevert}
            disabled={bulkReverting}
            className="ml-auto text-xs flex items-center gap-1 bg-rust text-white px-3 py-1 rounded hover:bg-rust-dark disabled:opacity-60">
            {bulkReverting ? <Loader2 size={11} className="animate-spin" /> : <ArrowLeft size={11} />}
            Revert {selected.size} selected
          </button>
        )}
      </div>

      {selectableRevertable.length > 0 && (
        <div className="flex items-center gap-2 mb-2 px-1">
          <input
            type="checkbox"
            checked={allSelectableSelected}
            onChange={toggleSelectAll}
            className="cursor-pointer"
          />
          <span className="text-2xs text-editorial-muted">
            Select all revertable ({selectableRevertable.length})
          </span>
        </div>
      )}

      {error && (
        <div className="mb-3 px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-700 flex items-center gap-2">
          <AlertCircle size={12} /> {error}
          <button onClick={() => setError(null)} className="ml-auto"><XCircle size={12} /></button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white rounded border border-cream-border px-6 py-12 text-center">
          <p className="text-sm text-editorial-muted">
            {entries.length === 0
              ? 'No activity recorded yet for this product.'
              : `No events match the "${filterChips.find(c => c.id === filter)?.label}" filter.`}
          </p>
        </div>
      ) : (
        orderedGroups.map(([key, group]) => (
          <div key={key} className="mb-4">
            <div className="flex items-center gap-2 mb-1.5 sticky top-0 bg-cream py-1 z-10">
              <span className="text-xs font-semibold uppercase tracking-wider text-editorial-muted">
                {group.label}
              </span>
              <span className="text-2xs text-editorial-muted/60">({group.rows.length})</span>
              <div className="flex-1 h-px bg-cream-border" />
            </div>
            <div className="bg-white rounded border border-cream-border overflow-hidden">
              <div className="grid grid-cols-[36px_110px_110px_160px_1fr_80px_90px] gap-3 px-3 py-2 bg-cream-dark border-b border-cream-border text-2xs font-semibold uppercase tracking-wider text-editorial-muted">
                <span></span>
                <span>Date</span>
                <span>Status</span>
                <span>Field</span>
                <span>Change</span>
                <span>By</span>
                <span>Action</span>
              </div>
              <div className="divide-y divide-cream-border/60">
                {group.rows.map(e => {
              const rb = rollbackByAuditId.get(e.id);
              const isImage = e.entityType === 'image';
              return (
                <div key={e.id}
                  className={`grid grid-cols-[36px_110px_110px_160px_1fr_80px_90px] gap-3 px-3 py-2.5 items-start hover:bg-cream-dark/20 transition-colors ${acting === rb?.id ? 'opacity-50' : ''}`}>
                  {/* Checkbox or spacer */}
                  {rb ? (
                    <input
                      type="checkbox"
                      checked={selected.has(e.id)}
                      onChange={() => toggleSelect(e.id)}
                      className="mt-0.5 cursor-pointer"
                    />
                  ) : (
                    <span />
                  )}

                  {/* Date */}
                  <div className="text-2xs text-editorial-muted/70 pt-0.5 font-mono">
                    {new Date(e.timestamp).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </div>

                  {/* Status */}
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className={`text-2xs px-1.5 py-0.5 rounded border font-medium ${ACTION_COLOR[e.action] ?? 'bg-cream-dark text-editorial-muted border-cream-border'}`}>
                      {ACTION_LABEL[e.action] ?? e.action}
                    </span>
                    {e.shopifyApplied && (
                      <span className="text-2xs text-emerald-600 flex items-center gap-0.5">
                        <CheckCircle2 size={9} /> Shopify
                      </span>
                    )}
                  </div>

                  {/* Field */}
                  <div className="min-w-0">
                    {e.field ? (
                      <code className="text-2xs font-mono text-navy bg-cream-dark border border-cream-border px-1.5 py-0.5 rounded inline-block max-w-full truncate" title={e.field}>
                        {e.field}
                      </code>
                    ) : (
                      <span className="text-2xs text-editorial-muted/40">—</span>
                    )}
                    {isImage && (
                      <span className="block text-2xs text-editorial-muted/50 italic mt-0.5">(image)</span>
                    )}
                  </div>

                  {/* Change (message + proposed value) */}
                  <div className="min-w-0">
                    <p className="text-xs text-editorial-text/85 leading-relaxed line-clamp-2" title={e.message}>{e.message}</p>
                    {e.suggestion?.proposedValue !== undefined && (
                      <p className="text-2xs text-editorial-muted/60 italic mt-0.5 truncate" title={fmtPreview(e.suggestion.proposedValue)}>
                        → {fmtPreview(e.suggestion.proposedValue)}
                      </p>
                    )}
                  </div>

                  {/* Actor (By) */}
                  <div className="text-2xs text-editorial-muted/70 pt-0.5 truncate" title={e.actor}>
                    {e.actor}
                  </div>

                  {/* Revert action */}
                  <div>
                    {rb && (
                      <button onClick={() => revert(rb)} disabled={acting === rb.id}
                        className="flex items-center gap-1 text-xs text-editorial-muted hover:text-rust border border-cream-border hover:border-rust/40 px-2 py-1 rounded transition-colors disabled:opacity-50">
                        {acting === rb.id
                          ? <Loader2 size={11} className="animate-spin" />
                          : <ArrowLeft size={11} />}
                        Revert
                      </button>
                    )}
                  </div>
                </div>
              );
              })}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

// ─── Shared ───────────────────────────────────────────────────────────────────

function EmptyState({ msg }: { msg: string }) {
  return <div className="border border-cream-border rounded py-12 text-center text-editorial-muted text-sm bg-cream">{msg}</div>;
}

// Suppress unused import warnings for icons included for clarity
void ImageIcon; void FileText; void Layers;
