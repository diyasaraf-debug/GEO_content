import { useState, useEffect } from 'react';
import {
  ArrowLeft, CheckCircle2, XCircle, AlertTriangle, RefreshCw, Lock, Wand2, Eye, AlertCircle,
} from 'lucide-react';
import { getProducts, queueWorkflowForProduct, Product } from '../../api';

type Tab = 'content' | 'metafields' | 'images' | 'variants' | 'schema';

interface Props {
  productId: string;
  onBack: () => void;
}

function StatusIcon({ status }: { status: 'ok' | 'empty' | 'ocr' | 'warn' }) {
  if (status === 'ok') return <CheckCircle2 size={14} className="text-emerald-500" />;
  if (status === 'empty') return <XCircle size={14} className="text-gray-300" />;
  if (status === 'ocr') return <AlertCircle size={14} className="text-amber-400" />;
  return <AlertTriangle size={14} className="text-amber-500" />;
}

function StabilityBadge({ type }: { type: 'one-time' | 'periodic' }) {
  return (
    <span className={`flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-md ${
      type === 'one-time' ? 'bg-blue-50 text-blue-500' : 'bg-violet-50 text-violet-500'
    }`}>
      {type === 'one-time' ? <Lock size={10} /> : <RefreshCw size={10} />}
      {type === 'one-time' ? 'One-time' : 'Periodic'}
    </span>
  );
}

function ContentTab({ product }: { product: Product }) {
  const rows = [
    { field: 'Title', value: product.title.value, status: product.title.value ? 'ok' as const : 'empty' as const },
    { field: 'Description', value: product.descriptionHtml?.value ? `<HTML — ${product.descriptionHtml.value.length} chars>` : '', status: product.descriptionHtml?.value ? 'ok' as const : 'empty' as const },
    { field: 'SEO Title', value: product.seoTitle?.value ?? '', status: product.seoTitle?.value ? 'ok' as const : 'empty' as const },
    { field: 'SEO Description', value: product.seoDescription?.value ?? '', status: product.seoDescription?.value ? 'ok' as const : 'empty' as const },
    { field: 'SPT Category', value: product.sptCategory?.value ?? '', status: product.sptCategory?.value ? 'ok' as const : 'empty' as const },
    { field: 'Vendor', value: product.vendor, status: product.vendor ? 'ok' as const : 'empty' as const },
    { field: 'Product Type', value: product.productType?.value ?? '', status: product.productType?.value ? 'ok' as const : 'empty' as const },
  ];
  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-gray-100">
        <div className="grid grid-cols-[160px_1fr_60px] gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100">
          {['Field', 'Value', 'Status'].map((h) => (
            <span key={h} className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{h}</span>
          ))}
        </div>
        {rows.map((r) => (
          <div key={r.field} className="grid grid-cols-[160px_1fr_60px] gap-3 px-4 py-3 border-b border-gray-50 last:border-0 hover:bg-gray-50 transition-colors items-center">
            <span className="text-sm text-gray-500">{r.field}</span>
            <span className={`text-sm truncate ${r.value ? 'text-gray-800' : 'text-gray-300 italic'}`}>{r.value || '—'}</span>
            <StatusIcon status={r.status} />
          </div>
        ))}
      </div>
      <div className="flex gap-2 mt-4">
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-1.5">
          <Wand2 size={14} /> Regenerate Content
        </button>
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors">View Change History</button>
      </div>
    </div>
  );
}

function MetafieldsTab({ product }: { product: Product }) {
  const rows = Object.entries(product.metafields).map(([key, mv]) => ({
    key,
    value: mv?.value != null ? String(Array.isArray(mv.value) ? mv.value.join(', ') : mv.value) : '',
    status: mv?.value != null ? 'ok' as const : 'empty' as const,
    stability: (key.startsWith('internal.') ? 'one-time' : 'periodic') as 'one-time' | 'periodic',
  }));

  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-gray-100">
        <div className="grid grid-cols-[180px_1fr_90px_60px] gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100">
          {['Field', 'Value', 'Stability', 'Status'].map((h) => (
            <span key={h} className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{h}</span>
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-gray-400">No metafields populated yet.</div>
        ) : rows.map((r) => (
          <div key={r.key} className="grid grid-cols-[180px_1fr_90px_60px] gap-3 px-4 py-3 border-b border-gray-50 last:border-0 hover:bg-gray-50 transition-colors items-center">
            <span className="text-xs font-mono text-gray-500 truncate">{r.key}</span>
            <span className={`text-sm truncate ${r.value ? 'text-gray-800' : 'text-gray-300 italic'}`}>{r.value || '—'}</span>
            <StabilityBadge type={r.stability} />
            <StatusIcon status={r.status} />
          </div>
        ))}
      </div>
      <div className="flex gap-2 mt-4">
        <button className="text-sm bg-shopify-green text-white px-4 py-2 rounded-lg hover:bg-shopify-dark transition-colors font-medium">Fill Empty</button>
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-1.5"><Wand2 size={14} /> Re-run AI</button>
      </div>
    </div>
  );
}

function ImagesTab({ product }: { product: Product }) {
  if (product.images.length === 0) {
    return <div className="py-10 text-center text-sm text-gray-400">No images found for this product.</div>;
  }
  return (
    <div>
      <div className="grid grid-cols-3 gap-4">
        {product.images.map((img, i) => {
          const hasAlt = Boolean(img.altText?.value);
          return (
            <div key={img.id ?? i} className="rounded-xl border border-gray-200 overflow-hidden bg-gray-50">
              <div className="aspect-square overflow-hidden bg-gray-100 flex items-center justify-center">
                {img.url ? (
                  <img src={img.url} alt={img.altText?.value ?? ''} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-xs text-gray-400">No image</span>
                )}
              </div>
              <div className="p-3">
                <div className="flex items-start gap-2">
                  <StatusIcon status={hasAlt ? 'ok' : 'empty'} />
                  {hasAlt ? (
                    <p className="text-xs text-gray-600 leading-relaxed line-clamp-2">{img.altText!.value}</p>
                  ) : (
                    <p className="text-xs text-gray-400 italic">No alt text</p>
                  )}
                </div>
                {!hasAlt && (
                  <div className="flex gap-1.5 mt-2">
                    <button className="text-xs bg-shopify-green text-white px-2.5 py-1 rounded-md hover:bg-shopify-dark transition-colors">Generate</button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function VariantsTab({ product }: { product: Product }) {
  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-gray-100">
        <div className="grid grid-cols-[1fr_1fr_80px_100px_80px] gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100">
          {['Variant', 'Title', 'Price', 'Inventory', 'Barcode'].map((h) => (
            <span key={h} className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{h}</span>
          ))}
        </div>
        {product.variants.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-gray-400">No variants.</div>
        ) : product.variants.map((v) => (
          <div key={v.id} className="grid grid-cols-[1fr_1fr_80px_100px_80px] gap-3 px-4 py-3 border-b border-gray-50 last:border-0 hover:bg-gray-50 transition-colors items-center">
            <span className="text-sm font-medium text-gray-800">{v.sku ?? v.id}</span>
            <span className={`text-sm ${v.title === 'Default Title' ? 'text-amber-600 italic' : 'text-gray-600'} truncate`}>{v.title}</span>
            <span className="text-sm text-gray-800 font-medium">{v.priceInr != null ? `₹${v.priceInr}` : '—'}</span>
            <span className={`text-sm ${(v.inventoryQuantity ?? 0) === 0 ? 'text-red-500' : 'text-gray-700'}`}>{v.inventoryQuantity ?? '—'}</span>
            <span className="text-xs text-gray-400 font-mono truncate">{v.barcode ?? '—'}</span>
          </div>
        ))}
      </div>
      <div className="flex gap-2 mt-4">
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors">Fix Titles</button>
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors">Sync Inventory</button>
      </div>
    </div>
  );
}

function SchemaTab({ product }: { product: Product }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const schemas = [
    { label: 'Product JSON-LD', status: product.title.value ? 'Valid' : 'Pending' },
    { label: 'Organization', status: 'Valid' },
    { label: 'BreadcrumbList', status: product.sptCategory?.value ? 'Generated' : 'Needs Category' },
  ];
  const schemaJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title.value,
    brand: { '@type': 'Brand', name: product.vendor },
    description: product.descriptionHtml?.value?.replace(/<[^>]+>/g, ' ').trim().slice(0, 200) ?? '',
    category: product.sptCategory?.value ?? product.productType?.value ?? '',
  }, null, 2);

  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-gray-100">
        {schemas.map((s) => (
          <div key={s.label} className="flex items-center justify-between px-4 py-3 border-b border-gray-50 last:border-0 hover:bg-gray-50 transition-colors">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={14} className="text-emerald-500" />
              <span className="text-sm text-gray-800">{s.label}</span>
              <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-md">{s.status}</span>
            </div>
            <button onClick={() => setPreviewOpen(!previewOpen)} className="text-xs text-shopify-green hover:underline font-medium flex items-center gap-1">
              <Eye size={12} /> Preview
            </button>
          </div>
        ))}
      </div>
      {previewOpen && (
        <div className="mt-3 p-4 bg-gray-900 rounded-xl font-mono text-xs text-emerald-400 overflow-auto max-h-48 whitespace-pre">
          {schemaJson}
        </div>
      )}
      <div className="flex gap-2 mt-4">
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors">Validate All</button>
        <button className="text-sm border border-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-1.5"><Wand2 size={14} /> Regenerate Schema</button>
      </div>
    </div>
  );
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'content', label: 'Content' },
  { id: 'metafields', label: 'Metafields' },
  { id: 'images', label: 'Images' },
  { id: 'variants', label: 'Variants' },
  { id: 'schema', label: 'Schema' },
];

export default function CatalogDetailView({ productId, onBack }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>('content');
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getProducts()
      .then((products) => {
        if (cancelled) return;
        const found = products.find((p) => p.id === productId);
        setProduct(found ?? null);
        if (!found) setError('Product not found');
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load product');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [productId]);

  const handleQueueWorkflow = async (trigger: string) => {
    if (!product) return;
    setQueueing(true);
    try {
      await queueWorkflowForProduct(trigger, product.id);
    } catch (err) {
      console.error(err);
    } finally {
      setQueueing(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center gap-3 text-gray-400 py-20">
        <RefreshCw size={20} className="animate-spin" />
        <span className="text-sm">Loading product…</span>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="flex flex-col items-center gap-3 py-20">
        <AlertCircle size={20} className="text-red-400" />
        <p className="text-sm text-red-600">{error ?? 'Product not found'}</p>
        <button onClick={onBack} className="text-sm text-shopify-green hover:underline">Back</button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2">
          <button onClick={onBack} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 transition-colors">
            <ArrowLeft size={15} /> Back
          </button>
          <span className="text-gray-300">/</span>
          <nav className="text-sm text-gray-500">
            <span>{product.vendor}</span>
            {product.productType?.value && <><span className="mx-1 text-gray-300">&rsaquo;</span><span>{product.productType.value}</span></>}
            <span className="mx-1 text-gray-300">&rsaquo;</span>
            <span className="text-gray-900 font-medium">{product.title.value}</span>
          </nav>
        </div>
        <button
          onClick={() => handleQueueWorkflow('product_updated')}
          disabled={queueing}
          className="flex items-center gap-1.5 text-sm bg-shopify-green text-white px-3 py-1.5 rounded-lg hover:bg-shopify-dark transition-colors font-medium disabled:opacity-60"
        >
          <Wand2 size={13} />
          {queueing ? 'Queueing…' : 'Queue AI Run'}
        </button>
      </div>

      <div className="flex items-center gap-1 border-b border-gray-200 mb-5 overflow-x-auto">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`px-4 py-2.5 text-sm font-medium transition-colors shrink-0 border-b-2 -mb-px ${
              activeTab === id ? 'border-shopify-green text-shopify-green' : 'border-transparent text-gray-500 hover:text-gray-800 hover:border-gray-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'content' && <ContentTab product={product} />}
      {activeTab === 'metafields' && <MetafieldsTab product={product} />}
      {activeTab === 'images' && <ImagesTab product={product} />}
      {activeTab === 'variants' && <VariantsTab product={product} />}
      {activeTab === 'schema' && <SchemaTab product={product} />}
    </div>
  );
}
