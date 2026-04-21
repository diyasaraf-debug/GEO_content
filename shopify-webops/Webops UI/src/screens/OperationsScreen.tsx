import { useState, useEffect } from 'react';
import {
  Image, FileText, Tag, FolderTree, Package, ShoppingCart, ShieldCheck, Search, Play,
  ChevronDown, AlertCircle, ChevronRight, RefreshCw, CheckCircle2,
} from 'lucide-react';
import { Operation, OperationCategory } from '../types';
import { executeRun, getOperationsSummary, OperationsSummary } from '../api';

type RunCategory = 'content' | 'structure' | 'data' | 'advanced';
type RunScope = { type: 'all' } | { type: 'byType'; productType: string } | { type: 'byProduct'; productIds: string[] };

interface OpApiParams {
  categories: RunCategory[];
  scope?: RunScope;
}

const OP_PARAMS: Record<string, OpApiParams> = {
  'alt-all':           { categories: ['content'], scope: { type: 'all' } },
  'alt-by-type':       { categories: ['content'] },
  'image-upload':      { categories: ['content'] },
  'titles':            { categories: ['content'] },
  'desc-single':       { categories: ['content'] },
  'desc-combo':        { categories: ['content'] },
  'seo':               { categories: ['content'] },
  'faq':               { categories: ['content'] },
  'fill-attrs':        { categories: ['data'] },
  'ocr':               { categories: ['data'] },
  'sync-visibility':   { categories: ['data'] },
  'add-category-attrs':{ categories: ['data'] },
  'taxonomy':          { categories: ['structure'] },
  'tags':              { categories: ['structure'] },
  'collections':       { categories: ['structure'] },
  'breadcrumbs':       { categories: ['structure'] },
  'filters':           { categories: ['structure'] },
  'variant-titles':    { categories: ['structure'] },
  'inventory-sync':    { categories: ['data'] },
  'merge-variants':    { categories: ['structure'] },
  'split-variants':    { categories: ['structure'] },
  'cross-sell':        { categories: ['advanced'] },
  'bundles':           { categories: ['advanced'] },
  'discounts':         { categories: ['advanced'] },
  'multi-currency':    { categories: ['advanced'] },
  'reviews':           { categories: ['data'] },
  'duplicates':        { categories: ['structure'] },
  'inactive':          { categories: ['structure'] },
  'orphans':           { categories: ['structure'] },
};

const CATEGORIES: OperationCategory[] = [
  {
    id: 'images',
    label: 'Images',
    icon: Image,
    operations: [
      { id: 'alt-all', name: 'Generate Alt Text — All Images', desc: 'AI-generated SEO alt text for every product image across the catalog', scope: 'All products', count: 43, countLabel: 'images missing', status: 'issues', lastRun: '2d ago', pinned: true },
      { id: 'alt-by-type', name: 'Alt Text by Product Type', desc: 'Scope alt text generation to a specific product type', scope: 'By type', count: 12, countLabel: 'in Sunscreen', status: 'ready', lastRun: '5d ago' },
      { id: 'image-upload', name: 'Process New Image Uploads', desc: 'Handle recently uploaded images — compress, rename, tag', scope: 'All products', count: 7, countLabel: 'queued', status: 'ready', lastRun: '1d ago' },
    ],
  },
  {
    id: 'content',
    label: 'Content',
    icon: FileText,
    operations: [
      { id: 'titles', name: 'Standardize Product Titles', desc: 'Apply consistent structured naming format across the full catalog', scope: 'All products', count: 126, countLabel: 'products', status: 'ready', lastRun: '1d ago', pinned: true },
      { id: 'desc-single', name: 'Generate Descriptions — Single Products', desc: 'Template-based structured descriptions for individual products', scope: 'All products', count: 38, countLabel: 'outdated', status: 'issues', lastRun: '3d ago' },
      { id: 'desc-combo', name: 'Generate Descriptions — Combo / Bundles', desc: 'Descriptions tailored for kit and bundle listings', scope: 'Combo/Kit', count: 12, countLabel: 'bundles', status: 'ready', lastRun: '7d ago' },
      { id: 'seo', name: 'SEO Meta Titles + Descriptions', desc: 'Generate optimized SEO fields; targets Google rich results', scope: 'All products', count: 71, countLabel: 'missing SEO', status: 'issues', lastRun: undefined, pinned: true },
      { id: 'faq', name: 'Generate FAQ Content', desc: 'Create product FAQs linked to the brand knowledge base', scope: 'All products', count: 89, countLabel: 'without FAQs', status: 'ready', lastRun: undefined },
    ],
  },
  {
    id: 'attributes',
    label: 'Attributes & Metafields',
    icon: Tag,
    operations: [
      { id: 'fill-attrs', name: 'Fill Missing Attributes', desc: 'Auto-fill empty metafields using AI inference from product context', scope: 'All products', count: 89, countLabel: 'gaps', status: 'issues', lastRun: '1d ago', pinned: true },
      { id: 'ocr', name: 'Run OCR Extraction', desc: 'Extract structured data from product images (claims, certifications)', scope: 'OCR-gated', count: 13, countLabel: 'queued', status: 'issues', lastRun: '2d ago' },
      { id: 'sync-visibility', name: 'Sync Metafield Visibility', desc: 'Push frontend visibility settings to Shopify Storefront API', scope: 'All products', count: 126, countLabel: 'products', status: 'ready', lastRun: '6h ago' },
      { id: 'add-category-attrs', name: 'Add Category-Specific Attributes', desc: 'Extend schema with new fields required for a product type', scope: 'By type', count: 4, countLabel: 'types pending', status: 'ready', lastRun: undefined },
    ],
  },
  {
    id: 'organization',
    label: 'Organization & Taxonomy',
    icon: FolderTree,
    operations: [
      { id: 'taxonomy', name: 'Map Shopify Standard Taxonomy', desc: 'Assign Shopify Standard Product Taxonomy categories', scope: 'All products', count: 34, countLabel: 'unmapped', status: 'issues', lastRun: undefined },
      { id: 'tags', name: 'Standardize Tags', desc: 'Normalize and deduplicate product tags across catalog', scope: 'All products', count: 126, countLabel: 'products', status: 'ready', lastRun: '4d ago' },
      { id: 'collections', name: 'Assign Collections', desc: 'Auto-assign products to smart collections based on attributes', scope: 'All products', count: 28, countLabel: 'unassigned', status: 'ready', lastRun: '3d ago' },
      { id: 'breadcrumbs', name: 'Build Breadcrumb Structure', desc: 'Generate hierarchical navigation breadcrumbs via collection tree', scope: 'All products', count: 126, countLabel: 'products', status: 'none', lastRun: '1d ago' },
      { id: 'filters', name: 'Set Up Collection Filters', desc: 'Configure attribute-based filters for storefront collections', scope: 'All products', count: 6, countLabel: 'collections', status: 'ready', lastRun: undefined },
    ],
  },
  {
    id: 'variants',
    label: 'Variants & Inventory',
    icon: Package,
    operations: [
      { id: 'variant-titles', name: 'Standardize Variant Titles', desc: 'Clean and normalize variant naming across all products', scope: 'All products', count: 126, countLabel: 'products', status: 'ready', lastRun: '2d ago' },
      { id: 'inventory-sync', name: 'Validate & Sync Inventory', desc: 'Detect discrepancies and sync stock counts across variants', scope: 'All products', count: 3, countLabel: 'discrepancies', status: 'issues', lastRun: '12h ago' },
      { id: 'merge-variants', name: 'Merge Duplicate Variants', desc: 'Identify and merge identical variant entries', scope: 'All products', count: 0, countLabel: 'found', status: 'none', lastRun: '1d ago' },
      { id: 'split-variants', name: 'Split Multi-variant Products', desc: 'Separate bundle-style variants into standalone listings', scope: 'By type', count: 2, countLabel: 'flagged', status: 'ready', lastRun: undefined },
    ],
  },
  {
    id: 'commerce',
    label: 'Commerce',
    icon: ShoppingCart,
    operations: [
      { id: 'cross-sell', name: 'Set Up Cross-sells & Related Products', desc: 'Define product recommendations using attribute similarity', scope: 'All products', count: 89, countLabel: 'without links', status: 'ready', lastRun: undefined },
      { id: 'bundles', name: 'Handle Bundle / Combo Products', desc: 'Link component SKUs and set bundle pricing rules', scope: 'Combo/Kit', count: 12, countLabel: 'bundles', status: 'ready', lastRun: '5d ago' },
      { id: 'discounts', name: 'Configure Automatic Discounts', desc: 'Set up rules-based automatic discounts (no code required)', scope: 'All products', count: 3, countLabel: 'active rules', status: 'ready', lastRun: '1d ago' },
      { id: 'multi-currency', name: 'Enable Multi-currency Markets', desc: 'Set up international pricing for target markets', scope: 'Global', count: 4, countLabel: 'markets', status: 'ready', lastRun: undefined },
      { id: 'reviews', name: 'Sync Reviews Visibility', desc: 'Ensure ratings and review counts are visible on PDP', scope: 'All products', count: 126, countLabel: 'products', status: 'none', lastRun: '6h ago' },
    ],
  },
  {
    id: 'quality',
    label: 'Catalog Quality',
    icon: ShieldCheck,
    operations: [
      { id: 'duplicates', name: 'Find & Merge Duplicates', desc: 'Scan for duplicate product entries and consolidate', scope: 'All products', count: 4, countLabel: 'suspected', status: 'issues', lastRun: '3d ago' },
      { id: 'inactive', name: 'Archive Inactive Products', desc: 'Identify products with no sales or views in 90 days', scope: 'All products', count: 7, countLabel: 'flagged', status: 'issues', lastRun: '3d ago' },
      { id: 'orphans', name: 'Fix Orphaned Variants', desc: 'Resolve variants with no parent product or broken references', scope: 'All products', count: 2, countLabel: 'found', status: 'issues', lastRun: '1d ago' },
    ],
  },
];

const PINNED = CATEGORIES.flatMap((c) => c.operations).filter((o) => o.pinned);

function StatusBadge({ status, count, label }: { status: Operation['status']; count: number; label: string }) {
  if (status === 'none') return <span className="text-xs text-gray-400">—</span>;
  if (status === 'issues')
    return (
      <span className="flex items-center gap-1 text-xs font-semibold text-red-600 bg-red-50 px-2 py-0.5 rounded-full">
        <AlertCircle size={11} />
        {count} {label}
      </span>
    );
  return (
    <span className="text-xs font-medium text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
      {count} {label}
    </span>
  );
}

interface RunButtonProps {
  opId: string;
  onQueued: () => void;
}

function RunButton({ opId, onQueued }: RunButtonProps) {
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [queued, setQueued] = useState(0);

  const handleRun = async () => {
    setState('running');
    const params = OP_PARAMS[opId];
    try {
      const result = await executeRun({
        scope: params?.scope ?? { type: 'all' },
        categories: params?.categories ?? ['content'],
        dryRun: false,
        minConfidenceForAutoApply: 85,
      });
      setQueued(result.summary?.queued ?? 0);
      setState('done');
      onQueued();
      setTimeout(() => setState('idle'), 4000);
    } catch {
      setState('error');
      setTimeout(() => setState('idle'), 3000);
    }
  };

  if (state === 'done') {
    return (
      <span className="flex items-center gap-1 text-xs font-semibold text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg">
        <CheckCircle2 size={11} /> {queued > 0 ? `${queued} queued` : 'Done'}
      </span>
    );
  }
  if (state === 'error') {
    return <span className="text-xs text-red-500 font-medium px-3 py-1.5">Error</span>;
  }

  return (
    <button
      onClick={handleRun}
      disabled={state === 'running'}
      className="flex items-center gap-1.5 bg-shopify-green hover:bg-shopify-dark text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors shrink-0 disabled:opacity-60"
    >
      {state === 'running' ? (
        <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
      ) : (
        <Play size={11} />
      )}
      Run
    </button>
  );
}

function OperationRow({ op, onQueued }: { op: Operation; onQueued: () => void }) {
  return (
    <div className="flex items-center gap-4 px-4 py-3 hover:bg-gray-50 transition-colors border-b border-gray-50 last:border-0">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-gray-900">{op.name}</span>
          <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-md shrink-0">{op.scope}</span>
        </div>
        <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{op.desc}</p>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <StatusBadge status={op.status} count={op.count} label={op.countLabel} />
        {op.lastRun ? (
          <span className="text-xs text-gray-400 hidden lg:block">{op.lastRun}</span>
        ) : (
          <span className="text-xs text-gray-300 hidden lg:block">Never</span>
        )}
        <RunButton opId={op.id} onQueued={onQueued} />
      </div>
    </div>
  );
}

function PinnedCard({ op, onQueued }: { op: Operation; onQueued: () => void }) {
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [queued, setQueued] = useState(0);

  const handleRun = async () => {
    setState('running');
    const params = OP_PARAMS[op.id];
    try {
      const result = await executeRun({
        scope: params?.scope ?? { type: 'all' },
        categories: params?.categories ?? ['content'],
        dryRun: false,
        minConfidenceForAutoApply: 85,
      });
      setQueued(result.summary?.queued ?? 0);
      setState('done');
      onQueued();
      setTimeout(() => setState('idle'), 4000);
    } catch {
      setState('error');
      setTimeout(() => setState('idle'), 3000);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-red-100 shadow-sm p-4 flex flex-col gap-2 hover:border-red-200 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-semibold text-gray-900 leading-snug">{op.name}</span>
        <AlertCircle size={15} className="text-red-400 shrink-0 mt-0.5" />
      </div>
      <p className="text-xs text-gray-400 leading-relaxed flex-1">{op.desc}</p>
      <div className="flex items-center justify-between mt-1">
        <span className="text-xs font-bold text-red-600">{op.count} {op.countLabel}</span>
        {state === 'done' ? (
          <span className="flex items-center gap-1 text-xs font-semibold text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg">
            <CheckCircle2 size={11} /> {queued > 0 ? `${queued} queued` : 'Done'}
          </span>
        ) : (
          <button
            onClick={handleRun}
            disabled={state === 'running'}
            className="flex items-center gap-1.5 bg-shopify-green hover:bg-shopify-dark text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors disabled:opacity-60"
          >
            {state === 'running' ? <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <Play size={11} />}
            Run Now
          </button>
        )}
      </div>
    </div>
  );
}

export default function OperationsScreen() {
  const [search, setSearch] = useState('');
  const [openCategories, setOpenCategories] = useState<string[]>(CATEGORIES.map((c) => c.id));
  const [summary, setSummary] = useState<OperationsSummary | null>(null);

  const loadSummary = async () => {
    try {
      const s = await getOperationsSummary();
      setSummary(s);
    } catch {
      // backend not running — no badge
    }
  };

  useEffect(() => { loadSummary(); }, []);

  const toggleCategory = (id: string) =>
    setOpenCategories((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);

  const filtered = search.trim()
    ? CATEGORIES.map((c) => ({ ...c, operations: c.operations.filter((o) => o.name.toLowerCase().includes(search.toLowerCase()) || o.desc.toLowerCase().includes(search.toLowerCase())) })).filter((c) => c.operations.length > 0)
    : CATEGORIES;

  const totalIssues = CATEGORIES.flatMap((c) => c.operations).filter((o) => o.status === 'issues').length;

  return (
    <div className="max-w-4xl mx-auto px-6 py-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Operations</h1>
          <p className="text-sm text-gray-500 mt-0.5">Run bulk updates and AI operations across your catalog</p>
        </div>
        <div className="flex items-center gap-3">
          {summary?.approvalQueue.pending != null && summary.approvalQueue.pending > 0 && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-100 px-3 py-1.5 rounded-lg">
              <RefreshCw size={12} />
              {summary.approvalQueue.pending} changes pending review
            </span>
          )}
          {totalIssues > 0 && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-red-600 bg-red-50 border border-red-100 px-3 py-1.5 rounded-lg">
              <AlertCircle size={13} />
              {totalIssues} operations need attention
            </span>
          )}
        </div>
      </div>

      {PINNED.length > 0 && !search && (
        <div className="mb-6">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-2.5 flex items-center gap-2">
            <AlertCircle size={12} className="text-red-400" />
            Action Required
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {PINNED.map((op) => (
              <PinnedCard key={op.id} op={op} onQueued={loadSummary} />
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 mb-4">
        <div className="flex items-center gap-2 flex-1 bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-sm">
          <Search size={14} className="text-gray-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search operations..."
            className="text-sm outline-none flex-1 bg-transparent text-gray-700 placeholder-gray-400"
          />
        </div>
        <button className="flex items-center gap-1 text-xs border border-gray-200 text-gray-600 px-3 py-2 rounded-lg hover:bg-gray-50 bg-white shadow-sm">
          All categories <ChevronDown size={12} />
        </button>
      </div>

      <div className="space-y-3">
        {filtered.map(({ id, label, icon: Icon, operations }) => (
          <div key={id} className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <button
              onClick={() => toggleCategory(id)}
              className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors text-left border-b border-gray-100"
            >
              <div className="w-7 h-7 rounded-lg bg-gray-100 flex items-center justify-center shrink-0">
                <Icon size={14} className="text-gray-500" />
              </div>
              <span className="text-sm font-semibold text-gray-800 flex-1">{label}</span>
              <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                {operations.length} operations
              </span>
              {operations.some((o) => o.status === 'issues') && (
                <span className="flex items-center gap-1 text-xs text-red-500 bg-red-50 px-2 py-0.5 rounded-full">
                  <AlertCircle size={10} />
                  {operations.filter((o) => o.status === 'issues').length} issues
                </span>
              )}
              {openCategories.includes(id) ? (
                <ChevronDown size={14} className="text-gray-400 shrink-0" />
              ) : (
                <ChevronRight size={14} className="text-gray-400 shrink-0" />
              )}
            </button>
            {openCategories.includes(id) && (
              <div>
                {operations.map((op) => (
                  <OperationRow key={op.id} op={op} onQueued={loadSummary} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
