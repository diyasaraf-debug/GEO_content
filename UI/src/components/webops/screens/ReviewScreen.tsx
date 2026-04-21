import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Check, Pencil, X, ChevronDown, ChevronRight,
  RefreshCw, Zap, Loader2, Save, Search, Download,
} from 'lucide-react';
import { wapi, fmtVal, timeAgo, type ProductQueueGroup, type QueueItem } from '../webops-api';
import { getMockQueue } from '../webops-mock';

// ─── Constants ────────────────────────────────────────────────────────────────

// checkbox | field/product | current | proposed | actions
const COL = '28px 140px 1fr 1fr 140px';
const PAGE_SIZE = 10;

const FIELD_LABELS: Record<string, string> = {
  title:               'Product Title',
  descriptionHtml:     'Product Description',
  seoTitle:            'SEO Title',
  seoDescription:      'SEO Description',
  meta_title:          'SEO Title',
  meta_description:    'Meta Description',
  image_alt_text:      'Image Alt Text',
  breadcrumbs:         'Breadcrumbs',
  skin_concerns:       'Skin Concerns',
  key_ingredients:     'Key Ingredients',
  clinical_results:    'Clinical Results',
  pregnancy_safe:      'Pregnancy Safe',
  free_from:           'Free From',
  'suitable-for-skin': 'Suitable Skin Types',
  bundle_components:   'Bundle Components',
  concentration:       'Concentration',
  country_of_origin:   'Country of Origin',
  what_it_does:        'What It Does',
  productType:         'Product Type',
  vendor:              'Vendor',
  tags:                'Tags',
};

function humanField(f: string): string {
  return FIELD_LABELS[f]
    ?? f.replace(/_/g, ' ').replace(/html$/i, '').trim()
       .replace(/\b\w/g, c => c.toUpperCase());
}

// ─── Types ────────────────────────────────────────────────────────────────────

type FlatItem  = QueueItem & { productId: string; productTitle: string; productType: string };
type GroupByMode = 'product' | 'field';

interface DisplayGroup {
  key:       string;
  title:     string;
  subtitle:  string;
  itemCount: number;
  items:     FlatItem[];
}

// ─── Group builders ───────────────────────────────────────────────────────────

function buildProductGroups(items: FlatItem[]): DisplayGroup[] {
  const map = new Map<string, DisplayGroup>();
  for (const item of items) {
    if (!map.has(item.productId)) {
      map.set(item.productId, {
        key: item.productId, title: item.productTitle,
        subtitle: item.productType || 'Unknown',
        itemCount: 0, items: [],
      });
    }
    map.get(item.productId)!.items.push(item);
  }
  for (const g of map.values()) g.itemCount = g.items.length;
  return [...map.values()];
}

function buildFieldGroups(items: FlatItem[]): DisplayGroup[] {
  const map = new Map<string, DisplayGroup>();
  for (const item of items) {
    const f = item.suggestion.field;
    if (!map.has(f)) map.set(f, { key: f, title: humanField(f), subtitle: '', itemCount: 0, items: [] });
    map.get(f)!.items.push(item);
  }
  for (const g of map.values()) {
    g.itemCount = g.items.length;
    g.subtitle  = `${g.itemCount} product${g.itemCount !== 1 ? 's' : ''}`;
  }
  return [...map.values()].sort((a, b) => b.itemCount - a.itemCount);
}

// ─── Main component ───────────────────────────────────────────────────────────

interface Props {
  onQueueChange: (n: number) => void;
  brand: string;
}

export default function ReviewScreen({ onQueueChange, brand }: Props) {
  const [groups, setGroups]           = useState<ProductQueueGroup[]>([]);
  const [loading, setLoading]         = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulking, setBulking]         = useState(false);
  const [bulkResult, setBulkResult]   = useState<{ applied: number; skipped: number } | null>(null);
  const [search, setSearch]           = useState('');
  const [fieldFilter, setFieldFilter] = useState('all');
  const [groupBy, setGroupBy]         = useState<GroupByMode>('product');
  const [page, setPage]               = useState(0);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);

  const pagedItemsRef    = useRef<FlatItem[]>([]);
  const focusedItemIdRef = useRef<string | null>(null);

  // ── Load ─────────────────────────────────────────────────────────────────────

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ groupBy: 'product', status: 'pending' });
      if (brand) params.set('brand', brand);
      const data = await wapi<ProductQueueGroup[]>(`/api/approvals/queue?${params}`);
      const list = Array.isArray(data) && data.length > 0 ? data : getMockQueue(brand);
      setGroups(list);
      onQueueChange(list.reduce((s, g) => s + g.itemCount, 0));
    } catch {
      const list = getMockQueue(brand);
      setGroups(list);
      onQueueChange(list.reduce((s, g) => s + g.itemCount, 0));
    } finally {
      setLoading(false);
    }
  }, [onQueueChange, brand]);

  useEffect(() => { load(); }, [load]);

  // ── Derived data ──────────────────────────────────────────────────────────────

  const allFlatItems: FlatItem[] = groups.flatMap(g =>
    g.items.map(i => ({ ...i, productId: g.productId, productTitle: g.productTitle, productType: g.productType }))
  );

  const uniqueFields = [...new Set(allFlatItems.map(i => i.suggestion.field))].sort();
  const totalPending = groups.reduce((s, g) => s + g.itemCount, 0);
  const oldestItem   = allFlatItems.length
    ? allFlatItems.reduce((a, b) => new Date(a.createdAt) < new Date(b.createdAt) ? a : b)
    : null;

  const filteredItems = allFlatItems.filter(item => {
    if (fieldFilter !== 'all' && item.suggestion.field !== fieldFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!item.productTitle.toLowerCase().includes(q) &&
          !humanField(item.suggestion.field).toLowerCase().includes(q) &&
          !fmtVal(item.suggestion.proposedValue).toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const displayGroups = groupBy === 'product'
    ? buildProductGroups(filteredItems)
    : buildFieldGroups(filteredItems);

  const totalPages  = Math.ceil(displayGroups.length / PAGE_SIZE);
  const pagedGroups = displayGroups.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pagedItems  = pagedGroups.flatMap(g => g.items);

  pagedItemsRef.current    = pagedItems;
  focusedItemIdRef.current = focusedItemId;

  useEffect(() => { setPage(0); }, [search, fieldFilter, groupBy]);

  // ── Selection ─────────────────────────────────────────────────────────────────

  const allPageSelected = pagedItems.length > 0 && pagedItems.every(i => selectedIds.includes(i.id));
  function toggleAll() { setSelectedIds(allPageSelected ? [] : pagedItems.map(i => i.id)); }
  function toggleSelect(id: string) {
    setSelectedIds(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  }

  // ── Item actions ──────────────────────────────────────────────────────────────

  const approveItem = useCallback(async (id: string) => {
    await wapi('/api/approvals/apply-by-id', { method: 'POST', body: JSON.stringify({ queueId: id, actor: 'ui' }) });
    await load();
  }, [load]);

  const rejectItem = useCallback(async (id: string) => {
    await wapi('/api/approvals/reject-by-id', { method: 'POST', body: JSON.stringify({ queueId: id, actor: 'ui' }) });
    await load();
  }, [load]);

  const editItem = useCallback(async (id: string, val: string) => {
    await wapi('/api/approvals/edit-by-id', { method: 'POST', body: JSON.stringify({ queueId: id, proposedValue: val, actor: 'ui' }) });
    await load();
  }, [load]);

  // ── Bulk actions ──────────────────────────────────────────────────────────────

  async function bulkApproveAll() {
    setBulking(true); setBulkResult(null);
    try {
      const res = await wapi<{ applied: number; skipped: number }>('/api/approvals/bulk-apply-safe', {
        method: 'POST', body: JSON.stringify({ minConfidence: 85, actor: 'ui' }),
      });
      setBulkResult(res);
      await load();
    } finally { setBulking(false); }
  }

  async function approveSelected() {
    setBulking(true);
    try {
      await wapi('/api/approvals/bulk-apply', {
        method: 'POST', body: JSON.stringify({ queueIds: selectedIds, actor: 'ui' }),
      });
      setSelectedIds([]);
      await load();
    } finally { setBulking(false); }
  }

  // ── Keyboard shortcuts ────────────────────────────────────────────────────────

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey) return;
      const items = pagedItemsRef.current;
      const fId   = focusedItemIdRef.current;
      const idx   = fId ? items.findIndex(i => i.id === fId) : -1;

      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        const next = items[idx === -1 ? 0 : Math.min(idx + 1, items.length - 1)];
        if (next) setFocusedItemId(next.id);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        if (idx > 0) setFocusedItemId(items[idx - 1].id);
      } else if (e.key === 'a' && fId) {
        approveItem(fId);
      } else if (e.key === 'r' && fId) {
        rejectItem(fId);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [approveItem, rejectItem]);

  // ── Render ────────────────────────────────────────────────────────────────────

  if (loading) return <div className="py-20 text-center text-sm text-editorial-muted">Loading queue…</div>;

  return (
    <div className="max-w-5xl pb-4">

      {/* Header */}
      <div className="flex items-center justify-between mb-1">
        <h2 className="editorial-heading text-xl">Review Queue</h2>
        <button className="flex items-center gap-1.5 text-xs text-editorial-muted border border-cream-border rounded px-3 py-1.5 hover:bg-cream-dark transition-colors">
          <Download size={12} /> Export
        </button>
      </div>

      {/* Summary */}
      <p className="text-sm text-editorial-muted mb-4">
        {totalPending > 0
          ? <>{totalPending} pending{oldestItem ? <> &middot; oldest {timeAgo(oldestItem.createdAt)}</> : null}</>
          : 'Nothing pending'}
        {brand && <span className="text-rust font-medium"> · {brand}</span>}
      </p>

      {/* Field type pills */}
      {uniqueFields.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap mb-3">
          <button onClick={() => setFieldFilter('all')}
            className={`text-2xs px-2.5 py-1 rounded-full border transition-colors ${
              fieldFilter === 'all' ? 'bg-navy text-white border-navy' : 'border-cream-border text-editorial-muted bg-cream hover:bg-cream-dark'
            }`}>
            All
          </button>
          {uniqueFields.map(f => (
            <button key={f} onClick={() => setFieldFilter(fieldFilter === f ? 'all' : f)}
              className={`text-2xs px-2.5 py-1 rounded-full border transition-colors ${
                fieldFilter === f ? 'bg-navy text-white border-navy' : 'border-cream-border text-editorial-muted bg-cream hover:bg-cream-dark'
              }`}>
              {humanField(f)}
            </button>
          ))}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <button onClick={bulkApproveAll} disabled={bulking || totalPending === 0}
          className="flex items-center gap-1.5 bg-rust hover:bg-rust-dark text-white text-xs font-semibold px-3 py-2 rounded transition-colors disabled:opacity-50">
          {bulking ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
          Approve all
        </button>
        {selectedIds.length > 0 && (
          <button onClick={approveSelected} disabled={bulking}
            className="flex items-center gap-1.5 bg-navy text-white text-xs font-semibold px-3 py-2 rounded transition-colors disabled:opacity-60">
            {bulking ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
            Approve selected ({selectedIds.length})
          </button>
        )}

        {/* Group-by toggle */}
        <div className="flex items-center border border-cream-border rounded overflow-hidden text-xs">
          <button onClick={() => setGroupBy('product')}
            className={`px-3 py-1.5 transition-colors ${groupBy === 'product' ? 'bg-navy text-white' : 'text-editorial-muted hover:bg-cream-dark'}`}>
            By product
          </button>
          <button onClick={() => setGroupBy('field')}
            className={`px-3 py-1.5 border-l border-cream-border transition-colors ${groupBy === 'field' ? 'bg-navy text-white' : 'text-editorial-muted hover:bg-cream-dark'}`}>
            By field
          </button>
        </div>

        <div className="flex items-center gap-1.5 ml-auto bg-cream border border-cream-border rounded px-2.5 py-1.5">
          <Search size={12} className="text-editorial-muted/50 shrink-0" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="product or field…"
            className="text-xs outline-none bg-transparent text-editorial-text placeholder:text-editorial-muted/40 w-32" />
          {search && <button onClick={() => setSearch('')} className="text-editorial-muted/40 hover:text-navy"><X size={11} /></button>}
        </div>
        <button onClick={load} className="p-1.5 text-editorial-muted hover:text-navy transition-colors" title="Refresh">
          <RefreshCw size={12} />
        </button>
      </div>

      {/* Bulk result */}
      {bulkResult && (
        <div className="flex items-center gap-2 px-4 py-2 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-700 mb-3">
          <Check size={12} /> Applied {bulkResult.applied} · skipped {bulkResult.skipped}
          <button onClick={() => setBulkResult(null)} className="ml-auto"><X size={12} /></button>
        </div>
      )}

      {/* Empty */}
      {pagedGroups.length === 0 && (
        <div className="bg-white rounded border border-cream-border p-14 text-center">
          <h3 className="editorial-heading text-base mb-1">{totalPending === 0 ? 'All caught up!' : 'No matches'}</h3>
          <p className="text-sm text-editorial-muted">
            {totalPending === 0 ? 'No pending changes to review.' : 'Try clearing filters.'}
          </p>
        </div>
      )}

      {/* Table */}
      {pagedGroups.length > 0 && (
        <div className="bg-white rounded border border-cream-border overflow-hidden">

          {/* Column headers */}
          <div className="grid items-center gap-3 px-4 py-2 bg-cream-dark border-b border-cream-border text-2xs font-medium text-editorial-muted"
            style={{ gridTemplateColumns: COL }}>
            <input type="checkbox" checked={allPageSelected} onChange={toggleAll} className="accent-navy w-3.5 h-3.5" />
            <span>{groupBy === 'product' ? 'Field' : 'Product'}</span>
            <span>Current</span>
            <span>Proposed</span>
            <span className="text-right text-2xs text-editorial-muted/40">A approve · R reject</span>
          </div>

          {pagedGroups.map(group => (
            <GroupBlock
              key={group.key}
              group={group}
              groupBy={groupBy}
              selectedIds={selectedIds}
              focusedItemId={focusedItemId}
              onToggleItem={toggleSelect}
              onFocusItem={setFocusedItemId}
              bulking={bulking}
              onApproveAll={async () => {
                setBulking(true);
                await wapi('/api/approvals/bulk-apply', {
                  method: 'POST',
                  body: JSON.stringify({ queueIds: group.items.map(i => i.id), actor: 'ui' }),
                });
                setBulking(false);
                await load();
              }}
              onApproveItem={approveItem}
              onRejectItem={rejectItem}
              onEditItem={editItem}
            />
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-3 text-xs text-editorial-muted">
          <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0}
            className="px-3 py-1.5 border border-cream-border rounded hover:bg-cream-dark transition-colors disabled:opacity-30">
            ← Previous
          </button>
          <span>Page {page + 1} of {totalPages} · {filteredItems.length} changes</span>
          <button onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))} disabled={page === totalPages - 1}
            className="px-3 py-1.5 border border-cream-border rounded hover:bg-cream-dark transition-colors disabled:opacity-30">
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Group Block ──────────────────────────────────────────────────────────────

function GroupBlock({
  group, groupBy, selectedIds, focusedItemId,
  onToggleItem, onFocusItem, bulking,
  onApproveAll, onApproveItem, onRejectItem, onEditItem,
}: {
  group:         DisplayGroup;
  groupBy:       GroupByMode;
  selectedIds:   string[];
  focusedItemId: string | null;
  onToggleItem:  (id: string) => void;
  onFocusItem:   (id: string) => void;
  bulking:       boolean;
  onApproveAll:  () => Promise<void>;
  onApproveItem: (id: string) => Promise<void>;
  onRejectItem:  (id: string) => Promise<void>;
  onEditItem:    (id: string, val: string) => Promise<void>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const allInGroup = group.items.length > 0 && group.items.every(i => selectedIds.includes(i.id));

  return (
    <>
      <div className="flex items-center gap-3 px-4 py-2 bg-cream-dark/50 border-b border-cream-border/80">
        <input type="checkbox" checked={allInGroup}
          onChange={() => group.items.forEach(i => onToggleItem(i.id))}
          className="accent-navy w-3.5 h-3.5 shrink-0" />
        <button onClick={() => setCollapsed(c => !c)}
          className="flex items-center gap-2 flex-1 min-w-0 text-left">
          <span className="text-xs font-semibold text-navy truncate">{group.title}</span>
          {group.subtitle && (
            <span className="text-2xs text-editorial-muted bg-cream border border-cream-border px-1.5 py-0.5 rounded shrink-0">
              {group.subtitle}
            </span>
          )}
          <span className="text-2xs text-editorial-muted shrink-0">
            {group.itemCount} change{group.itemCount !== 1 ? 's' : ''}
          </span>
          {collapsed
            ? <ChevronRight size={12} className="text-editorial-muted shrink-0" />
            : <ChevronDown  size={12} className="text-editorial-muted shrink-0" />
          }
        </button>
        <button onClick={onApproveAll} disabled={bulking}
          className="text-xs text-rust font-semibold hover:underline disabled:opacity-50 shrink-0">
          Approve All
        </button>
      </div>

      {!collapsed && group.items.map(item => (
        <ItemRow
          key={item.id}
          item={item}
          groupBy={groupBy}
          checked={selectedIds.includes(item.id)}
          focused={focusedItemId === item.id}
          onSelect={() => onToggleItem(item.id)}
          onFocus={() => onFocusItem(item.id)}
          onApprove={() => onApproveItem(item.id)}
          onReject={() => onRejectItem(item.id)}
          onEdit={val => onEditItem(item.id, val)}
        />
      ))}
    </>
  );
}

// ─── Item Row ─────────────────────────────────────────────────────────────────

function ItemRow({
  item, groupBy, checked, focused,
  onSelect, onFocus, onApprove, onReject, onEdit,
}: {
  item:      FlatItem;
  groupBy:   GroupByMode;
  checked:   boolean;
  focused:   boolean;
  onSelect:  () => void;
  onFocus:   () => void;
  onApprove: () => void;
  onReject:  () => void;
  onEdit:    (v: string) => Promise<void>;
}) {
  const [acting, setActing]   = useState(false);
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState(fmtVal(item.suggestion.proposedValue));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (editing) textareaRef.current?.focus(); }, [editing]);

  const label    = groupBy === 'product' ? humanField(item.suggestion.field) : item.productTitle;
  const sublabel = groupBy === 'field'   ? (item.productType || '')           : '';

  async function act(fn: () => void | Promise<void>) {
    setActing(true);
    try { await fn(); } finally { setActing(false); }
  }

  return (
    <div
      onClick={onFocus}
      className={`grid items-start gap-3 px-4 py-2 border-b border-cream-border/40 transition-colors cursor-pointer ${
        focused ? 'bg-navy/5' : 'hover:bg-cream-dark/20'
      } ${acting ? 'opacity-50 pointer-events-none' : ''}`}
      style={{ gridTemplateColumns: COL }}>

      <input type="checkbox" checked={checked}
        onChange={e => { e.stopPropagation(); onSelect(); }}
        className="mt-1 accent-navy w-3.5 h-3.5 shrink-0 cursor-pointer" />

      <div className="min-w-0 pt-0.5">
        <p className="text-xs font-medium text-navy truncate">{label}</p>
        {sublabel && <p className="text-2xs text-editorial-muted/60 truncate">{sublabel}</p>}
      </div>

      <p className="text-xs text-editorial-muted/40 line-through leading-relaxed pt-0.5 truncate">
        {fmtVal(item.suggestion.currentValue) || '—'}
      </p>

      {!editing ? (
        <div className="pt-0.5 min-w-0">
          <p className="text-xs text-navy leading-relaxed line-clamp-2">
            {fmtVal(item.suggestion.proposedValue)}
          </p>
          {item.suggestion.rationale && (
            <p className="text-2xs text-editorial-muted/50 italic mt-0.5 line-clamp-1">
              {item.suggestion.rationale}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-1.5 pt-0.5" onClick={e => e.stopPropagation()}>
          <textarea ref={textareaRef} value={editVal} onChange={e => setEditVal(e.target.value)} rows={3}
            className="w-full text-xs text-navy border border-rust/40 rounded px-2 py-1.5 outline-none resize-none focus:border-rust/70 bg-cream" />
          <div className="flex gap-1.5">
            <button onClick={() => act(async () => { await onEdit(editVal); setEditing(false); })}
              className="flex items-center gap-1 text-xs bg-rust text-white px-2 py-1 rounded hover:bg-rust-dark transition-colors">
              <Save size={10} /> Save
            </button>
            <button onClick={() => { setEditing(false); setEditVal(fmtVal(item.suggestion.proposedValue)); }}
              className="text-xs border border-cream-border text-editorial-text px-2 py-1 rounded hover:bg-cream-dark transition-colors">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2.5 pt-0.5 justify-end" onClick={e => e.stopPropagation()}>
        {acting ? (
          <Loader2 size={12} className="animate-spin text-editorial-muted" />
        ) : (
          <>
            <button onClick={() => act(onApprove)}
              className="text-xs text-emerald-600 hover:underline font-medium">Approve</button>
            {!editing && (
              <button onClick={() => setEditing(true)}
                className="text-editorial-muted hover:text-navy transition-colors">
                <Pencil size={11} />
              </button>
            )}
            <button onClick={() => act(onReject)}
              className="text-xs text-red-500 hover:underline">Reject</button>
          </>
        )}
      </div>
    </div>
  );
}
