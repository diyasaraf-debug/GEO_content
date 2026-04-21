import { useState, useEffect, useCallback } from 'react';
import { Download, Search, ChevronDown, CheckSquare, Zap, Filter, X, RefreshCw, AlertCircle } from 'lucide-react';
import ProductReviewCard from '../components/review/ProductReviewCard';
import { ReviewProduct } from '../types';
import {
  getApprovalQueue,
  bulkApply,
  bulkReject,
  bulkApplySafe,
  ProductGroup,
} from '../api';

// Map a ProductGroup from the backend to the ReviewProduct shape the card expects
function mapGroup(group: ProductGroup): ReviewProduct {
  const fields = group.items.map((i) => i.suggestion.field);
  let operationType = 'Attributes';
  if (fields.some((f) => f === 'title' || f === 'seoTitle' || f === 'seoDescription')) operationType = 'Titles + SEO';
  else if (fields.some((f) => f === 'descriptionHtml')) operationType = 'Descriptions';
  else if (fields.some((f) => f.toLowerCase().includes('alt'))) operationType = 'Alt Text';

  return {
    id: group.productId,
    name: group.productTitle,
    type: group.productType || 'Unknown',
    avgConfidence: group.avgConfidence,
    operationType,
    changes: group.items.map((item) => ({
      queueId: item.id,
      field: item.suggestion.field,
      from: item.suggestion.currentValue != null ? String(item.suggestion.currentValue) : null,
      to: item.suggestion.proposedValue != null ? String(item.suggestion.proposedValue) : '',
      confidence: item.suggestion.confidence,
      rationale: item.suggestion.rationale,
    })),
  };
}

const OP_TYPES = ['All operations', 'Titles + SEO', 'Alt Text', 'Descriptions', 'Attributes'];

interface Props {
  onRunNew: () => void;
  onCountChange?: (n: number) => void;
}

export default function ReviewScreen({ onRunNew, onCountChange }: Props) {
  const [products, setProducts] = useState<ReviewProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [opFilter, setOpFilter] = useState('All operations');
  const [showFilters, setShowFilters] = useState(false);
  const [bulkWorking, setBulkWorking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const groups = await getApprovalQueue({ groupBy: 'product', status: 'pending' });
      const mapped = groups.map(mapGroup);
      setProducts(mapped);
      const total = groups.reduce((sum, g) => sum + g.itemCount, 0);
      onCountChange?.(total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load queue');
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => { load(); }, [load]);

  const filtered = products.filter((p) => {
    const matchSearch = p.name.toLowerCase().includes(search.toLowerCase()) || p.type.toLowerCase().includes(search.toLowerCase());
    const matchOp = opFilter === 'All operations' || p.operationType === opFilter;
    return matchSearch && matchOp;
  });

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleAll = () =>
    setSelectedIds(selectedIds.length === filtered.length ? [] : filtered.map((p) => p.id));

  const allQueueIdsFor = (productIds: string[]) =>
    products
      .filter((p) => productIds.includes(p.id))
      .flatMap((p) => p.changes.map((c) => c.queueId).filter((id): id is string => Boolean(id)));

  const handleBulkApprove = async () => {
    const ids = allQueueIdsFor(selectedIds);
    if (!ids.length) return;
    setBulkWorking(true);
    try { await bulkApply(ids); } catch (err) { console.error(err); }
    setSelectedIds([]);
    await load();
    setBulkWorking(false);
  };

  const handleBulkReject = async () => {
    const ids = allQueueIdsFor(selectedIds);
    if (!ids.length) return;
    setBulkWorking(true);
    try { await bulkReject(ids); } catch (err) { console.error(err); }
    setSelectedIds([]);
    await load();
    setBulkWorking(false);
  };

  const handleApproveAllSafe = async () => {
    setBulkWorking(true);
    try { await bulkApplySafe(85); } catch (err) { console.error(err); }
    setSelectedIds([]);
    await load();
    setBulkWorking(false);
  };

  const totalFields = filtered.reduce((sum, p) => sum + p.changes.length, 0);

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 flex flex-col items-center gap-3 text-gray-400">
        <RefreshCw size={22} className="animate-spin" />
        <span className="text-sm">Loading review queue…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-16 flex flex-col items-center gap-3">
        <AlertCircle size={22} className="text-red-400" />
        <p className="text-sm text-red-600">{error}</p>
        <button onClick={load} className="text-sm text-shopify-green hover:underline">Retry</button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-6 py-8 pb-24">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Review Queue</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {filtered.length} products · {totalFields} field changes pending
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="flex items-center gap-1.5 text-sm text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50 transition-colors"
          >
            <RefreshCw size={13} /> Refresh
          </button>
          <button className="flex items-center gap-1.5 text-sm text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50 transition-colors">
            <Download size={14} /> Export
          </button>
          <button
            onClick={handleApproveAllSafe}
            disabled={bulkWorking}
            className="flex items-center gap-1.5 text-sm bg-shopify-green text-white px-4 py-1.5 rounded-lg hover:bg-shopify-dark transition-colors font-semibold disabled:opacity-60"
          >
            Approve All Safe
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 mb-4 flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-1 min-w-40">
          <Search size={14} className="text-gray-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products or types…"
            className="text-sm outline-none flex-1 bg-transparent text-gray-700 placeholder-gray-400"
          />
          {search && <button onClick={() => setSearch('')} className="text-gray-400 hover:text-gray-600"><X size={13} /></button>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center gap-1.5 text-xs border px-3 py-1.5 rounded-lg transition-colors ${showFilters ? 'border-shopify-green text-shopify-green bg-shopify-light' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
          >
            <Filter size={12} /> Filters
          </button>
          {OP_TYPES.slice(1).map((t) => (
            <button
              key={t}
              onClick={() => setOpFilter(opFilter === t ? 'All operations' : t)}
              className={`text-xs border px-3 py-1.5 rounded-lg transition-colors ${opFilter === t ? 'border-shopify-green text-shopify-green bg-shopify-light font-medium' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-12 text-center">
          <div className="w-12 h-12 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-3">
            <CheckSquare size={22} className="text-emerald-500" />
          </div>
          <h3 className="text-base font-semibold text-gray-800 mb-1">All caught up!</h3>
          <p className="text-sm text-gray-400 mb-5">No pending changes to review.</p>
          <div className="flex items-center justify-center gap-3">
            <button onClick={onRunNew} className="flex items-center gap-2 bg-shopify-green text-white text-sm font-medium px-4 py-2.5 rounded-lg hover:bg-shopify-dark transition-colors">
              <Zap size={14} /> Run Operations
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((product) => (
            <ProductReviewCard
              key={product.id}
              product={product}
              selected={selectedIds.includes(product.id)}
              onSelect={() => toggleSelect(product.id)}
              onRefresh={load}
            />
          ))}
        </div>
      )}

      {filtered.length > 0 && (
        <div className="fixed bottom-0 left-52 right-0 bg-white border-t border-gray-200 px-6 py-3 flex items-center gap-3 shadow-lg z-10">
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={selectedIds.length === filtered.length && filtered.length > 0}
              onChange={toggleAll}
              className="accent-shopify-green w-4 h-4"
            />
            {selectedIds.length > 0 ? `${selectedIds.length} selected` : 'Select all'}
          </label>
          {selectedIds.length > 0 && (
            <>
              <button
                onClick={handleBulkApprove}
                disabled={bulkWorking}
                className="ml-2 bg-shopify-green hover:bg-shopify-dark text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors disabled:opacity-60"
              >
                Approve ({selectedIds.length})
              </button>
              <button
                onClick={handleBulkReject}
                disabled={bulkWorking}
                className="border border-red-200 text-red-500 hover:bg-red-50 text-sm font-medium px-4 py-2 rounded-lg transition-colors disabled:opacity-60"
              >
                Reject ({selectedIds.length})
              </button>
              <button onClick={() => setSelectedIds([])} className="text-xs text-gray-400 hover:text-gray-600 ml-1">
                Clear
              </button>
            </>
          )}
          <span className="ml-auto text-xs text-gray-400">{totalFields} changes · {filtered.length} products</span>
        </div>
      )}
    </div>
  );
}
