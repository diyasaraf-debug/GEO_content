import { useEffect, useState } from 'react';
import {
  BookOpen, Package, FolderTree, Building2, Download,
  Loader2, ChevronDown, ChevronRight, RefreshCw, Plus,
  Network, AlertCircle,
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

type EntityQuestion = {
  researchId: string;
  subEntity: string;
  question: string;
  intentStage: string;
  answerCount: number;
};
type EntityProductMatch = {
  productId: string;
  productHandle: string;
  productTitle: string;
  productType: string | null;
  entity: string;
  questions: EntityQuestion[];
};
type EntityGraphView = {
  brand: string;
  source: 'entity_graph';
  fetchedAt: string;
  pipelineUrl: string;
  reachable: boolean;
  entitiesAvailable: number;
  productsCovered: number;
  matches: EntityProductMatch[];
  unmatchedProductTypes: string[];
  message?: string;
};

type SourceFilter = 'all' | 'gemini' | 'entity_graph';

interface Props {
  brand: string;
}

export default function KbScreen({ brand }: Props) {
  const [drafts, setDrafts] = useState<KbDraft[]>([]);
  const [entityGraph, setEntityGraph] = useState<EntityGraphView | null>(null);
  const [loading, setLoading] = useState(false);
  const [graphLoading, setGraphLoading] = useState(false);
  const [generating, setGenerating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [openEntityProducts, setOpenEntityProducts] = useState<Set<string>>(new Set());
  const [scopeFilter, setScopeFilter] = useState<ScopeType | 'all'>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');

  // Per-scope generate inputs
  const [productId, setProductId] = useState('');
  const [categoryKey, setCategoryKey] = useState('');

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await wapi<KbDraft[]>(`/api/kb/list?brand=${encodeURIComponent(brand)}`);
      setDrafts(Array.isArray(r) ? r : []);
    } catch (e: any) {
      setError(e?.message || 'failed to load drafts');
    } finally {
      setLoading(false);
    }
  };

  const refreshEntityGraph = async () => {
    setGraphLoading(true);
    try {
      const r = await wapi<EntityGraphView>(`/api/kb/entity-graph?brand=${encodeURIComponent(brand)}`);
      setEntityGraph(r);
    } catch {
      setEntityGraph(null);
    } finally {
      setGraphLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    refreshEntityGraph();
    /* eslint-disable-next-line */
  }, [brand]);

  const generateProduct = async () => {
    if (!productId.trim()) return;
    setGenerating(`product:${productId}`);
    setError(null);
    try {
      await wapi('/api/kb/generate/product', {
        method: 'POST',
        body: JSON.stringify({ productId: productId.trim() }),
      });
      setProductId('');
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'product generation failed');
    } finally {
      setGenerating(null);
    }
  };

  const generateCategory = async () => {
    if (!categoryKey.trim()) return;
    setGenerating(`category:${categoryKey}`);
    setError(null);
    try {
      await wapi('/api/kb/generate/category', {
        method: 'POST',
        body: JSON.stringify({ categoryKey: categoryKey.trim() }),
      });
      setCategoryKey('');
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'category generation failed');
    } finally {
      setGenerating(null);
    }
  };

  const generateBrand = async () => {
    setGenerating('brand');
    setError(null);
    try {
      await wapi('/api/kb/generate/brand', { method: 'POST', body: JSON.stringify({}) });
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'brand generation failed');
    } finally {
      setGenerating(null);
    }
  };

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

  const toggleEntityProduct = (key: string) => {
    setOpenEntityProducts(prev => {
      const s = new Set(prev);
      s.has(key) ? s.delete(key) : s.add(key);
      return s;
    });
  };

  const showGemini = sourceFilter === 'all' || sourceFilter === 'gemini';
  const showEntityGraph = sourceFilter === 'all' || sourceFilter === 'entity_graph';
  const entityQuestionCount = entityGraph?.matches.reduce((s, m) => s + m.questions.length, 0) ?? 0;

  return (
    <div className="max-w-5xl">
      {/* Header */}
      <div className="mb-5">
        <div className="flex items-center gap-2">
          <BookOpen size={18} className="text-rust" />
          <h2 className="editorial-heading text-xl">Knowledge Base</h2>
        </div>
        <p className="text-sm text-editorial-muted mt-0.5">
          KB drafts from two sources — AI-generated and entity-graph projection from the FAQ pipeline.
          {brand && <> &middot; <span className="text-rust font-medium">{brand}</span></>}
          &middot; <strong className="text-navy">{drafts.length}</strong> AI drafts ({totalQa} Q&amp;A)
          {entityGraph?.reachable && (
            <> &middot; <strong className="text-navy">{entityGraph.productsCovered}</strong> products joined to entity graph ({entityQuestionCount} questions)</>
          )}
        </p>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">{error}</div>
      )}

      {/* Generate cards — 3 scopes */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
        {/* Per-product */}
        <div className="bg-white border border-cream-border rounded p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Package size={14} className="text-rust" />
            <h3 className="text-sm font-semibold text-navy">Per-product</h3>
          </div>
          <p className="text-xs text-editorial-muted leading-relaxed">
            5–8 Q&amp;As about a single product. Grounded in title, ingredients, metafields.
          </p>
          <input
            value={productId}
            onChange={e => setProductId(e.target.value)}
            placeholder="gid://shopify/Product/..."
            className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none text-editorial-text placeholder:text-editorial-muted/40"
          />
          <button
            disabled={!productId.trim() || generating !== null}
            onClick={generateProduct}
            className="btn-primary text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {generating?.startsWith('product:')
              ? <><Loader2 size={11} className="animate-spin" /> Generating</>
              : <><Plus size={11} /> Generate</>}
          </button>
        </div>

        {/* Per-category */}
        <div className="bg-white border border-cream-border rounded p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <FolderTree size={14} className="text-rust" />
            <h3 className="text-sm font-semibold text-navy">Per-category</h3>
          </div>
          <p className="text-xs text-editorial-muted leading-relaxed">
            Q&amp;As about a category (Sunscreen, Serum, Moisturiser). Aggregates across products in that bucket.
          </p>
          <input
            value={categoryKey}
            onChange={e => setCategoryKey(e.target.value)}
            placeholder="Sunscreen / Serum / Moisturiser…"
            className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 outline-none text-editorial-text placeholder:text-editorial-muted/40"
          />
          <button
            disabled={!categoryKey.trim() || generating !== null}
            onClick={generateCategory}
            className="btn-primary text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {generating?.startsWith('category:')
              ? <><Loader2 size={11} className="animate-spin" /> Generating</>
              : <><Plus size={11} /> Generate</>}
          </button>
        </div>

        {/* Overall / brand */}
        <div className="bg-white border border-cream-border rounded p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Building2 size={14} className="text-rust" />
            <h3 className="text-sm font-semibold text-navy">Overall (brand)</h3>
          </div>
          <p className="text-xs text-editorial-muted leading-relaxed">
            Brand identity, certifications, routines, shipping. Uses 6 sections; flags facts as <code>[VERIFY]</code>.
          </p>
          <div className="text-xs px-2 py-1.5 border border-cream-border rounded bg-cream/40 text-editorial-muted/70">
            Targets: <strong className="text-navy">{brand}</strong>
          </div>
          <button
            disabled={generating !== null}
            onClick={generateBrand}
            className="btn-primary text-xs flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {generating === 'brand'
              ? <><Loader2 size={11} className="animate-spin" /> Generating</>
              : <><Plus size={11} /> Generate</>}
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        {/* Source filter */}
        <div className="flex items-center gap-1 border border-cream-border rounded bg-white px-1 py-1">
          {([
            { id: 'all',          label: 'All sources' },
            { id: 'gemini',       label: 'AI' },
            { id: 'entity_graph', label: 'Entity Graph' },
          ] as const).map(s => (
            <button
              key={s.id}
              onClick={() => setSourceFilter(s.id)}
              className={`text-2xs px-3 py-1.5 rounded transition-colors ${sourceFilter === s.id ? 'bg-rust/10 text-rust font-semibold' : 'text-editorial-muted hover:text-navy'}`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* Scope filter (only meaningful for AI drafts) */}
        {showGemini && (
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
        )}

        <div className="flex-1" />
        <button
          onClick={() => { refresh(); refreshEntityGraph(); }}
          disabled={loading || graphLoading}
          className="text-xs flex items-center gap-1.5 px-3 py-2 border border-cream-border rounded bg-white hover:bg-cream-dark text-editorial-muted disabled:opacity-40"
        >
          <RefreshCw size={11} className={(loading || graphLoading) ? 'animate-spin' : ''} /> Refresh
        </button>
        <button
          onClick={() => downloadCsv()}
          className="text-xs flex items-center gap-1.5 px-3 py-2 border border-cream-border rounded bg-white hover:bg-cream-dark text-navy font-semibold"
        >
          <Download size={11} /> CSV (AI)
        </button>
      </div>

      <div className="space-y-3">
        {/* Entity Graph section (additive source) */}
        {showEntityGraph && (
          <EntityGraphSection
            view={entityGraph}
            loading={graphLoading}
            openProducts={openEntityProducts}
            toggleProduct={toggleEntityProduct}
          />
        )}

        {/* AI-generated drafts */}
        {showGemini && (
          loading && drafts.length === 0 ? (
            <div className="text-xs text-editorial-muted py-8 text-center">Loading AI drafts…</div>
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

function EntityGraphSection({
  view, loading, openProducts, toggleProduct,
}: {
  view: EntityGraphView | null;
  loading: boolean;
  openProducts: Set<string>;
  toggleProduct: (key: string) => void;
}) {
  if (loading && !view) {
    return (
      <div className="bg-white border border-cream-border rounded px-4 py-6 text-xs text-editorial-muted text-center">
        Loading entity graph…
      </div>
    );
  }
  if (!view) return null;

  if (!view.reachable) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded p-4 flex items-start gap-2">
        <AlertCircle size={14} className="text-amber-700 mt-0.5 shrink-0" />
        <div className="flex-1">
          <p className="text-xs font-semibold text-amber-800 mb-0.5">FAQ pipeline unreachable</p>
          <p className="text-2xs text-amber-700">{view.message}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-cream-border rounded overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-cream-border bg-cream/40">
        <Network size={14} className="text-editorial-muted" />
        <h3 className="text-sm font-semibold text-navy flex-1">Entity Graph</h3>
        <span className="text-2xs px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 border border-violet-200 font-medium">
          source: FAQ pipeline
        </span>
        <span className="text-2xs text-editorial-muted/60">
          {view.productsCovered} products · {view.entitiesAvailable} entities
        </span>
      </div>

      {view.matches.length === 0 ? (
        <div className="px-4 py-6 text-xs text-editorial-muted">
          No products joined to entity graph yet.
          {view.unmatchedProductTypes.length > 0 && (
            <> Unmatched types: <span className="font-mono text-editorial-muted/70">{view.unmatchedProductTypes.slice(0, 5).join(', ')}{view.unmatchedProductTypes.length > 5 ? `, +${view.unmatchedProductTypes.length - 5}` : ''}</span></>
          )}
        </div>
      ) : (
        <div className="divide-y divide-cream-border/60">
          {view.matches.map(m => {
            const key = `eg:${m.productId}`;
            const isOpen = openProducts.has(key);
            return (
              <div key={key}>
                <button
                  onClick={() => toggleProduct(key)}
                  className="w-full flex items-center gap-2 px-4 py-2.5 hover:bg-cream-dark/30 transition-colors text-left"
                >
                  {isOpen
                    ? <ChevronDown size={11} className="text-editorial-muted shrink-0" />
                    : <ChevronRight size={11} className="text-editorial-muted shrink-0" />}
                  <span className="text-xs font-medium text-navy truncate flex-1">{m.productTitle}</span>
                  <span className="text-2xs text-editorial-muted/60">type={m.productType}</span>
                  <span className="text-2xs px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 border border-violet-200">
                    entity={m.entity}
                  </span>
                  <span className="text-2xs text-editorial-muted/60">{m.questions.length} Q</span>
                </button>
                {isOpen && (
                  <div className="px-6 pb-4 pt-2 space-y-2 bg-cream/20 max-h-96 overflow-y-auto">
                    {m.questions.slice(0, 50).map(q => (
                      <div key={q.researchId} className="text-xs">
                        <div className="flex items-baseline gap-2">
                          <span className="text-2xs text-editorial-muted/60 shrink-0">{q.subEntity}</span>
                          {q.intentStage && (
                            <span className="text-2xs text-violet-700/70 italic">{q.intentStage}</span>
                          )}
                          <span className="text-2xs text-editorial-muted/40 ml-auto shrink-0">{q.answerCount} answer{q.answerCount !== 1 ? 's' : ''}</span>
                        </div>
                        <p className="text-editorial-text/85 leading-relaxed">{q.question}</p>
                      </div>
                    ))}
                    {m.questions.length > 50 && (
                      <p className="text-2xs text-editorial-muted/60 italic text-center pt-2">
                        … {m.questions.length - 50} more questions (showing first 50)
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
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

  return (
    <div className="bg-white border border-cream-border rounded overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-cream-border bg-cream/40">
        <Icon size={14} className="text-editorial-muted" />
        <h3 className="text-sm font-semibold text-navy flex-1">{label}</h3>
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
