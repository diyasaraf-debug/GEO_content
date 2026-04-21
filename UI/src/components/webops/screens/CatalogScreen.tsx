import { useState, useEffect, useCallback } from 'react';
import {
  Search, ChevronRight, ChevronDown, RefreshCw,
  ArrowLeft, CheckCircle2, XCircle, AlertCircle, AlertTriangle,
  ImageIcon, FileText, Lock, RefreshCw as Periodic, Wand2, Plus,
  Loader2, DownloadCloud, Layers, Tag,
} from 'lucide-react';
import { wapi, type FillRateEntry, type Product } from '../webops-api';

// ─── Mock collections ─────────────────────────────────────────────────────────

interface CatalogCollection {
  id: string;
  name: string;
  handle: string;
  type: 'smart' | 'manual';
  productCount: number;
  brand: string;     // 'all' = cross-brand
  condition?: string;
}

const MOCK_ALL_COLLECTIONS: CatalogCollection[] = [
  { id: 'col-1',  name: 'Best Sellers',       handle: 'best-sellers',      type: 'smart',  productCount: 42, brand: 'all',           condition: 'tag = best-seller'          },
  { id: 'col-2',  name: 'Sunscreen',           handle: 'sunscreen',         type: 'manual', productCount: 18, brand: 'all'                                                     },
  { id: 'col-3',  name: 'Serums',              handle: 'serums',            type: 'manual', productCount: 24, brand: 'all'                                                     },
  { id: 'col-4',  name: 'New Arrivals',        handle: 'new-arrivals',      type: 'smart',  productCount: 15, brand: 'all',           condition: 'created_at > 30 days ago'   },
  { id: 'col-5',  name: 'Vitamin C Range',     handle: 'vitamin-c-range',   type: 'smart',  productCount: 12, brand: 'Mamaearth',     condition: "tag = vitamin-c"            },
  { id: 'col-6',  name: 'Onion Range',         handle: 'onion-range',       type: 'smart',  productCount: 8,  brand: 'Mamaearth',     condition: "tag = onion"                },
  { id: 'col-7',  name: 'Derma Actives',       handle: 'derma-actives',     type: 'manual', productCount: 20, brand: 'The Derma Co.'                                           },
  { id: 'col-8',  name: 'Niacinamide Range',   handle: 'niacinamide-range', type: 'smart',  productCount: 9,  brand: 'The Derma Co.', condition: "tag = niacinamide"          },
  { id: 'col-9',  name: 'Glow Collection',     handle: 'glow-collection',   type: 'smart',  productCount: 9,  brand: 'Aqualogica',    condition: "tag = glow"                 },
  { id: 'col-10', name: 'Hydrate Collection',  handle: 'hydrate',           type: 'smart',  productCount: 6,  brand: 'Aqualogica',    condition: "tag = hydrate"              },
  { id: 'col-11', name: 'Barrier Repair',      handle: 'barrier-repair',    type: 'smart',  productCount: 8,  brand: "Dr. Sheth's",   condition: "tag = barrier"              },
  { id: 'col-12', name: 'Cica Range',          handle: 'cica-range',        type: 'smart',  productCount: 5,  brand: "Dr. Sheth's",   condition: "tag = cica"                 },
];

// Mock collections for a specific product
const MOCK_PRODUCT_COLLECTIONS: CatalogCollection[] = [
  MOCK_ALL_COLLECTIONS[0],  // Best Sellers
  MOCK_ALL_COLLECTIONS[1],  // Sunscreen
  MOCK_ALL_COLLECTIONS[3],  // New Arrivals
];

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
  const collections = MOCK_ALL_COLLECTIONS.filter(
    c => !brand || c.brand === 'all' || c.brand === brand
  );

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
              <p className="text-sm font-medium text-navy">{c.name}</p>
              {c.brand !== 'all' && <p className="text-2xs text-editorial-muted/60">{c.brand}</p>}
            </div>
            <code className="text-xs font-mono text-editorial-muted/60 truncate">/{c.handle}</code>
            <span className={`text-xs px-2 py-0.5 rounded-full w-fit ${
              c.type === 'smart' ? 'bg-rust/8 text-rust' : 'bg-cream-dark text-editorial-muted border border-cream-border'
            }`}>
              {c.type}
            </span>
            <span className="text-xs text-editorial-muted">{c.productCount}</span>
            <span className="text-xs text-editorial-muted/50 font-mono truncate">{c.condition ?? '—'}</span>
            <button disabled className="text-xs border border-cream-border text-editorial-muted/30 px-2.5 py-1 rounded cursor-not-allowed w-fit">
              Edit
            </button>
          </div>
        ))}
      </div>

      {collections.length === 0 && (
        <div className="px-4 py-10 text-center text-sm text-editorial-muted">No collections for this brand</div>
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

type DetailTab = 'content' | 'metafields' | 'images' | 'variants' | 'collections';

const DETAIL_TABS: { id: DetailTab; label: string }[] = [
  { id: 'content',     label: 'Content'     },
  { id: 'metafields',  label: 'Metafields'  },
  { id: 'images',      label: 'Images'      },
  { id: 'variants',    label: 'Variants'    },
  { id: 'collections', label: 'Collections' },
];

function ProductDetail({ product, fillRate, onBack, onRefresh, brand }: {
  product: Product | null;
  fillRate: FillRateEntry | null;
  onBack: () => void;
  onRefresh: () => void;
  brand: string;
}) {
  const [activeTab, setActiveTab] = useState<DetailTab>('content');
  if (!product || !fillRate) return <div className="py-16 text-center text-editorial-muted text-sm">Product data unavailable</div>;

  const sptValue = product.sptCategory?.value;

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
          <button className="flex items-center gap-1 text-2xs text-editorial-muted/50 border border-dashed border-cream-border px-2 py-0.5 rounded hover:text-navy hover:border-navy/30 transition-colors">
            <Plus size={9} /> Assign SPT
          </button>
        )}
        <span className="text-2xs text-editorial-muted/40">Fill rate: <span className="font-medium text-editorial-muted">{fillRate.fillRate.overall}%</span></span>
      </div>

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
      {activeTab === 'content'     && <ContentTab product={product} onRefresh={onRefresh} />}
      {activeTab === 'metafields'  && <MetafieldsTab product={product} onRefresh={onRefresh} />}
      {activeTab === 'images'      && <ImagesTab product={product} onRefresh={onRefresh} />}
      {activeTab === 'variants'    && <VariantsTab product={product} onRefresh={onRefresh} />}
      {activeTab === 'collections' && <CollectionsTab product={product} />}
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

function ContentTab({ product, onRefresh }: { product: Product; onRefresh: () => void }) {
  const [regen, setRegen] = useState(false);
  const rows = [
    { field: 'Title',           key: 'title',           value: product.title?.value,                                                   reviewed: product.title?.reviewed           },
    { field: 'Description',     key: 'descriptionHtml', value: product.descriptionHtml?.value?.replace(/<[^>]*>/g, ''),               reviewed: product.descriptionHtml?.reviewed },
    { field: 'SEO Title',       key: 'seoTitle',        value: product.seoTitle?.value,                                                reviewed: product.seoTitle?.reviewed        },
    { field: 'SEO Description', key: 'seoDescription',  value: product.seoDescription?.value,                                         reviewed: product.seoDescription?.reviewed  },
  ];

  async function handleRegen() {
    setRegen(true);
    try {
      await wapi('/api/run', {
        method: 'POST',
        body: JSON.stringify({
          scope: { type: 'byProduct', productIds: [product.id] },
          categories: ['content'],
          dryRun: false,
          minConfidenceForAutoApply: 85,
          actor: 'ui',
        }),
      });
      onRefresh();
    } finally { setRegen(false); }
  }

  return (
    <div>
      <div className="rounded border border-cream-border overflow-hidden bg-white">
        <div className="grid grid-cols-[160px_1fr_60px] gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border">
          {['Field', 'Value', 'Status'].map(h => (
            <span key={h} className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">{h}</span>
          ))}
        </div>
        {rows.map((r, i) => (
          <div key={r.key} className={`grid grid-cols-[160px_1fr_60px] gap-3 px-4 py-3 items-center hover:bg-cream-dark/30 transition-colors ${i < rows.length - 1 ? 'border-b border-cream-border/60' : ''}`}>
            <span className="text-sm text-editorial-muted">{r.field}</span>
            <span className={`text-sm truncate ${r.value ? 'text-navy' : 'text-editorial-muted/40 italic'}`}>
              {r.value || 'Not set'}
            </span>
            <StatusIcon status={r.value ? (r.reviewed ? 'ok' : 'warn') : 'empty'} />
          </div>
        ))}
      </div>
      <div className="flex gap-2 mt-4">
        <button onClick={handleRegen} disabled={regen}
          className="flex items-center gap-1.5 text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
          {regen ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
          {regen ? 'Running…' : 'Regenerate Content'}
        </button>
        <button className="text-sm border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors">
          View Change History
        </button>
      </div>
    </div>
  );
}

// ─── Metafields tab ───────────────────────────────────────────────────────────

function MetafieldsTab({ product, onRefresh }: { product: Product; onRefresh: () => void }) {
  const [filling, setFilling]     = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const keys = Object.keys(product.metafields);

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
      <div className="rounded border border-cream-border overflow-hidden bg-white">
        <div className="grid grid-cols-[180px_1fr_90px_60px] gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border">
          {['Field', 'Value', 'Stability', 'Status'].map(h => (
            <span key={h} className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">{h}</span>
          ))}
        </div>
        {keys.map((k, i) => {
          const mf = product.metafields[k];
          const hasValue = mf?.value != null && mf.value !== '';
          return (
            <div key={k} className={`grid grid-cols-[180px_1fr_90px_60px] gap-3 px-4 py-3 items-center hover:bg-cream-dark/30 transition-colors ${i < keys.length - 1 ? 'border-b border-cream-border/60' : ''}`}>
              <span className="text-xs font-mono text-editorial-muted truncate">{k}</span>
              <span className={`text-sm truncate ${hasValue ? 'text-navy' : 'text-editorial-muted/40 italic'}`}>
                {hasValue ? String(mf!.value).slice(0, 80) : '—'}
              </span>
              <StabilityBadge type="periodic" />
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

  async function handleGenerate(imageId: string) {
    setGeneratingId(imageId);
    try {
      await wapi('/api/workflows/run', {
        method: 'POST',
        body: JSON.stringify({ trigger: 'image_uploaded', productId: product.id }),
      });
      onRefresh();
    } finally { setGeneratingId(null); }
  }

  if (!product.images.length) return <EmptyState msg="No images found" />;

  return (
    <div className="grid grid-cols-3 gap-4">
      {product.images.map(img => (
        <div key={img.id} className="bg-white rounded border border-cream-border overflow-hidden">
          <div className="aspect-square overflow-hidden bg-cream-dark">
            <img src={img.url} alt={img.altText?.value ?? ''} className="w-full h-full object-cover" />
          </div>
          <div className="p-3">
            <div className="flex items-start gap-2 mb-2">
              <StatusIcon status={img.altText?.value ? 'ok' : 'empty'} />
              {img.altText?.value
                ? <p className="text-xs text-navy leading-relaxed line-clamp-2">{img.altText.value}</p>
                : <p className="text-xs text-editorial-muted/50 italic">No alt text</p>}
            </div>
            {/* Regenerate always visible — not just when missing */}
            <div className="flex gap-1.5">
              <button onClick={() => handleGenerate(img.id)} disabled={generatingId === img.id}
                className="flex items-center gap-1 text-xs bg-rust text-white px-2.5 py-1 rounded hover:bg-rust-dark transition-colors disabled:opacity-60">
                {generatingId === img.id ? <Loader2 size={10} className="animate-spin" /> : <Wand2 size={10} />}
                {generatingId === img.id ? 'Generating…' : img.altText?.value ? 'Regenerate' : 'Generate'}
              </button>
              <button className="text-xs border border-cream-border text-editorial-muted px-2.5 py-1 rounded hover:bg-cream-dark transition-colors">
                Flag OCR
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Variants tab ─────────────────────────────────────────────────────────────

function VariantsTab({ product, onRefresh }: { product: Product; onRefresh: () => void }) {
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
              <span className="text-sm text-editorial-muted truncate">{v.title}</span>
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
        <button className="text-sm border border-cream-border text-editorial-muted/50 px-4 py-2 rounded cursor-not-allowed" disabled>
          Sync Inventory
        </button>
      </div>
    </div>
  );
}

// ─── Collections tab (product detail) ─────────────────────────────────────────

function CollectionsTab({ product }: { product: Product }) {
  // In real usage this would be fetched from /api/products/:id/collections
  const collections = MOCK_PRODUCT_COLLECTIONS;
  void product;

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-editorial-muted">Collections this product belongs to</p>
        <button disabled className="text-xs border border-cream-border text-editorial-muted/40 px-3 py-1.5 rounded cursor-not-allowed">
          + Add to Collection
        </button>
      </div>

      <div className="bg-white rounded border border-cream-border overflow-hidden">
        <div className="grid gap-4 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '1fr 140px 70px 70px 60px' }}>
          <span>Collection</span>
          <span>Handle</span>
          <span>Type</span>
          <span>Products</span>
          <span />
        </div>

        {collections.map(c => (
          <div key={c.id}
            className="grid gap-4 px-4 py-3 items-center border-b border-cream-border/60 last:border-0 hover:bg-cream-dark/30 transition-colors"
            style={{ gridTemplateColumns: '1fr 140px 70px 70px 60px' }}>
            <p className="text-sm font-medium text-navy">{c.name}</p>
            <code className="text-xs font-mono text-editorial-muted/60">/{c.handle}</code>
            <span className={`text-xs px-2 py-0.5 rounded-full w-fit ${
              c.type === 'smart' ? 'bg-rust/8 text-rust' : 'bg-cream-dark text-editorial-muted border border-cream-border'
            }`}>
              {c.type}
            </span>
            <span className="text-xs text-editorial-muted">{c.productCount}</span>
            <button disabled className="text-2xs text-red-400/40 cursor-not-allowed">Remove</button>
          </div>
        ))}

        {collections.length === 0 && (
          <div className="px-4 py-10 text-center text-sm text-editorial-muted">Not in any collections</div>
        )}
      </div>
    </div>
  );
}

// ─── Shared ───────────────────────────────────────────────────────────────────

function EmptyState({ msg }: { msg: string }) {
  return <div className="border border-cream-border rounded py-12 text-center text-editorial-muted text-sm bg-cream">{msg}</div>;
}

// Suppress unused import warnings for icons included for clarity
void ImageIcon; void FileText; void Layers;
