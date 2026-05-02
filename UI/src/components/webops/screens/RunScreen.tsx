import { useEffect, useState } from 'react';
import {
  Image, FileText, Tag, FolderTree, Package, ShoppingCart, ShieldCheck, Settings,
  Search, Play, ChevronDown, ChevronRight, AlertTriangle, CheckCircle2,
  Loader2, ArrowRight, X, BookOpen,
} from 'lucide-react';
import { wapi, type AsyncRunStatus, type OperationsSummary, type RunSession, type RunOperation } from '../webops-api';
import MutationActions from './MutationActions';

// ─── Live operation counts (replaces hardcoded numbers in CATEGORIES) ─────
type LiveOpCount = { count: number; label: string; status: 'issues' | 'ready' | 'none' };
type LiveCountsResponse = {
  brand: string;
  totals: { products: number; images: number; variants: number; collections: number };
  byOperation: Record<string, LiveOpCount>;
  generatedAt: string;
};

// ─── Types ────────────────────────────────────────────────────────────────────

type OpStatus = 'issues' | 'ready' | 'none';

interface Operation {
  id: string;
  name: string;
  desc: string;
  scope: string;          // kept for reference, not rendered
  count: number;
  countLabel: string;
  status: OpStatus;
  lastRun?: string;
  lastRunCount?: number;
  pinned?: boolean;
  apiCategories: RunOperation[];
  geminiPowered?: boolean;
  shopifyAction?: boolean;
  comingSoon?: boolean;
  kbPush?: boolean;
}

interface Category {
  id: string;
  label: string;
  icon: React.ElementType;
  operations: Operation[];
}

function describeOperationOutcome(op: Operation): string {
  if (op.kbPush) return 'Previews generated changes first. Can also push approved FAQ content into KB drafts.';
  if (op.shopifyAction) return 'Previews changes first. Confirm Apply can update live Shopify data.';
  return 'Previews suggested changes first. Confirm Apply can queue or apply updates based on review rules.';
}

function operationModeLabel(op: Operation): string {
  if (op.shopifyAction) return 'Live store capable';
  if (op.geminiPowered) return 'AI-generated';
  return 'Workflow-generated';
}

// ─── Scope options ─────────────────────────────────────────────────────────────

const SCOPE_OPTIONS = [
  { value: 'all',         label: 'All products' },
  { value: 'Sunscreen',   label: 'Sunscreen'    },
  { value: 'Face Wash',   label: 'Face Wash'    },
  { value: 'Serum',       label: 'Serum'        },
  { value: 'Moisturiser', label: 'Moisturiser'  },
  { value: 'Toner',       label: 'Toner'        },
  { value: 'Hair Care',   label: 'Hair Care'    },
  { value: 'Body Care',   label: 'Body Care'    },
  { value: 'Combo/Kit',   label: 'Combo / Kit'  },
];

// ─── Operations data ──────────────────────────────────────────────────────────

const CATEGORIES: Category[] = [
  {
    id: 'images', label: 'Images', icon: Image,
    operations: [
      { id: 'alt-all',      name: 'Generate Alt Text — All Images',   desc: 'AI-generated SEO alt text for every product image',     scope: 'All products', count: 43,  countLabel: 'missing',      status: 'issues', lastRun: '2d ago',  lastRunCount: 43,  pinned: true,  apiCategories: ['image_alt_text'], geminiPowered: true, shopifyAction: true },
      { id: 'alt-by-type',  name: 'Alt Text by Product Type',         desc: 'Scope alt text generation to a specific product type',  scope: 'By type',      count: 12,  countLabel: 'in Sunscreen', status: 'ready',  lastRun: '5d ago',                               apiCategories: ['image_alt_text'], geminiPowered: true },
      { id: 'image-upload', name: 'Process New Image Uploads',        desc: 'Compress, rename and tag recently uploaded images',     scope: 'All products', count: 7,   countLabel: 'queued',       status: 'ready',  lastRun: '1d ago',                               apiCategories: ['data'] },
    ],
  },
  {
    id: 'content', label: 'Content', icon: FileText,
    operations: [
      { id: 'titles',      name: 'Standardize Product Titles',        desc: 'Consistent structured naming format across the catalog',  scope: 'All products', count: 126, countLabel: 'products',    status: 'ready',  lastRun: '1d ago',                   pinned: true,  apiCategories: ['content'], geminiPowered: true },
      { id: 'desc-single', name: 'Generate Descriptions — Single',    desc: 'Template-based structured descriptions for single SKUs',  scope: 'All products', count: 38,  countLabel: 'outdated',    status: 'issues', lastRun: '3d ago',  lastRunCount: 38,                apiCategories: ['content'], geminiPowered: true },
      { id: 'desc-combo',  name: 'Generate Descriptions — Combo',     desc: 'Descriptions tailored for kit and bundle listings',       scope: 'Combo/Kit',    count: 12,  countLabel: 'bundles',     status: 'ready',  lastRun: '7d ago',                               apiCategories: ['content'], geminiPowered: true },
      { id: 'seo',         name: 'SEO Meta Titles + Descriptions',    desc: 'Optimised SEO fields targeting Google rich results',      scope: 'All products', count: 71,  countLabel: 'missing SEO', status: 'issues',                                  pinned: true,  apiCategories: ['meta_title', 'meta_description'], geminiPowered: true },
      { id: 'faq',         name: 'Generate FAQ / KB Content',         desc: 'Product FAQs + knowledge base linked to brand context',   scope: 'All products', count: 89,  countLabel: 'without FAQs',status: 'ready',                                               apiCategories: ['content'], geminiPowered: true, kbPush: true },
    ],
  },
  {
    id: 'attributes', label: 'Attributes & Metafields', icon: Tag,
    operations: [
      { id: 'fill-attrs',        name: 'Fill Missing Attributes',           desc: 'AI inference from product context via Gemini',           scope: 'All products', count: 89,  countLabel: 'gaps',          status: 'issues', lastRun: '1d ago',  lastRunCount: 89, pinned: true,  apiCategories: ['data'],      geminiPowered: true },
      { id: 'ocr',               name: 'Run OCR Extraction',                desc: 'Extract structured data from product images (claims)',    scope: 'OCR-gated',    count: 13,  countLabel: 'queued',        status: 'issues', lastRun: '2d ago',  lastRunCount: 13,                apiCategories: ['advanced'] },
      { id: 'sync-visibility',   name: 'Sync Metafield Visibility',         desc: 'Push frontend visibility settings to Storefront API',    scope: 'All products', count: 126, countLabel: 'products',      status: 'ready',  lastRun: '4h ago',                               apiCategories: ['structure'], shopifyAction: true, comingSoon: true },
      { id: 'add-category-attrs',name: 'Add Category-Specific Attributes',  desc: 'Extend schema with new fields for a product type',       scope: 'By type',      count: 4,   countLabel: 'types pending', status: 'ready',                                              apiCategories: ['structure'] },
    ],
  },
  {
    id: 'organization', label: 'Organization & Taxonomy', icon: FolderTree,
    operations: [
      { id: 'taxonomy',    name: 'Map Shopify Standard Taxonomy',    desc: 'Assign Shopify Standard Product Taxonomy categories',     scope: 'All products', count: 34,  countLabel: 'unmapped',    status: 'issues',               apiCategories: ['structure'], shopifyAction: true },
      { id: 'tags',        name: 'Standardize Tags',                 desc: 'Normalize and deduplicate product tags across catalog',   scope: 'All products', count: 126, countLabel: 'products',    status: 'ready',  lastRun: '4d ago', apiCategories: ['structure'] },
      { id: 'collections', name: 'Assign Collections',               desc: 'Auto-assign products to smart collections by attributes', scope: 'All products', count: 28,  countLabel: 'unassigned',  status: 'ready',  lastRun: '3d ago', apiCategories: ['structure'], shopifyAction: true, comingSoon: true },
      { id: 'breadcrumbs', name: 'Build Breadcrumb Structure',       desc: 'Hierarchical navigation breadcrumbs via collection tree', scope: 'All products', count: 126, countLabel: 'products',    status: 'none',   lastRun: '1d ago', apiCategories: ['breadcrumbs'] },
      { id: 'filters',     name: 'Set Up Collection Filters',        desc: 'Configure attribute-based filters for storefront',        scope: 'All products', count: 6,   countLabel: 'collections', status: 'ready',               apiCategories: ['structure'], shopifyAction: true, comingSoon: true },
    ],
  },
  {
    id: 'variants', label: 'Variants & Inventory', icon: Package,
    operations: [
      { id: 'variant-titles', name: 'Standardize Variant Titles',    desc: 'Clean and normalize variant naming across all products', scope: 'All products', count: 126, countLabel: 'products',      status: 'ready',  lastRun: '2d ago',  apiCategories: ['structure'] },
      { id: 'inventory-sync', name: 'Validate & Sync Inventory',     desc: 'Detect discrepancies and sync stock counts',             scope: 'All products', count: 3,   countLabel: 'discrepancies', status: 'issues', lastRun: '12h ago', lastRunCount: 3, apiCategories: ['data'], shopifyAction: true },
      { id: 'merge-variants', name: 'Merge Duplicate Variants',      desc: 'Identify and merge identical variant entries',           scope: 'All products', count: 0,   countLabel: 'found',         status: 'none',   lastRun: '1d ago',  apiCategories: ['structure'], comingSoon: true },
      { id: 'split-variants', name: 'Split Multi-variant Products',  desc: 'Separate bundle-style variants into standalone listings',scope: 'By type',      count: 2,   countLabel: 'flagged',       status: 'ready',                    apiCategories: ['structure'], comingSoon: true },
    ],
  },
  {
    id: 'commerce', label: 'Commerce', icon: ShoppingCart,
    operations: [
      { id: 'cross-sell',     name: 'Set Up Cross-sells & Related',   desc: 'Product recommendations via attribute similarity',       scope: 'All products', count: 89,  countLabel: 'without links', status: 'ready',               apiCategories: ['structure'], shopifyAction: true, comingSoon: true },
      { id: 'bundles',        name: 'Handle Bundle / Combo Products', desc: 'Link component SKUs and set bundle pricing rules',       scope: 'Combo/Kit',    count: 12,  countLabel: 'bundles',       status: 'ready',  lastRun: '5d ago', apiCategories: ['structure'], comingSoon: true },
      { id: 'discounts',      name: 'Configure Automatic Discounts',  desc: 'Rules-based automatic discounts (no codes required)',    scope: 'All products', count: 3,   countLabel: 'active rules',  status: 'ready',  lastRun: '1d ago', apiCategories: ['advanced'],  shopifyAction: true, comingSoon: true },
      { id: 'multi-currency', name: 'Enable Multi-currency Markets',  desc: 'Set up international pricing for target markets',        scope: 'Global',       count: 4,   countLabel: 'markets',       status: 'ready',               apiCategories: ['advanced'],  shopifyAction: true, comingSoon: true },
      { id: 'reviews',        name: 'Sync Reviews Visibility',        desc: 'Ensure ratings and review counts show on PDP',           scope: 'All products', count: 126, countLabel: 'products',      status: 'none',   lastRun: '6h ago', apiCategories: ['structure'], shopifyAction: true, comingSoon: true },
    ],
  },
  {
    id: 'bulk-defaults', label: 'Bulk Defaults', icon: Settings,
    operations: [
      { id: 'country-origin',    name: 'Set Country of Origin → India', desc: "Set Shopify default 'Country of Origin' field to India for all products where it's unset",  scope: 'All products', count: 43, countLabel: 'missing',  status: 'issues', lastRun: '3d ago',  lastRunCount: 43, apiCategories: ['data'], shopifyAction: true },
      { id: 'product-condition', name: 'Set Product Condition → New',   desc: "Set Shopify default 'Product Condition' field to New for all products where it's unset",    scope: 'All products', count: 31, countLabel: 'unset',    status: 'issues', lastRun: '3d ago',  lastRunCount: 31, apiCategories: ['data'], shopifyAction: true },
      { id: 'barcode-validate',  name: 'Validate Barcodes',             desc: 'Check EAN-13 / UPC-A format validity across all variant barcodes',   scope: 'All products', count: 7,  countLabel: 'invalid',  status: 'issues', lastRun: '2d ago',  lastRunCount: 7,  apiCategories: ['data'] },
      { id: 'fill-dimensions',   name: 'Fill Product Dimensions',       desc: 'OCR-extract weight and dimensions from product packaging images',    scope: 'All products', count: 54, countLabel: 'missing',  status: 'ready',                              apiCategories: ['data', 'advanced'] },
    ],
  },
  {
    id: 'quality', label: 'Catalog Quality', icon: ShieldCheck,
    operations: [
      { id: 'duplicates', name: 'Find & Merge Duplicates',   desc: 'Scan for duplicate product entries and consolidate', scope: 'All products', count: 4, countLabel: 'suspected', status: 'issues', lastRun: '3d ago', lastRunCount: 4, apiCategories: ['data'], comingSoon: true },
      { id: 'inactive',   name: 'Archive Inactive Products', desc: 'Products with no sales or views in 90 days',         scope: 'All products', count: 7, countLabel: 'flagged',   status: 'issues', lastRun: '3d ago', lastRunCount: 7, apiCategories: ['data'] },
      { id: 'orphans',    name: 'Fix Orphaned Variants',     desc: 'Resolve variants with no parent or broken refs',     scope: 'All products', count: 2, countLabel: 'found',     status: 'issues', lastRun: '1d ago', lastRunCount: 2, apiCategories: ['structure'], comingSoon: true },
    ],
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isWithin6h(lastRun: string): boolean {
  const hMatch = lastRun.match(/^(\d+)h ago$/);
  if (hMatch) return parseInt(hMatch[1]) < 6;
  return /^\d+m ago$/.test(lastRun) || lastRun === 'just now';
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StatusCell({ op }: { op: Operation }) {
  if (op.status === 'none') return <span className="text-editorial-muted/40 text-xs">—</span>;
  if (op.status === 'issues') return (
    <span className="flex items-center gap-1 text-xs text-amber-700">
      <AlertTriangle size={10} /> {op.count} {op.countLabel}
    </span>
  );
  return (
    <span className="flex items-center gap-1 text-xs text-editorial-muted/60">
      <CheckCircle2 size={10} /> Ready
    </span>
  );
}

function LastRunCell({ op }: { op: Operation }) {
  if (!op.lastRun) return <span className="text-2xs text-editorial-muted/40 block text-right">—</span>;
  const recent = isWithin6h(op.lastRun);
  const label = op.lastRunCount != null
    ? `${op.lastRun} · ${op.lastRunCount} queued`
    : op.lastRun;
  return (
    <div className="text-right">
      <span className={`text-2xs ${recent ? 'text-amber-600' : 'text-editorial-muted/50'}`}>
        {label}
      </span>
      {recent && (
        <span title="Run within 6h — verify before rerunning">
          <AlertTriangle
            size={9}
            className="inline ml-1 text-amber-500"
          />
        </span>
      )}
    </div>
  );
}

// ─── Operation row (inline scope + dry-run → confirm flow) ────────────────────

const ROW_COLS = '1fr 150px 160px 110px 72px';

function OperationRow({
  op, brand, onRunComplete,
}: { op: Operation; brand: string; onRunComplete: () => void }) {
  const [scopeVal, setScopeVal]     = useState('all');
  const [running, setRunning]       = useState(false);
  const [result, setResult]         = useState<RunSession | null>(null);
  const [asyncStatus, setAsyncStatus] = useState<AsyncRunStatus | null>(null);
  const [message, setMessage]       = useState<string | null>(null);
  const [error, setError]           = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying]     = useState(false);
  const [pushingKB, setPushingKB]   = useState(false);

  function buildScope() {
    return scopeVal === 'all'
      ? { type: 'all' as const, ...(brand ? { brand } : {}) }
      : { type: 'byType' as const, productType: scopeVal, ...(brand ? { brand } : {}) };
  }

  async function waitForAsyncRun(id: string): Promise<AsyncRunStatus> {
    for (;;) {
      const status = await wapi<AsyncRunStatus>(`/api/run/status?id=${encodeURIComponent(id)}`);
      setAsyncStatus(status);
      if (status.state !== 'running') return status;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  async function handleRun() {
    setRunning(true); setError(null); setResult(null); setConfirming(false); setAsyncStatus(null); setMessage(null);
    try {
      const scope = buildScope();
      if (scope.type === 'all') {
        const started = await wapi<AsyncRunStatus>('/api/run', {
          method: 'POST',
          body: JSON.stringify({
            scope,
            categories: op.apiCategories,
            dryRun: true,
            minConfidenceForAutoApply: 85,
            actor: 'ui',
            async: true,
          }),
        });
        setAsyncStatus(started);
        const finished = await waitForAsyncRun(started.id);
        if (finished.state === 'failed') {
          throw new Error(finished.error || 'Run failed');
        }
        if (finished.result) setResult(finished.result);
      } else {
        const res = await wapi<RunSession>('/api/run', {
          method: 'POST',
          body: JSON.stringify({
            scope,
            categories: op.apiCategories,
            dryRun: true,
            minConfidenceForAutoApply: 85,
            actor: 'ui',
          }),
        });
        setResult(res);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Run failed');
    } finally {
      setRunning(false);
    }
  }

  async function handleApply() {
    setApplying(true); setError(null); setMessage(null); setAsyncStatus(null);
    try {
      const scope = buildScope();
      let res: RunSession | null = null;
      if (scope.type === 'all') {
        const started = await wapi<AsyncRunStatus>('/api/run', {
          method: 'POST',
          body: JSON.stringify({
            scope,
            categories: op.apiCategories,
            dryRun: false,
            minConfidenceForAutoApply: 85,
            actor: 'ui',
            async: true,
          }),
        });
        setAsyncStatus(started);
        const finished = await waitForAsyncRun(started.id);
        if (finished.state === 'failed') {
          throw new Error(finished.error || 'Apply failed');
        }
        res = finished.result ?? null;
      } else {
        res = await wapi<RunSession>('/api/run', {
          method: 'POST',
          body: JSON.stringify({
            scope,
            categories: op.apiCategories,
            dryRun: false,
            minConfidenceForAutoApply: 85,
            actor: 'ui',
          }),
        });
      }
      if (res && res.summary.changesGenerated > 0) onRunComplete();
      setMessage(res ? `Applied run — ${res.summary.productsEvaluated} products · ${res.summary.autoApplied} auto-applied · ${res.summary.queued} queued` : 'Apply finished');
      setResult(null); setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Apply failed');
      setConfirming(false);
    } finally {
      setApplying(false);
    }
  }

  async function handlePushKB() {
    setPushingKB(true);
    try {
      const res = await wapi<{ pushed?: number; skipped?: number; blocked?: boolean; reason?: string }>('/api/kb/push', {
        method: 'POST',
        body: JSON.stringify({ scope: buildScope(), actor: 'ui' }),
      });
      if (res.blocked) {
        setError(res.reason || 'KB push is blocked until Shopify metaobjects are configured.');
        return;
      }
      setMessage(`Pushed ${res.pushed ?? 0} FAQ drafts to Shopify KB`);
      setResult(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'KB push failed');
    } finally {
      setPushingKB(false);
    }
  }

  return (
    <>
      {/* Main row */}
      <div
        className={`grid items-center gap-3 px-4 py-2.5 hover:bg-cream-dark/30 transition-colors border-b border-cream-border/50 last:border-0 border-l-2 ${op.status === 'issues' ? 'border-l-amber-400' : 'border-l-transparent'}`}
        style={{ gridTemplateColumns: ROW_COLS }}
      >
        <div className="min-w-0">
          <p className="text-sm font-medium text-navy truncate">{op.name}</p>
          <p className="text-2xs text-editorial-muted/70 mt-0.5 truncate">{op.desc}</p>
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-cream-dark text-editorial-muted border border-cream-border">
              {operationModeLabel(op)}
            </span>
            <span className="text-[11px] text-editorial-muted/70">
              {describeOperationOutcome(op)}
            </span>
          </div>
        </div>

        {/* Scope dropdown */}
        <select
          value={scopeVal}
          onChange={e => setScopeVal(e.target.value)}
          className="text-xs border border-cream-border rounded px-2 py-1 bg-white text-editorial-text focus:outline-none focus:border-navy/40 w-full"
        >
          {SCOPE_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>

        <StatusCell op={op} />
        <LastRunCell op={op} />

        <div className="flex justify-end">
          {op.comingSoon ? (
            <span className="text-2xs text-editorial-muted/40 italic">Coming soon</span>
          ) : (
            <button
              onClick={handleRun}
              disabled={running || applying}
              className="flex items-center gap-1 text-xs font-semibold bg-navy text-white px-3 py-1.5 rounded hover:bg-navy-light transition-colors disabled:opacity-50"
            >
              {running ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
              {running ? 'Previewing…' : 'Preview'}
            </button>
          )}
        </div>
      </div>

      {/* Result / confirm inline row */}
      {(error || result || asyncStatus || message) && (
        <div className="px-4 py-2.5 bg-cream border-b border-cream-border/40">
          {error && (
            <div className="flex items-center gap-2 text-xs text-red-600">
              <AlertTriangle size={12} className="shrink-0" />
              {error}
              <button onClick={() => setError(null)} className="ml-auto p-1 text-editorial-muted/40 hover:text-navy">
                <X size={12} />
              </button>
            </div>
          )}

          {!error && asyncStatus?.state === 'running' && (
            <div className="flex items-center gap-3 text-xs flex-wrap">
              <Loader2 size={13} className="animate-spin text-navy shrink-0" />
              <span className="text-editorial-text">
                Previewing {asyncStatus.progress.completedProducts}/{asyncStatus.progress.totalProducts || '…'} products
                {asyncStatus.progress.currentProductId ? ` · current ${asyncStatus.progress.currentProductId.split('/').pop()}` : ''}
              </span>
              <span className="text-editorial-muted">
                {asyncStatus.progress.changesGenerated} changes · {asyncStatus.progress.errors} errors
              </span>
            </div>
          )}

          {!error && message && (
            <div className="flex items-center gap-2 text-xs text-emerald-700">
              <CheckCircle2 size={12} className="shrink-0" />
              {message}
              <button onClick={() => setMessage(null)} className="ml-auto p-1 text-editorial-muted/40 hover:text-navy">
                <X size={12} />
              </button>
            </div>
          )}

          {result && !confirming && asyncStatus?.state !== 'running' && (
            <div className="flex items-center gap-3 text-xs flex-wrap">
              <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
              <span className="text-editorial-text">
                Preview result — {result.summary.productsEvaluated} products · {result.summary.autoApplied} would auto-apply · <strong>{result.summary.queued} would queue for review</strong>
              </span>
              {result.summary.changesGenerated > 0 && (
                <>
                  <button
                    onClick={() => setConfirming(true)}
                    className="ml-auto flex items-center gap-1 text-xs font-semibold text-rust hover:underline"
                  >
                    Apply to Shopify <ArrowRight size={11} />
                  </button>
                  {op.kbPush && (
                    <button
                      onClick={handlePushKB}
                      disabled={pushingKB}
                      className="flex items-center gap-1 text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 px-2.5 py-1 rounded hover:bg-emerald-100 transition-colors disabled:opacity-50"
                    >
                      {pushingKB ? <Loader2 size={10} className="animate-spin" /> : <BookOpen size={10} />}
                      Push to KB
                    </button>
                  )}
                </>
              )}
              <button
                onClick={() => { setResult(null); setError(null); }}
                className="p-1 text-editorial-muted/40 hover:text-navy"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {result && confirming && asyncStatus?.state !== 'running' && (
            <div className="flex items-center gap-3 text-xs flex-wrap">
              <AlertTriangle size={13} className="text-amber-500 shrink-0" />
              <span className="text-editorial-text font-medium">
                Push {result.summary.queued} change{result.summary.queued !== 1 ? 's' : ''} to Shopify? This updates live product data.
              </span>
              <button
                onClick={handleApply}
                disabled={applying}
                className="ml-auto flex items-center gap-1.5 text-xs font-semibold bg-rust text-white px-3 py-1.5 rounded hover:bg-rust-dark transition-colors disabled:opacity-50"
              >
                {applying && <Loader2 size={11} className="animate-spin" />}
                {applying ? 'Applying…' : 'Confirm Apply'}
              </button>
              <button
                onClick={() => setConfirming(false)}
                className="text-xs text-editorial-muted hover:text-navy transition-colors"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

interface Props {
  summary: OperationsSummary | null;
  brand: string;
  onOperateComplete: () => void;
}

export default function OperationsScreen({ summary, brand, onOperateComplete }: Props) {
  const [search, setSearch]         = useState('');
  const [issuesOnly, setIssuesOnly] = useState(true);
  const [openCats, setOpenCats]     = useState<Set<string>>(new Set(CATEGORIES.map(c => c.id)));
  const [liveCounts, setLiveCounts] = useState<LiveCountsResponse | null>(null);
  const [countsLoading, setCountsLoading] = useState(false);

  // Fetch live per-operation counts on mount + on brand change. Replaces the
  // hardcoded `count` values that used to ship in CATEGORIES.
  useEffect(() => {
    let cancelled = false;
    setCountsLoading(true);
    const path = brand
      ? `/api/operations/counts?brand=${encodeURIComponent(brand)}`
      : '/api/operations/counts';
    wapi<LiveCountsResponse>(path)
      .then((r) => { if (!cancelled) setLiveCounts(r); })
      .catch(() => { if (!cancelled) setLiveCounts(null); })
      .finally(() => { if (!cancelled) setCountsLoading(false); });
    return () => { cancelled = true; };
  }, [brand]);

  const toggleCat = (id: string) =>
    setOpenCats(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });

  // Overlay live counts onto static CATEGORIES so all downstream filtering/
  // sorting/rendering keeps working unchanged. Also clears hardcoded `lastRun`
  // strings ("2d ago", "5d ago"...) — those were placeholders, not real
  // run history. Per-operation last-run wiring is a separate follow-up.
  const operationsWithLive: Category[] = CATEGORIES.map((c) => ({
    ...c,
    operations: c.operations.map((op) => {
      const live = liveCounts?.byOperation?.[op.id];
      if (!live) return op;
      return {
        ...op,
        count: live.count,
        countLabel: live.label,
        status: live.status,
        lastRun: undefined,
        lastRunCount: undefined,
      };
    }),
  }));

  const allOpsLive = operationsWithLive.flatMap(c => c.operations);
  const totalIssues = allOpsLive.filter(o => o.status === 'issues').length;
  const pending     = summary?.queue.pending ?? 0;

  const filtered = operationsWithLive
    .map(c => ({
      ...c,
      operations: c.operations
        .filter(o => {
          const q = search.toLowerCase();
          if (q && !o.name.toLowerCase().includes(q) && !o.desc.toLowerCase().includes(q)) return false;
          if (issuesOnly && o.status !== 'issues') return false;
          return true;
        })
        .sort((a, b) => (a.status === 'issues' ? -1 : b.status === 'issues' ? 1 : 0)),
    }))
    .filter(c => c.operations.length > 0);

  return (
    <div className="max-w-5xl">

      {/* ── Header ── */}
      <div className="mb-5">
        <h2 className="editorial-heading text-xl">Operations</h2>
        <p className="text-sm text-editorial-muted mt-0.5">
          {CATEGORIES.length} categories
          {totalIssues > 0 && <> &middot; <span className="text-amber-600 font-medium">{totalIssues} with issues</span></>}
          {pending > 0 && <> &middot; <span className="text-rust font-medium">{pending} pending review</span></>}
          {brand && <span className="text-rust font-medium"> · {brand}</span>}
          {countsLoading && <> &middot; <span className="text-editorial-muted/60">refreshing live counts…</span></>}
        </p>
        {liveCounts && (
          <div className="mt-2 flex flex-wrap gap-3 text-2xs text-editorial-muted">
            <span><strong className="text-navy">{liveCounts.totals.products}</strong> products</span>
            <span><strong className="text-navy">{liveCounts.totals.images}</strong> images</span>
            <span><strong className="text-navy">{liveCounts.totals.variants}</strong> variants</span>
            <span><strong className="text-navy">{liveCounts.totals.collections}</strong> collections</span>
            <span className="text-editorial-muted/40">live · {new Date(liveCounts.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
        )}
        <div className="mt-3 rounded border border-cream-border bg-cream-dark/40 px-3 py-2 text-xs text-editorial-text/85">
          Use this screen to preview bulk work first. Nothing updates the live store until you review the preview and click <span className="font-semibold">Confirm Apply</span>.
        </div>
      </div>

      {/* ── Toolbar ── */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <div className="flex items-center gap-2 flex-1 min-w-52 bg-white border border-cream-border rounded px-3 py-2">
          <Search size={13} className="text-editorial-muted/50 shrink-0" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search operations…"
            className="text-sm outline-none flex-1 bg-transparent text-editorial-text placeholder:text-editorial-muted/40"
          />
          {search && (
            <button onClick={() => setSearch('')} className="text-editorial-muted/40 hover:text-navy">
              <X size={12} />
            </button>
          )}
        </div>
        <button
          onClick={() => setIssuesOnly(v => !v)}
          className={`flex items-center gap-1.5 text-xs border px-3 py-2 rounded transition-colors ${issuesOnly ? 'bg-amber-50 border-amber-300 text-amber-700 font-semibold' : 'border-cream-border text-editorial-muted bg-white hover:bg-cream-dark'}`}
        >
          <AlertTriangle size={11} /> Issues only
        </button>
      </div>

      {/* ── Category sections ── */}
      <div className="space-y-2">
        {filtered.map(cat => {
          const Icon       = cat.icon;
          const issueCount = cat.operations.filter(o => o.status === 'issues').length;
          const isOpen     = openCats.has(cat.id);

          return (
            <div key={cat.id} className="bg-white border border-cream-border rounded overflow-hidden">
              {/* Category header */}
              <button
                onClick={() => toggleCat(cat.id)}
                className="w-full flex items-center gap-3 px-4 py-3 hover:bg-cream-dark/30 transition-colors text-left border-b border-cream-border/60"
              >
                <Icon size={14} className="text-editorial-muted shrink-0" />
                <span className="text-sm font-semibold text-navy flex-1">{cat.label}</span>
                <span className="text-2xs text-editorial-muted/60">{cat.operations.length} operations</span>
                {issueCount > 0 && (
                  <span className="flex items-center gap-1 text-2xs font-semibold text-amber-700">
                    <AlertTriangle size={9} /> {issueCount} issue{issueCount > 1 ? 's' : ''}
                  </span>
                )}
                {isOpen
                  ? <ChevronDown size={13} className="text-editorial-muted shrink-0" />
                  : <ChevronRight size={13} className="text-editorial-muted shrink-0" />
                }
              </button>

              {/* Column header + rows */}
              {isOpen && (
                <>
                  <div
                    className="grid gap-3 px-4 py-2 bg-cream-dark border-b border-cream-border/60 text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
                    style={{ gridTemplateColumns: ROW_COLS }}
                  >
                    <span>Operation</span>
                    <span>Scope</span>
                    <span>Status</span>
                    <span className="text-right">Last run</span>
                    <span />
                  </div>
                  {cat.operations.map(op => (
                    <OperationRow key={op.id} op={op} brand={brand} onRunComplete={onOperateComplete} />
                  ))}
                </>
              )}
            </div>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <div className="text-center py-16 text-sm text-editorial-muted border border-cream-border rounded bg-white">
          {issuesOnly ? 'No operations with issues.' : 'No operations match your search.'}
        </div>
      )}

      <MutationActions brand={brand} />
    </div>
  );
}

// ─── timeAgo ─────────────────────────────────────────────────────────────────
function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  const m = Math.floor(d / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
void timeAgo;
