import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen, Package, FolderTree, Building2, Download,
  Loader2, ChevronDown, ChevronRight, RefreshCw,
} from 'lucide-react';
import { wapi, WEBOPS_BASE } from '../webops-api';

type KbQa = { question: string; answer: string };
type ScopeType = 'product' | 'category' | 'overall';
type KbDraft = {
  scopeType: ScopeType;
  scopeKey: string;
  brand: string | null;
  qa: KbQa[];
  generatedAt: string;
};

interface Props {
  brand: string;
}

// How many products / categories to auto-generate KB for on first visit. Capped
// to keep AI cost bounded — user can always click Regenerate to expand.
const AUTO_TOP_N = 5;

export default function KbScreen({ brand }: Props) {
  const [drafts, setDrafts] = useState<KbDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [autoStatus, setAutoStatus] = useState<string | null>(null);
  const [generating, setGenerating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [scopeFilter, setScopeFilter] = useState<ScopeType | 'all'>('all');

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await wapi<KbDraft[]>(`/api/kb/list?brand=${encodeURIComponent(brand)}`);
      setDrafts(Array.isArray(r) ? r : []);
      return Array.isArray(r) ? r : [];
    } catch (e: any) {
      setError(e?.message || 'failed to load drafts');
      return [];
    } finally {
      setLoading(false);
    }
  };

  // Auto-populate the 3 KB levels for this brand if drafts are missing.
  // Picks the top N products / categories so the user gets a populated KB
  // without manually entering ids — they can refine via Regenerate per level.
  const autoPopulate = useCallback(async (scope?: 'overall' | 'product' | 'category') => {
    if (!brand) return;
    const existing = await refresh();
    const hasOverall = existing.some(d => d.scopeType === 'overall');
    const hasProduct = existing.some(d => d.scopeType === 'product');
    const hasCategory = existing.some(d => d.scopeType === 'category');

    // When `scope` is passed, the user clicked an explicit Regenerate button
    // — force-regenerate that scope even if drafts already exist. Without
    // `scope` (initial mount auto-populate), only fill in what's missing.
    const forceOverall = scope === 'overall' || (!scope && !hasOverall);
    const forceProduct = scope === 'product' || (!scope && !hasProduct);
    const forceCategory = scope === 'category' || (!scope && !hasCategory);

    type ProductLite = { id: string; productType?: string };
    let products: ProductLite[] = [];
    if (forceProduct || forceCategory) {
      try {
        const list = await wapi<ProductLite[]>(`/api/products?brand=${encodeURIComponent(brand)}`);
        products = Array.isArray(list) ? list : [];
      } catch { /* fall through */ }
    }

    const tasks: Array<{ label: string; run: () => Promise<unknown> }> = [];
    if (forceOverall) {
      tasks.push({
        label: 'Overall',
        run: () => wapi('/api/kb/generate/brand', { method: 'POST', body: JSON.stringify({}) }),
      });
    }
    if (forceProduct && products.length) {
      for (const p of products.slice(0, AUTO_TOP_N)) {
        tasks.push({
          label: `Product ${p.id.split('/').pop()}`,
          run: () => wapi('/api/kb/generate/product', {
            method: 'POST',
            body: JSON.stringify({ productId: p.id }),
          }),
        });
      }
    }
    if (forceCategory && products.length) {
      const seenTypes = new Set<string>();
      const types: string[] = [];
      for (const p of products) {
        const t = (p.productType || '').trim();
        if (t && !seenTypes.has(t.toLowerCase())) {
          seenTypes.add(t.toLowerCase());
          types.push(t);
          if (types.length >= AUTO_TOP_N) break;
        }
      }
      for (const t of types) {
        tasks.push({
          label: `Category ${t}`,
          run: () => wapi('/api/kb/generate/category', {
            method: 'POST',
            body: JSON.stringify({ categoryKey: t }),
          }),
        });
      }
    }

    if (!tasks.length) {
      setAutoStatus(null);
      return;
    }
    setAutoStatus(`${scope ? 'Regenerating' : 'Auto-populating'} ${tasks.length} KB drafts…`);
    let done = 0;
    for (const t of tasks) {
      try {
        await t.run();
      } catch (e: any) {
        console.warn('KB auto-populate task failed:', t.label, e?.message);
      }
      done += 1;
      setAutoStatus(`${scope ? 'Regenerated' : 'Auto-populated'} ${done}/${tasks.length}…`);
    }
    setAutoStatus(null);
    await refresh();
  }, [brand]);

  useEffect(() => {
    autoPopulate();
    /* eslint-disable-next-line */
  }, [brand]);

  const downloadCsv = (scopeType?: ScopeType) => {
    const params = new URLSearchParams({ brand });
    if (scopeType) params.set('scopeType', scopeType);
    window.open(`${WEBOPS_BASE}/api/kb/export.csv?${params.toString()}`, '_blank');
  };

  const filtered = drafts.filter(d => scopeFilter === 'all' || d.scopeType === scopeFilter);
  const groups = {
    product: filtered.filter(d => d.scopeType === 'product'),
    category: filtered.filter(d => d.scopeType === 'category'),
    overall: filtered.filter(d => d.scopeType === 'overall'),
  };
  const totalQa = drafts.reduce((sum, d) => sum + (d.qa?.length || 0), 0);

  const toggleOpen = (key: string) => {
    setOpenIds(prev => {
      const s = new Set(prev);
      s.has(key) ? s.delete(key) : s.add(key);
      return s;
    });
  };

  return (
    <div className="max-w-5xl">
      {/* Header */}
      <div className="mb-5">
        <div className="flex items-center gap-2">
          <BookOpen size={18} className="text-rust" />
          <h2 className="editorial-heading text-xl">Knowledge Base</h2>
        </div>
        <p className="text-sm text-editorial-muted mt-0.5">
          AI-generated Q&amp;As at three levels — per-product, per-category, and overall (brand).
          {brand && <> &middot; <span className="text-rust font-medium">{brand}</span></>}
          &middot; <strong className="text-navy">{drafts.length}</strong> drafts ({totalQa} Q&amp;A)
        </p>
      </div>

      <div className="mb-4 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        This screen is for draft Q&amp;A generation only. Start at the brand, category, or product level, expand a draft to read the questions, and use CSV export if you want to review or move the draft set elsewhere.
      </div>

      {autoStatus && (
        <div className="mb-3 px-3 py-2 bg-cream-dark/50 border border-cream-border rounded text-xs text-editorial-text/85 flex items-center gap-2">
          <Loader2 size={11} className="animate-spin" /> {autoStatus}
        </div>
      )}
      {error && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">{error}</div>
      )}

      {/* Per-level Regenerate buttons (compact, no input fields — auto-pick brand defaults) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
        <div className="bg-white border border-cream-border rounded p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Package size={14} className="text-rust" />
            <h3 className="text-sm font-semibold text-navy">Per-product</h3>
          </div>
          <p className="text-xs text-editorial-muted leading-relaxed">
            5–8 Q&amp;As about a single product. Auto-populated for top {AUTO_TOP_N} products in the brand.
          </p>
          <button
            disabled={generating !== null || autoStatus !== null}
            onClick={() => autoPopulate('product')}
            className="btn-primary text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed mt-auto"
          >
            <RefreshCw size={11} className={generating ? 'animate-spin' : ''} /> Regenerate
          </button>
        </div>

        <div className="bg-white border border-cream-border rounded p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <FolderTree size={14} className="text-rust" />
            <h3 className="text-sm font-semibold text-navy">Per-category</h3>
          </div>
          <p className="text-xs text-editorial-muted leading-relaxed">
            Category-level Q&amp;As (Sunscreen, Serum, Moisturiser…). Auto-derived from the brand's product types.
          </p>
          <button
            disabled={generating !== null || autoStatus !== null}
            onClick={() => autoPopulate('category')}
            className="btn-primary text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed mt-auto"
          >
            <RefreshCw size={11} className={generating ? 'animate-spin' : ''} /> Regenerate
          </button>
        </div>

        {/* Overall / brand */}
        <div className="bg-white border border-cream-border rounded p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Building2 size={14} className="text-rust" />
            <h3 className="text-sm font-semibold text-navy">Overall (brand)</h3>
          </div>
          <p className="text-xs text-editorial-muted leading-relaxed">
            Brand identity, certifications, routines, shipping. Auto-populated for <strong className="text-navy">{brand}</strong>.
          </p>
          <button
            disabled={generating !== null || autoStatus !== null}
            onClick={() => autoPopulate('overall')}
            className="btn-primary text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed mt-auto"
          >
            <RefreshCw size={11} className={generating ? 'animate-spin' : ''} /> Regenerate
          </button>
        </div>
      </div>

      {/* Scope filter + Refresh + CSV. Source filter (Gemini / Entity Graph) removed — only the AI-draft source remains. */}
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-1 border border-cream-border rounded bg-white px-1 py-1">
          {(['all', 'product', 'category', 'overall'] as const).map(s => (
            <button
              key={s}
              onClick={() => setScopeFilter(s)}
              className={`text-2xs px-3 py-1.5 rounded transition-colors ${scopeFilter === s ? 'bg-rust/10 text-rust font-semibold' : 'text-editorial-muted hover:text-navy'}`}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>

        <div className="flex-1" />
        <button
          onClick={() => refresh()}
          disabled={loading}
          className="text-xs flex items-center gap-1.5 px-3 py-2 border border-cream-border rounded bg-white hover:bg-cream-dark text-editorial-muted disabled:opacity-40"
        >
          <RefreshCw size={11} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
        <button
          onClick={() => downloadCsv()}
          className="text-xs flex items-center gap-1.5 px-3 py-2 border border-cream-border rounded bg-white hover:bg-cream-dark text-navy font-semibold"
        >
          <Download size={11} /> CSV
        </button>
      </div>

      <div className="space-y-3">
        {/* AI-generated drafts (only source now) */}
        {(
          loading && drafts.length === 0 ? (
            <div className="text-xs text-editorial-muted py-8 text-center">Loading drafts…</div>
          ) : drafts.length === 0 ? (
            <div className="border border-cream-border rounded px-6 py-12 text-center bg-white">
              <BookOpen size={20} className="text-editorial-muted/40 mx-auto mb-3" />
              <p className="text-sm text-editorial-muted">No AI KB drafts yet for {brand}.</p>
              <p className="text-xs text-editorial-muted/60 mt-1">Use the cards above to generate your first draft.</p>
            </div>
          ) : (
            (['overall', 'category', 'product'] as ScopeType[]).map(s => (
              groups[s].length > 0 && (
                <DraftSection
                  key={s}
                  scope={s}
                  drafts={groups[s]}
                  openIds={openIds}
                  toggleOpen={toggleOpen}
                  onDownloadScope={() => downloadCsv(s)}
                />
              )
            ))
          )
        )}
      </div>
    </div>
  );
}


function DraftSection({
  scope, drafts, openIds, toggleOpen, onDownloadScope,
}: {
  scope: ScopeType;
  drafts: KbDraft[];
  openIds: Set<string>;
  toggleOpen: (k: string) => void;
  onDownloadScope: () => void;
}) {
  const Icon = scope === 'product' ? Package : scope === 'category' ? FolderTree : Building2;
  const label = scope.charAt(0).toUpperCase() + scope.slice(1);
  const scopeHint = scope === 'product'
    ? 'Product-specific FAQs'
    : scope === 'category'
      ? 'Category-level FAQs'
      : 'Brand-level FAQs';

  return (
    <div className="bg-white border border-cream-border rounded overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-cream-border bg-cream/40">
        <Icon size={14} className="text-editorial-muted" />
        <h3 className="text-sm font-semibold text-navy flex-1">{label}</h3>
        <span className="text-2xs text-editorial-muted/60">{scopeHint}</span>
        <span className="text-2xs text-editorial-muted/60">{drafts.length} draft{drafts.length > 1 ? 's' : ''}</span>
        <button
          onClick={onDownloadScope}
          className="text-2xs text-rust hover:text-rust-dark font-semibold flex items-center gap-1"
        >
          <Download size={10} /> CSV
        </button>
      </div>
      <div className="divide-y divide-cream-border/60">
        {drafts.map(d => {
          const key = `${d.scopeType}:${d.scopeKey}`;
          const isOpen = openIds.has(key);
          return (
            <div key={key}>
              <button
                onClick={() => toggleOpen(key)}
                className="w-full flex items-center gap-2 px-4 py-2.5 hover:bg-cream-dark/30 transition-colors text-left"
              >
                {isOpen
                  ? <ChevronDown size={11} className="text-editorial-muted shrink-0" />
                  : <ChevronRight size={11} className="text-editorial-muted shrink-0" />}
                <span className="text-xs font-mono text-editorial-text truncate flex-1">{d.scopeKey}</span>
                <span className="text-2xs text-editorial-muted/60">{d.qa.length} Q&amp;A</span>
                <span className="text-2xs text-editorial-muted/40">
                  {new Date(d.generatedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </button>
              {isOpen && (
                <div className="px-6 pb-4 pt-2 space-y-3 bg-cream/20">
                  {d.qa.map((qa, i) => (
                    <div key={i} className="text-xs">
                      <div className="font-semibold text-navy leading-relaxed">{qa.question}</div>
                      <div className="text-editorial-text/85 mt-1 leading-relaxed whitespace-pre-line">{qa.answer}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
