import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Check, Pencil, X,
  ChevronDown, ChevronRight,
  RefreshCw, Zap, Loader2, Save, Search, Download, Info,
} from 'lucide-react';
import { wapi, fmtVal, timeAgo, type ProductQueueGroup, type QueueItem } from '../webops-api';
import { getMockQueue } from '../webops-mock';

// ─── Field label helpers ───────────────────────────────────────────────────────

const FIELD_LABELS: Record<string, string> = {
  title:               'Product Title',
  descriptionHtml:     'Product Description',
  seoTitle:            'SEO Title',
  seoDescription:      'SEO Description',
  sptCategory:         'SPT Category',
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

function humanizeToken(v: string): string {
  return v
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function humanField(f: string): string {
  if (f.startsWith('variant:')) {
    if (f.endsWith(':title')) return 'Variant Title';
    if (f.endsWith(':weight')) return 'Variant Weight';
    if (f.endsWith(':barcode')) return 'Variant Barcode';
  }
  if (f.includes('.')) {
    const parts = f.split('.');
    return humanizeToken(parts[parts.length - 1]);
  }
  return FIELD_LABELS[f]
    ?? humanizeToken(f.replace(/html$/i, '').trim());
}

// ─── Scope + chip classification ──────────────────────────────────────────────

type EntityScope = 'product' | 'variant' | 'collection';

const SCOPE_LABELS: Record<EntityScope, string> = {
  product:    'Product',
  variant:    'Variant',
  collection: 'Collection',
};

const CHIP_LABELS: Record<string, string> = {
  title:           'Title',
  description:     'Description',
  seoTitle:        'SEO Title',
  seoDescription:  'SEO Description',
  sptCategory:     'SPT Category',
  altText:         'Alt Text',
  metafields:      'Metafields',
  weight:          'Weight',
  barcode:         'Barcode',
  variantTitle:    'Title',
  combinedListing: 'Combined Listing',
  sizeMerge:       'Size Merge',
};

function classifyScope(field: string, entityType: string): EntityScope {
  if (entityType === 'variant' || field.startsWith('variant:')) return 'variant';
  if (field === 'combined_listing' || field === 'size_merge') return 'collection';
  return 'product';
}

function classifyChip(field: string, entityType: string): string {
  if (entityType === 'image') return 'altText';
  if (field.startsWith('variant:')) {
    if (field.endsWith(':weight'))  return 'weight';
    if (field.endsWith(':barcode')) return 'barcode';
    return 'variantTitle';
  }
  if (field === 'combined_listing') return 'combinedListing';
  if (field === 'size_merge')       return 'sizeMerge';
  if (field === 'title')            return 'title';
  if (field === 'descriptionHtml')  return 'description';
  if (field === 'seoTitle')         return 'seoTitle';
  if (field === 'seoDescription')   return 'seoDescription';
  if (field === 'sptCategory')      return 'sptCategory';
  return 'metafields';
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

const PAGE_SIZE = 10;

export default function ReviewScreen({ onQueueChange, brand }: Props) {
  const [groups, setGroups]           = useState<ProductQueueGroup[]>([]);
  const [loading, setLoading]         = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulking, setBulking]         = useState(false);
  const [bulkResult, setBulkResult]   = useState<{ applied: number; skipped: number } | null>(null);
  const [search, setSearch]           = useState('');
  const [scope, setScope]             = useState<EntityScope>('product');
  const [chipFilter, setChipFilter]   = useState('all');
  const [groupBy, setGroupBy]         = useState<GroupByMode>('product');
  // Default ON: hide products that come from installed Shopify apps
  // (shipping protection, tip jars, gift wrap, etc.) — they have many
  // junk variants that the AI shouldn't be auto-editing. User can opt
  // back in via the toggle if they actually want to review these.
  const [hideInstalledApps, setHideInstalledApps] = useState(true);
  const [page, setPage]               = useState(0);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);

  const pagedItemsRef    = useRef<FlatItem[]>([]);
  const focusedItemIdRef = useRef<string | null>(null);

  // ── Load ──────────────────────────────────────────────────────────────────────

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

  const totalPending = groups.reduce((s, g) => s + g.itemCount, 0);
  const oldestItem   = allFlatItems.length
    ? allFlatItems.reduce((a, b) => new Date(a.createdAt) < new Date(b.createdAt) ? a : b)
    : null;

  const scopeCounts: Record<EntityScope, number> = { product: 0, variant: 0, collection: 0 };
  for (const item of allFlatItems) {
    scopeCounts[classifyScope(item.suggestion.field, String(item.suggestion.entityType ?? ''))]++;
  }

  const itemsInScope = allFlatItems.filter(item =>
    classifyScope(item.suggestion.field, String(item.suggestion.entityType ?? '')) === scope
  );
  const chipCounts = new Map<string, number>();
  for (const item of itemsInScope) {
    const k = classifyChip(item.suggestion.field, String(item.suggestion.entityType ?? ''));
    chipCounts.set(k, (chipCounts.get(k) ?? 0) + 1);
  }
  const chipsForScope = [...chipCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => ({ key: k, label: CHIP_LABELS[k] ?? humanField(k), count: n }));

  // Title patterns that indicate an installed Shopify app (shipping
  // protection, tip jars, gift wrap, etc.). The "products" these apps add
  // to the catalog are not real merchandise — they shouldn't be reviewed.
  const INSTALLED_APP_PATTERNS = /(monster-|ship\s*protect|shipping\s*protection|order\s*defender|route\b|tip\s*jar|gift\s*wrap|seal\s*subscriptions?|sticky\s*add)/i;

  const filteredItems = itemsInScope.filter(item => {
    if (hideInstalledApps && INSTALLED_APP_PATTERNS.test(item.productTitle)) return false;
    if (chipFilter !== 'all') {
      const k = classifyChip(item.suggestion.field, String(item.suggestion.entityType ?? ''));
      if (k !== chipFilter) return false;
    }
    if (search) {
      const q = search.toLowerCase();
      if (!item.productTitle.toLowerCase().includes(q) &&
          !humanField(item.suggestion.field).toLowerCase().includes(q) &&
          !fmtVal(item.suggestion.proposedValue).toLowerCase().includes(q)) return false;
    }
    return true;
  });
  const hiddenByInstalledApps = hideInstalledApps
    ? itemsInScope.filter(i => INSTALLED_APP_PATTERNS.test(i.productTitle)).length
    : 0;

  const displayGroups = groupBy === 'product'
    ? buildProductGroups(filteredItems)
    : buildFieldGroups(filteredItems);

  const totalPages  = Math.ceil(displayGroups.length / PAGE_SIZE);
  const pagedGroups = displayGroups.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pagedItems  = pagedGroups.flatMap(g => g.items);

  pagedItemsRef.current    = pagedItems;
  focusedItemIdRef.current = focusedItemId;

  useEffect(() => { setPage(0); }, [search, scope, chipFilter, groupBy]);
  useEffect(() => { setChipFilter('all'); }, [scope]);

  // ── Selection ──────────────────────────────────────────────────────────────────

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

      {/* Scope tabs */}
      <div className="flex items-center gap-0.5 border-b border-cream-border mb-3">
        {(['product', 'variant', 'collection'] as const).map(s => {
          const active = scope === s;
          const n = scopeCounts[s];
          return (
            <button key={s} onClick={() => setScope(s)}
              className={`text-xs font-semibold px-4 py-2 -mb-px border-b-2 transition-colors ${
                active ? 'text-navy border-navy' : 'text-editorial-muted border-transparent hover:text-navy'
              }`}>
              {SCOPE_LABELS[s]}
              <span className={`ml-1.5 text-2xs font-normal ${active ? 'text-navy/60' : 'text-editorial-muted/50'}`}>
                {n}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mb-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
        {scope === 'product' && 'Product review is for content, taxonomy, SEO, and structured field suggestions before they become live store data.'}
        {scope === 'variant' && 'Variant review is for title, barcode, and weight corrections. Most of these come from catalog cleanup or packaging-derived structure checks.'}
        {scope === 'collection' && 'Collection review is reserved for collection-structure and listing-level changes when those workflows produce queue items.'}
      </div>

      {/* Chips */}
      {chipsForScope.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap mb-3">
          <button onClick={() => setChipFilter('all')}
            className={`text-2xs px-2.5 py-1 rounded-full border transition-colors ${
              chipFilter === 'all' ? 'bg-navy text-white border-navy' : 'border-cream-border text-editorial-muted bg-cream hover:bg-cream-dark'
            }`}>
            All <span className="opacity-60 ml-0.5">{itemsInScope.length}</span>
          </button>
          {chipsForScope.map(c => (
            <button key={c.key} onClick={() => setChipFilter(chipFilter === c.key ? 'all' : c.key)}
              className={`text-2xs px-2.5 py-1 rounded-full border transition-colors ${
                chipFilter === c.key ? 'bg-navy text-white border-navy' : 'border-cream-border text-editorial-muted bg-cream hover:bg-cream-dark'
              }`}>
              {c.label} <span className="opacity-60 ml-0.5">{c.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <button onClick={bulkApproveAll} disabled={bulking || totalPending === 0}
          className="flex items-center gap-1.5 bg-rust hover:bg-rust-dark text-white text-xs font-semibold px-3 py-2 rounded transition-colors disabled:opacity-50">
          {bulking ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
          Auto-approve safe (≥85)
        </button>
        {selectedIds.length > 0 && (
          <button onClick={approveSelected} disabled={bulking}
            className="flex items-center gap-1.5 bg-navy text-white text-xs font-semibold px-3 py-2 rounded transition-colors disabled:opacity-60">
            {bulking ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
            Approve selected ({selectedIds.length})
          </button>
        )}

        {/* Select all on page */}
        <label className="flex items-center gap-1.5 text-xs text-editorial-muted cursor-pointer select-none">
          <input type="checkbox" checked={allPageSelected} onChange={toggleAll} className="accent-navy w-3 h-3" />
          Select page
        </label>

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

        {/* Hide installed-app products toggle (e.g. Monster ShipProtect, Route, Tip Jar) */}
        <label
          className="flex items-center gap-1.5 text-xs cursor-pointer select-none"
          title="Hide products from installed Shopify apps (shipping protection, tip jars, gift wrap, etc.)">
          <input
            type="checkbox"
            checked={hideInstalledApps}
            onChange={() => setHideInstalledApps(v => !v)}
            className="cursor-pointer"
          />
          <span className="text-editorial-muted">
            Hide app products
            {hiddenByInstalledApps > 0 && <span className="text-editorial-muted/50"> ({hiddenByInstalledApps} hidden)</span>}
          </span>
        </label>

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

      {/* Keyboard hint */}
      <p className="text-2xs text-editorial-muted/40 mb-3">
        Click a card to focus · <kbd className="font-mono">j/k</kbd> navigate · <kbd className="font-mono">a</kbd> approve · <kbd className="font-mono">r</kbd> reject
      </p>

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
            {totalPending === 0
              ? 'No pending changes to review.'
              : scope === 'collection'
                ? 'No collection-level changes are currently queued. Try switching scope or clearing filters.'
                : 'Try clearing filters.'}
          </p>
        </div>
      )}

      {/* Groups */}
      <div className="space-y-4">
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

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4 text-xs text-editorial-muted">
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

  return (
    <div className="bg-white rounded border border-cream-border overflow-hidden">
      {/* Group header */}
      <div className="flex items-center gap-3 px-4 py-2.5 bg-cream-dark/50 border-b border-cream-border/80">
        <button onClick={() => setCollapsed(c => !c)}
          className="flex items-center gap-2 flex-1 min-w-0 text-left">
          {collapsed
            ? <ChevronRight size={13} className="text-editorial-muted shrink-0" />
            : <ChevronDown  size={13} className="text-editorial-muted shrink-0" />
          }
          <span className="text-xs font-semibold text-navy truncate">{group.title}</span>
          {group.subtitle && (
            <span className="text-2xs text-editorial-muted bg-cream border border-cream-border px-1.5 py-0.5 rounded shrink-0">
              {group.subtitle}
            </span>
          )}
          <span className="text-2xs text-editorial-muted/60 shrink-0">
            {group.itemCount} change{group.itemCount !== 1 ? 's' : ''}
          </span>
        </button>
        <button onClick={onApproveAll} disabled={bulking}
          className="text-xs text-rust font-semibold hover:underline disabled:opacity-50 shrink-0">
          Approve all
        </button>
      </div>

      {/* Cards */}
      {!collapsed && (
        <div className="divide-y divide-cream-border/40">
          {group.items.map(item => (
            <SuggestionCard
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
        </div>
      )}
    </div>
  );
}

// ─── Suggestion Card ──────────────────────────────────────────────────────────

type HistoryEntry = { id: string; timestamp: string; suggestion?: { proposedValue?: unknown } };

function SuggestionCard({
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
  const [acting, setActing]         = useState(false);
  const [editing, setEditing]       = useState(false);
  const [editVal, setEditVal]       = useState(fmtVal(item.suggestion.proposedValue));
  const [showInfo, setShowInfo]     = useState(false);
  const [historyOpen, setHistoryOpen]   = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryEntry[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { if (editing) textareaRef.current?.focus(); }, [editing]);

  const currentStr = fmtVal(item.suggestion.currentValue);
  const isEmpty    = !item.suggestion.currentValue || currentStr === '—';
  const verb       = isEmpty ? 'Set' : 'Update';
  const conf       = item.suggestion.confidence ?? 0;

  const dotColor = conf >= 85 ? 'bg-emerald-500' : conf >= 60 ? 'bg-amber-400' : 'bg-red-400';
  const label    = groupBy === 'product' ? humanField(item.suggestion.field) : item.productTitle;
  const fieldPath = item.suggestion.field.startsWith('variant:')
    ? item.suggestion.field.replace(/^variant:[^:]+:/, 'variant.')
    : item.suggestion.field;

  async function act(fn: () => void | Promise<void>) {
    setActing(true);
    try { await fn(); } finally { setActing(false); }
  }

  async function toggleHistory() {
    const opening = !historyOpen;
    setHistoryOpen(opening);
    if (opening && historyItems === null) {
      setHistoryLoading(true);
      try {
        const params = new URLSearchParams({
          entityId: item.suggestion.entityId,
          field:    item.suggestion.field,
          action:   'suggestion_replaced',
          limit:    '5',
        });
        const data = await wapi<{ entries: HistoryEntry[] }>(`/api/audit-log?${params}`);
        setHistoryItems(data?.entries ?? []);
      } catch {
        setHistoryItems([]);
      } finally {
        setHistoryLoading(false);
      }
    }
  }

  return (
    <div
      onClick={onFocus}
      className={`px-4 py-3 transition-colors cursor-pointer ${
        focused ? 'bg-navy/5' : 'hover:bg-cream-dark/20'
      } ${acting ? 'opacity-50 pointer-events-none' : ''}`}>

      <div className="flex items-start gap-3">

        {/* Checkbox */}
        <input type="checkbox" checked={checked}
          onChange={e => { e.stopPropagation(); onSelect(); }}
          className="mt-1 accent-navy w-3.5 h-3.5 shrink-0 cursor-pointer" />

        <div className="flex-1 min-w-0">

          {/* Top row: verb + field + confidence dot + info icon */}
          <div className="flex items-center gap-2 mb-2">
            <span className={`text-2xs font-semibold px-1.5 py-0.5 rounded shrink-0 ${
              isEmpty
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}>
              {verb}
            </span>

            <span className="text-xs font-medium text-navy truncate">{label}</span>
            <span className="text-2xs font-mono text-editorial-muted/45 truncate">{fieldPath}</span>

            <div className="ml-auto flex items-center gap-2 shrink-0" onClick={e => e.stopPropagation()}>
              {/* Confidence dot */}
              <div
                className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`}
                title={`Confidence: ${conf}%`}
              />
              {/* Info icon */}
              <button
                onClick={() => setShowInfo(s => !s)}
                className={`transition-colors ${showInfo ? 'text-navy' : 'text-editorial-muted/30 hover:text-editorial-muted'}`}
                title="Show rationale">
                <Info size={12} />
              </button>
            </div>
          </div>

          {/* Info panel (confidence + rationale) */}
          {showInfo && (
            <div className="mb-2.5 px-2.5 py-2 bg-cream-dark rounded text-2xs text-editorial-muted space-y-0.5">
              <div className="flex items-center gap-1.5">
                <div className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                <span className="font-medium">Confidence: {conf}%</span>
              </div>
              {item.suggestion.rationale && (
                <p className="text-editorial-muted/70 leading-relaxed">{item.suggestion.rationale}</p>
              )}
            </div>
          )}

          {/* Proposed value */}
          {!editing ? (
            <p className="text-xs text-navy leading-relaxed mb-1.5 whitespace-pre-line line-clamp-4">
              {fmtVal(item.suggestion.proposedValue)}
            </p>
          ) : (
            <div className="space-y-1.5 mb-1.5" onClick={e => e.stopPropagation()}>
              <textarea ref={textareaRef} value={editVal} onChange={e => setEditVal(e.target.value)} rows={4}
                className="w-full text-xs text-navy border border-rust/40 rounded px-2 py-1.5 outline-none resize-none focus:border-rust/70 bg-cream" />
              <div className="flex gap-1.5">
                <button onClick={() => act(async () => { await onEdit(editVal); setEditing(false); })}
                  className="flex items-center gap-1 text-xs bg-rust text-white px-2.5 py-1 rounded hover:bg-rust-dark transition-colors">
                  <Save size={10} /> Save
                </button>
                <button onClick={() => { setEditing(false); setEditVal(fmtVal(item.suggestion.proposedValue)); }}
                  className="text-xs border border-cream-border text-editorial-text px-2.5 py-1 rounded hover:bg-cream-dark transition-colors">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Current value (struck-through, only when non-empty) */}
          {!isEmpty && !editing && (
            <p className="text-2xs text-editorial-muted/40 line-through leading-relaxed mb-2 truncate">
              was: {currentStr}
            </p>
          )}

          {/* Footer: history disclosure + actions */}
          <div className="flex items-center gap-3 mt-1" onClick={e => e.stopPropagation()}>

            {/* History toggle */}
            <button onClick={toggleHistory}
              className="flex items-center gap-1 text-2xs text-editorial-muted/40 hover:text-editorial-muted transition-colors">
              {historyOpen
                ? <ChevronDown size={10} />
                : <ChevronRight size={10} />}
              previous proposals
            </button>

            {/* Actions */}
            <div className="ml-auto flex items-center gap-3">
              {acting ? (
                <Loader2 size={12} className="animate-spin text-editorial-muted" />
              ) : (
                <>
                  <button onClick={() => act(onApprove)}
                    className="text-xs text-emerald-600 hover:text-emerald-700 font-medium transition-colors">
                    Approve
                  </button>
                  {!editing && (
                    <button onClick={() => setEditing(true)}
                      className="text-editorial-muted/40 hover:text-navy transition-colors">
                      <Pencil size={11} />
                    </button>
                  )}
                  <button onClick={() => act(onReject)}
                    className="text-xs text-red-400 hover:text-red-600 transition-colors">
                    Reject
                  </button>
                </>
              )}
            </div>
          </div>

          {/* History entries */}
          {historyOpen && (
            <div className="mt-2 space-y-1">
              {historyLoading && (
                <p className="text-2xs text-editorial-muted/40 italic">Loading…</p>
              )}
              {!historyLoading && historyItems !== null && historyItems.length === 0 && (
                <p className="text-2xs text-editorial-muted/40 italic">No previous proposals recorded.</p>
              )}
              {!historyLoading && historyItems?.map(h => (
                <div key={h.id} className="flex items-start justify-between gap-2 px-2.5 py-1.5 bg-cream rounded text-2xs text-editorial-muted/60">
                  <span className="line-clamp-2 leading-relaxed">
                    {fmtVal(h.suggestion?.proposedValue) || '—'}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">{timeAgo(h.timestamp)}</span>
                </div>
              ))}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
