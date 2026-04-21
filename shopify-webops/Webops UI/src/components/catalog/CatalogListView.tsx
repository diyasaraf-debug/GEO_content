import { useState, useEffect } from 'react';
import {
  Search, Plus, Image, FileText, Tag, AlertTriangle, CheckCircle2, X, Filter, RefreshCw, AlertCircle, ChevronRight,
} from 'lucide-react';
import { getCatalogHealth, ProductFillRate } from '../../api';

interface CatalogProduct {
  id: string;
  name: string;
  sku: string;
  type: string;
  fill: number;
  pending: number;
  altMissing: number;
  attrGaps: number;
  status: 'active' | 'draft' | 'archived';
}

function mapFillRate(r: ProductFillRate): CatalogProduct {
  return {
    id: r.productId,
    name: r.productTitle,
    sku: r.productHandle,
    type: r.productType ?? 'Unknown',
    fill: r.fillRate.overall,
    pending: r.pendingApprovals,
    altMissing: (r.fillRate.images.total ?? 0) - (r.fillRate.images.filled ?? 0),
    attrGaps: (r.fillRate.metafields.total ?? 0) - (r.fillRate.metafields.filled ?? 0),
    status: r.status,
  };
}

const BULK_ACTIONS = [
  { id: 'alt-text', label: 'Generate Alt Text', icon: Image },
  { id: 'fill-attrs', label: 'Fill Missing Attrs', icon: Tag },
  { id: 'descriptions', label: 'Generate Descriptions', icon: FileText },
];

function FillBar({ pct }: { pct: number }) {
  const color = pct >= 70 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-red-400';
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-16 h-1.5 bg-gray-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`text-xs font-medium ${pct >= 70 ? 'text-emerald-600' : pct >= 50 ? 'text-amber-600' : 'text-red-500'}`}>{pct}%</span>
    </div>
  );
}

function StatusPill({ status }: { status: CatalogProduct['status'] }) {
  const map = {
    active: 'bg-emerald-100 text-emerald-700',
    draft: 'bg-gray-100 text-gray-500',
    archived: 'bg-red-100 text-red-500',
  };
  return <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${map[status]}`}>{status}</span>;
}

interface Props {
  onSelect: (id: string) => void;
}

export default function CatalogListView({ onSelect }: Props) {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const rates = await getCatalogHealth();
      setProducts(rates.map(mapFillRate));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load catalog');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const types = Array.from(new Set(products.map((p) => p.type)));

  const filtered = products.filter((p) => {
    const matchSearch = p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase());
    const matchType = !typeFilter || p.type === typeFilter;
    const matchIssues = !issuesOnly || p.altMissing > 0 || p.attrGaps > 0 || p.pending > 0;
    return matchSearch && matchType && matchIssues;
  });

  const toggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleAll = () =>
    setSelectedIds(selectedIds.length === filtered.length ? [] : filtered.map((p) => p.id));

  const hasIssues = (p: CatalogProduct) => p.altMissing > 0 || p.attrGaps > 0 || p.pending > 0;
  const avgFill = products.length > 0 ? Math.round(products.reduce((s, p) => s + p.fill, 0) / products.length) : 0;

  if (loading) {
    return (
      <div className="flex flex-col items-center gap-3 text-gray-400 py-20">
        <RefreshCw size={20} className="animate-spin" />
        <span className="text-sm">Loading catalog…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 py-20">
        <AlertCircle size={20} className="text-red-400" />
        <p className="text-sm text-red-600">{error}</p>
        <button onClick={load} className="text-sm text-shopify-green hover:underline">Retry</button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Catalog</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {products.length} products · avg {avgFill}% complete
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} className="flex items-center gap-1.5 text-sm text-gray-500 border border-gray-200 rounded-lg px-3 py-2 hover:bg-gray-50">
            <RefreshCw size={13} />
          </button>
          <button className="flex items-center gap-1.5 text-sm bg-shopify-green text-white px-3 py-2 rounded-lg hover:bg-shopify-dark transition-colors font-medium">
            <Plus size={15} /> Add Product
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-2 flex-1 min-w-52 bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-sm">
          <Search size={14} className="text-gray-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, handle…"
            className="text-sm outline-none flex-1 bg-transparent text-gray-700 placeholder-gray-400"
          />
          {search && <button onClick={() => setSearch('')} className="text-gray-400 hover:text-gray-600"><X size={13} /></button>}
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="text-xs border border-gray-200 text-gray-600 px-3 py-2 rounded-lg hover:bg-gray-50 bg-white shadow-sm outline-none"
        >
          <option value="">All Types</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button className="flex items-center gap-1 text-xs border border-gray-200 text-gray-600 px-3 py-2 rounded-lg hover:bg-gray-50 bg-white shadow-sm">
          <Filter size={12} /> Filters
        </button>
        <button
          onClick={() => setIssuesOnly(!issuesOnly)}
          className={`text-xs border px-3 py-2 rounded-lg bg-white shadow-sm transition-colors ${issuesOnly ? 'border-red-300 text-red-500 bg-red-50' : 'border-red-200 text-red-500 hover:bg-red-50'}`}
        >
          Issues only
        </button>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="grid gap-3 px-4 py-2.5 border-b border-gray-100 bg-gray-50 text-xs font-semibold text-gray-400 uppercase tracking-wide select-none"
          style={{ gridTemplateColumns: '36px 1fr 90px 120px 90px 60px 60px 32px' }}>
          <div className="flex items-center">
            <input type="checkbox" checked={selectedIds.length === filtered.length && filtered.length > 0} onChange={toggleAll} className="accent-shopify-green w-3.5 h-3.5" />
          </div>
          <span>Product</span>
          <span>Type</span>
          <span>Completeness</span>
          <span>Status</span>
          <span>Pending</span>
          <span>Issues</span>
          <span />
        </div>

        <div className="divide-y divide-gray-50">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-gray-400">No products match your filters.</div>
          ) : filtered.map((product) => (
            <div
              key={product.id}
              onClick={() => onSelect(product.id)}
              className={`grid gap-3 px-4 py-3 hover:bg-gray-50 transition-colors cursor-pointer items-center ${selectedIds.includes(product.id) ? 'bg-shopify-light' : ''}`}
              style={{ gridTemplateColumns: '36px 1fr 90px 120px 90px 60px 60px 32px' }}
            >
              <div onClick={(e) => toggleSelect(product.id, e)} className="flex items-center">
                <input type="checkbox" checked={selectedIds.includes(product.id)} onChange={() => {}} className="accent-shopify-green w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-gray-900 truncate">{product.name}</div>
                <div className="text-xs text-gray-400 font-mono">{product.sku}</div>
              </div>
              <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-md truncate">{product.type}</span>
              <FillBar pct={product.fill} />
              <StatusPill status={product.status} />
              <span className={`text-xs font-semibold ${product.pending > 0 ? 'text-amber-600' : 'text-gray-300'}`}>
                {product.pending > 0 ? product.pending : '—'}
              </span>
              <div className="flex items-center gap-1">
                {hasIssues(product) ? (
                  <span className="flex items-center gap-0.5 text-xs text-orange-500">
                    <AlertTriangle size={12} />
                    {product.altMissing + product.attrGaps}
                  </span>
                ) : (
                  <CheckCircle2 size={13} className="text-emerald-400" />
                )}
              </div>
              <ChevronRight size={14} className="text-gray-300" />
            </div>
          ))}
        </div>

        <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between bg-gray-50">
          <span className="text-xs text-gray-400">{filtered.length} of {products.length} products</span>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div className="fixed bottom-0 left-52 right-0 bg-gray-900 text-white px-6 py-3 flex items-center gap-3 z-10 shadow-xl">
          <span className="text-sm font-semibold text-gray-200 shrink-0">{selectedIds.length} selected</span>
          <div className="flex items-center gap-2 ml-2">
            {BULK_ACTIONS.map(({ id, label, icon: Icon }) => (
              <button key={id} className="flex items-center gap-1.5 text-xs bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg transition-colors font-medium">
                <Icon size={12} /> {label}
              </button>
            ))}
          </div>
          <button onClick={() => setSelectedIds([])} className="ml-auto text-xs text-gray-400 hover:text-white flex items-center gap-1 transition-colors">
            <X size={13} /> Clear selection
          </button>
        </div>
      )}
    </div>
  );
}
