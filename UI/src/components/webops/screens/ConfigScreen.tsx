import { useCallback, useEffect, useState } from 'react';
import {
  Tag, FileText, Sliders, Workflow, Plug,
  Plus, Pencil, RefreshCw, Lock,
  ChevronRight, ChevronDown,
  Key,
  Clock, Webhook, CheckCircle2, AlertCircle,
  Trash2, Loader2, Cpu, ShoppingBag, X,
  GitBranch, Map, BookOpen,
  Zap, ArrowRight,
} from 'lucide-react';
import {
  wapi, timeAgo,
  type ConfigTab, type MetafieldDef, type ContentTemplate,
  type ProductTypeRule, type AutomationWorkflow,
  type MetafieldRegistryResponse, type MetafieldRegistryRow,
  DEFAULT_GEMINI_MODEL, type GeminiModel,
} from '../webops-api';

// ─── Tab bar ──────────────────────────────────────────────────────────────────

const TABS: { id: ConfigTab; label: string; icon: React.ElementType; hint: string }[] = [
  { id: 'attributes',     label: 'Attributes',     icon: Tag,        hint: 'Which Shopify metafields you track and expect to be filled (e.g. skin concern, ingredients, suitability). Each row shows current fill rate across the brand.' },
  { id: 'templates',      label: 'Templates',      icon: FileText,   hint: 'Reusable prompt scaffolds the AI uses when writing titles or descriptions. Override the hardcoded defaults here per product type.' },
  { id: 'rules',          label: 'Rules',          icon: Sliders,    hint: 'Per-brand do/avoid rules — tone, banned promotional language, must-mention claims, and approval thresholds.' },
  { id: 'automation',     label: 'Automation',     icon: Workflow,   hint: 'Which workflows run automatically vs. require human approval — drift checks, fill jobs, retry-on-failure.' },
  { id: 'integrations',   label: 'Integrations',   icon: Plug,       hint: 'External system credentials — Shopify store tokens, AI provider key, webhook secret. Configured per-brand.' },
  { id: 'breadcrumbs',    label: 'Breadcrumbs',    icon: GitBranch,  hint: 'Category-path settings used to build the SPT > Subcategory > Product breadcrumbs that show on the PDP.' },
  { id: 'tag-mappings',   label: 'Tag Mappings',   icon: Map,        hint: 'Rules that translate raw Shopify tags into structured fields so product information gets normalized into the catalog schema.' },
];

// Attributes tab now reads live registry from /api/metafields/registry —
// no mock array. fillRate is computed from real product state per brand.

// Templates tab now reads live store from /api/content-templates — no mock.

// Rules tab now derives gate + compliance level from the live metafield
// registry (fillMethod + lockState). No mock array.

const MOCK_WORKFLOWS: AutomationWorkflow[] = [
  { id: 'w1', name: 'Nightly Audit',        triggerType: 'cron',    trigger: 'Cron · 2:00 AM IST',          status: 'active', lastRun: new Date(Date.now() - 6*3600000).toISOString(),  ops: ['Fill Missing Attributes', 'Sync Inventory'] },
  { id: 'w2', name: 'On Product Create',    triggerType: 'webhook', trigger: 'Webhook · product/create',    status: 'active', lastRun: new Date(Date.now() - 86400000).toISOString(),   ops: ['Generate Alt Text', 'Standardize Title']  },
  { id: 'w3', name: 'Discount Created',     triggerType: 'webhook', trigger: 'Webhook · discounts/create',  status: 'active', lastRun: new Date(Date.now() - 3*86400000).toISOString(), ops: ['Sync Price Rules'] },
  { id: 'w4', name: 'Image Upload Handler', triggerType: 'webhook', trigger: 'Webhook · product/image',     status: 'paused', lastRun: new Date(Date.now() - 5*86400000).toISOString(), ops: ['Generate Alt Text', 'Run OCR'] },
];

// ─── Attributes tab ───────────────────────────────────────────────────────────

function FillRateBar({ pct }: { pct: number }) {
  const color = pct >= 80 ? 'bg-emerald-500' : pct >= 55 ? 'bg-amber-400' : 'bg-red-400';
  const text  = pct >= 80 ? 'text-emerald-700' : pct >= 55 ? 'text-amber-700' : 'text-red-600';
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex-1 h-1.5 bg-cream-dark rounded-full overflow-hidden max-w-[44px]">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`text-2xs font-semibold ${text}`}>{pct}%</span>
    </div>
  );
}

interface MetafieldSuggestion {
  id: string;
  reason: 'tag_prefix_gap' | 'type_correlated_gap';
  proposedNamespace: 'custom';
  proposedKey: string;
  proposedLabel: string;
  proposedType: string;
  proposedFillMethod: 'ai' | 'manual';
  productType?: string;
  evidence: {
    sampleTags: string[];
    productCount: number;
    totalProducts: number;
    coveragePercent: number;
  };
  message: string;
}

function AttributesTab({ brand }: { brand: string }) {
  const [data, setData] = useState<MetafieldRegistryResponse | null>(null);
  const [suggestions, setSuggestions] = useState<MetafieldSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [prefilled, setPrefilled] = useState<Partial<MetafieldSuggestion> | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [suggestionsCollapsed, setSuggestionsCollapsed] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    const params = brand ? `?brand=${encodeURIComponent(brand)}` : '';
    return Promise.all([
      wapi<MetafieldRegistryResponse>(`/api/metafields/registry${params}`),
      wapi<{ suggestions: MetafieldSuggestion[] }>(`/api/metafields/suggestions${params}`),
    ])
      .then(([reg, sug]) => { setData(reg); setSuggestions(sug.suggestions ?? []); setError(null); })
      .catch(e => setError(e instanceof Error ? e.message : 'Failed to load registry.'))
      .finally(() => setLoading(false));
  }, [brand]);

  useEffect(() => { load(); }, [load]);

  const visibleSuggestions = suggestions.filter(s => !dismissed.has(s.id));

  function acceptSuggestion(s: MetafieldSuggestion) {
    setPrefilled(s);
    setCreating(true);
  }
  function dismissSuggestion(id: string) {
    setDismissed(prev => new Set(prev).add(id));
  }

  const fillMethodLabel = (m: MetafieldRegistryRow['fillMethod']) =>
    m === 'ai' ? 'AI' : m === 'ocr' ? 'OCR' : 'Manual';

  const fillMethodClass = (m: MetafieldRegistryRow['fillMethod']) =>
    m === 'ocr'  ? 'bg-amber-100 text-amber-700'
    : m === 'ai' ? 'bg-rust/10 text-rust'
    :              'bg-cream-dark text-editorial-muted border border-cream-border';

  if (loading) {
    return <p className="text-sm text-editorial-muted py-8">Loading registry…</p>;
  }
  if (error || !data) {
    return <p className="text-sm text-red-500 py-8">Failed to load registry: {error}</p>;
  }

  const rows = data.rows;
  const totalFilled = rows.reduce((s, r) => s + r.fillRate.filled, 0);
  const totalSlots  = rows.reduce((s, r) => s + r.fillRate.total, 0);
  const avgPercent  = totalSlots === 0 ? 0 : Math.round((totalFilled / totalSlots) * 100);

  return (
    <div>
      <div className="flex items-baseline justify-between mb-3 gap-3">
        <p className="text-sm text-editorial-muted">
          {rows.length} attributes — fill rates computed live from {brand || 'all brands'} ({totalFilled}/{totalSlots} filled · {avgPercent}% avg).
        </p>
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-2xs text-editorial-muted/60">
            updated {new Date(data.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button onClick={() => setCreating(true)}
            className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-text px-3 py-1.5 rounded hover:bg-cream-dark transition-colors">
            <Plus size={11} /> New Attribute
          </button>
        </div>
      </div>

      {creating && (
        <NewMetafieldModal
          brand={brand}
          prefill={prefilled}
          onClose={() => { setCreating(false); setPrefilled(null); }}
          onCreated={() => { setCreating(false); setPrefilled(null); load(); }}
        />
      )}

      {visibleSuggestions.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded mb-4 overflow-hidden">
          <button onClick={() => setSuggestionsCollapsed(c => !c)}
            className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-amber-100/50 transition-colors">
            {suggestionsCollapsed ? <ChevronRight size={13} className="text-amber-700" /> : <ChevronDown size={13} className="text-amber-700" />}
            <Zap size={12} className="text-amber-700" />
            <span className="text-xs font-semibold text-amber-800">
              {visibleSuggestions.length} suggested attribute{visibleSuggestions.length !== 1 ? 's' : ''}
            </span>
            <span className="text-2xs text-amber-700/70 ml-1">— observed patterns in {brand || 'your catalog'} that don't have a metafield slot</span>
          </button>

          {!suggestionsCollapsed && (
            <div className="divide-y divide-amber-200/60">
              {visibleSuggestions.map(s => (
                <div key={s.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <code className="text-xs font-mono font-semibold text-amber-900 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded">
                        {s.proposedNamespace}.{s.proposedKey}
                      </code>
                      <span className="text-2xs text-amber-700">
                        type={s.proposedType}{s.productType ? ` · ${s.productType}` : ' · all'}
                      </span>
                      <span className="text-2xs text-amber-700/80 ml-auto">
                        {s.evidence.productCount}/{s.evidence.totalProducts} products ({s.evidence.coveragePercent}%)
                      </span>
                    </div>
                    <p className="text-2xs text-amber-800 mb-1">{s.message}</p>
                    <p className="text-2xs text-amber-700/70 italic truncate">
                      examples: {s.evidence.sampleTags.slice(0, 4).join(', ')}{s.evidence.sampleTags.length > 4 ? ` +${s.evidence.sampleTags.length - 4}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button onClick={() => acceptSuggestion(s)}
                      className="text-xs bg-amber-700 text-white px-2.5 py-1 rounded hover:bg-amber-800 transition-colors font-medium">
                      Create
                    </button>
                    <button onClick={() => dismissSuggestion(s.id)}
                      className="text-xs text-amber-700/60 hover:text-amber-900 px-2 py-1">
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div
          className="grid gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '1fr 130px 55px 75px 110px 100px 38px 38px' }}
        >
          <span>Field Key</span>
          <span>Type</span>
          <span>Fill</span>
          <span>Stability</span>
          <span>Used In</span>
          <span>Fill Rate</span>
          <span title="Eligible for Shopify Agentic Catalog">Agt</span>
          <span title="Visible on storefront">PDP</span>
        </div>

        <div className="divide-y divide-cream-border/60">
          {rows.map(r => {
            const id = `${r.namespace}.${r.key}`;
            return (
              <div
                key={id}
                className="grid gap-3 px-4 py-3 hover:bg-cream-dark/20 transition-colors items-center"
                style={{ gridTemplateColumns: '1fr 130px 55px 75px 110px 100px 38px 38px' }}
              >
                <div className="min-w-0">
                  <code className="text-xs font-mono font-medium text-navy truncate block">{id}</code>
                  <span className="text-2xs text-editorial-muted/60 truncate block">{r.label}</span>
                </div>

                <span className="text-xs font-mono text-editorial-muted bg-cream-dark border border-cream-border px-2 py-0.5 rounded truncate">
                  {r.type}
                </span>

                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full w-fit ${fillMethodClass(r.fillMethod)}`}>
                  {fillMethodLabel(r.fillMethod)}
                </span>

                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded w-fit bg-cream-dark text-editorial-muted border border-cream-border">
                  {r.stability === 'one-time' ? <Lock size={9} /> : <RefreshCw size={9} />}
                  {r.stability === 'one-time' ? 'Once' : 'Auto'}
                </span>

                <span className="text-xs text-editorial-muted truncate" title={r.usedIn.join(', ')}>
                  {r.usedIn.length === 0
                    ? <span className="text-editorial-muted/40">—</span>
                    : <>{r.usedIn.slice(0, 2).join(', ')}{r.usedIn.length > 2 ? ` +${r.usedIn.length - 2}` : ''}</>
                  }
                </span>

                <FillRateBar pct={r.fillRate.percent} />

                <span
                  title={r.visibility.agenticCatalogEligible ? 'Eligible for Agentic Catalog' : 'Not eligible'}
                  className={`flex items-center justify-center w-7 h-6 rounded text-xs ${
                    r.visibility.agenticCatalogEligible
                      ? 'bg-violet-100 text-violet-700'
                      : 'bg-cream-dark text-editorial-muted/30 border border-cream-border'
                  }`}>
                  <Zap size={10} fill={r.visibility.agenticCatalogEligible ? 'currentColor' : 'none'} />
                </span>

                <span
                  title={r.visibility.visibleOnStorefront ? 'Visible on storefront' : 'Hidden from storefront'}
                  className={`flex items-center justify-center w-7 h-6 rounded text-xs ${
                    r.visibility.visibleOnStorefront
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-cream-dark text-editorial-muted/30 border border-cream-border'
                  }`}>
                  {r.visibility.visibleOnStorefront ? '✓' : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-4 mt-3 text-2xs text-editorial-muted">
        <span className="flex items-center gap-1"><Zap size={10} className="text-violet-600" fill="currentColor" /> Agt — eligible for Shopify Agentic Catalog (AI shopping agent feed)</span>
        <span>Fill Rate — % of products with this field populated</span>
      </div>
    </div>
  );
}

// ─── New Metafield Modal ──────────────────────────────────────────────────────

const SHOPIFY_TYPES = [
  'single_line_text_field', 'multi_line_text_field', 'list.single_line_text_field',
  'boolean', 'number_decimal', 'number_integer', 'json',
  'url', 'date', 'date_time', 'color', 'rating',
] as const;

function NewMetafieldModal({
  brand, prefill, onClose, onCreated,
}: {
  brand: string;
  prefill?: Partial<MetafieldSuggestion> | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [namespace, setNamespace] = useState(prefill?.proposedNamespace ?? 'custom');
  const [key, setKey] = useState(prefill?.proposedKey ?? '');
  const [label, setLabel] = useState(prefill?.proposedLabel ?? '');
  const [type, setType] = useState<string>(prefill?.proposedType ?? 'single_line_text_field');
  const [owner, setOwner] = useState<'product' | 'variant' | 'image'>('product');
  const [description, setDescription] = useState(prefill?.message ?? '');
  const [fillMethod, setFillMethod] = useState<'ai' | 'ocr' | 'manual'>(prefill?.proposedFillMethod ?? 'ai');
  const [visibleStorefront, setVisibleStorefront] = useState(false);
  const [agentic, setAgentic] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);

  async function save() {
    if (!key.trim() || !label.trim()) return;
    setSaving(true); setErr(null); setWarn(null);
    try {
      const r = await wapi<{ definition: any; shopifyDefinitionId?: string; shopifyError?: string }>(
        '/api/metafields/registry',
        {
          method: 'POST',
          body: JSON.stringify({
            brand,
            namespace: namespace.trim(),
            key: key.trim(),
            label: label.trim(),
            type,
            owner,
            description: description.trim(),
            fillMethod,
            visibility: {
              visibleOnStorefront: visibleStorefront,
              visibleInInternalUi: true,
              schemaEligible: true,
              kbEligible: true,
              agenticCatalogEligible: agentic,
            },
          }),
        }
      );
      if (r.shopifyError && !r.shopifyDefinitionId) {
        setWarn(`Saved locally, but Shopify push warning: ${r.shopifyError}`);
        setTimeout(onCreated, 1200);
      } else {
        onCreated();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Create failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded border border-cream-border shadow-xl max-w-xl w-full p-5"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="editorial-heading text-base">New attribute</h3>
          <button onClick={onClose} className="text-editorial-muted hover:text-navy"><X size={16} /></button>
        </div>

        <p className="text-2xs text-editorial-muted/70 mb-3">
          Creates a metafield definition in Shopify (best-effort) and registers it locally so AI generators can fill it.
          {!brand && <span className="text-amber-600"> No brand selected — will store locally only.</span>}
        </p>

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Namespace</label>
            <select value={namespace} onChange={e => setNamespace(e.target.value)}
              className="w-full text-xs font-mono border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust bg-white">
              <option value="custom">custom</option>
              <option value="shopify">shopify</option>
              <option value="internal">internal</option>
            </select>
          </div>
          <div>
            <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Owner</label>
            <select value={owner} onChange={e => setOwner(e.target.value as typeof owner)}
              className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust bg-white">
              <option value="product">Product</option>
              <option value="variant">Variant</option>
              <option value="image">Image</option>
            </select>
          </div>
        </div>

        <div className="mb-3">
          <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Key</label>
          <input value={key} onChange={e => setKey(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '_'))}
            placeholder="e.g. wax_type"
            className="w-full text-xs font-mono border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust" />
        </div>

        <div className="mb-3">
          <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Label</label>
          <input value={label} onChange={e => setLabel(e.target.value)}
            placeholder="e.g. Wax Type"
            className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust" />
        </div>

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Type</label>
            <select value={type} onChange={e => setType(e.target.value)}
              className="w-full text-xs font-mono border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust bg-white">
              {SHOPIFY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Fill Method</label>
            <select value={fillMethod} onChange={e => setFillMethod(e.target.value as typeof fillMethod)}
              className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust bg-white">
              <option value="ai">AI (Gemini)</option>
              <option value="ocr">OCR (image extraction)</option>
              <option value="manual">Manual</option>
            </select>
          </div>
        </div>

        <div className="mb-3">
          <label className="block text-2xs font-semibold text-editorial-muted uppercase tracking-wider mb-1">Description</label>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2}
            placeholder="What this attribute represents and how it's used"
            className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust resize-none" />
        </div>

        <div className="flex gap-4 mb-4">
          <label className="flex items-center gap-1.5 text-xs text-editorial-text cursor-pointer">
            <input type="checkbox" checked={visibleStorefront} onChange={e => setVisibleStorefront(e.target.checked)}
              className="accent-rust" />
            Visible on storefront
          </label>
          <label className="flex items-center gap-1.5 text-xs text-editorial-text cursor-pointer">
            <input type="checkbox" checked={agentic} onChange={e => setAgentic(e.target.checked)}
              className="accent-rust" />
            Eligible for Agentic Catalog
          </label>
        </div>

        {err && <p className="text-xs text-red-600 mb-3">{err}</p>}
        {warn && <p className="text-xs text-amber-600 mb-3">{warn}</p>}

        <div className="flex gap-2 justify-end">
          <button onClick={onClose}
            className="text-xs border border-cream-border text-editorial-text px-4 py-2 rounded hover:bg-cream-dark transition-colors">
            Cancel
          </button>
          <button onClick={save} disabled={saving || !key.trim() || !label.trim()}
            className="flex items-center gap-1.5 text-xs bg-rust text-white px-4 py-2 rounded hover:bg-rust-dark transition-colors disabled:opacity-50 font-semibold">
            {saving && <Loader2 size={11} className="animate-spin" />}
            {saving ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Templates tab (live, editable) ───────────────────────────────────────────

type TemplateField = 'title' | 'descriptionHtml' | 'seoTitle' | 'seoDescription' | 'altText';
const TEMPLATE_FIELDS: TemplateField[] = ['title', 'descriptionHtml', 'seoTitle', 'seoDescription', 'altText'];
const FIELD_DISPLAY: Record<TemplateField, string> = {
  title:           'Title',
  descriptionHtml: 'Description',
  seoTitle:        'SEO Title',
  seoDescription:  'Meta Description',
  altText:         'Alt Text',
};

interface LiveTemplate {
  id: string;
  productType: string;
  field: TemplateField;
  scaffold: string;
  notes: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

function TemplatesTab() {
  const [rows, setRows] = useState<LiveTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<{ productType: string; field: TemplateField; scaffold: string; notes: string }>(
    { productType: '', field: 'title', scaffold: '', notes: '' }
  );
  const [acting, setActing] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = await wapi<{ templates: LiveTemplate[] }>('/api/content-templates');
      setRows(r.templates ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load templates');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  async function saveEdit(t: LiveTemplate, patch: Partial<LiveTemplate>) {
    setActing(t.id);
    try {
      const r = await wapi<{ template: LiveTemplate }>(`/api/content-templates/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setRows(prev => prev.map(row => row.id === t.id ? r.template : row));
      setEditingId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setActing(null);
    }
  }

  async function toggleActive(t: LiveTemplate) {
    await saveEdit(t, { active: !t.active });
  }

  async function deleteTemplate(t: LiveTemplate) {
    if (!confirm(`Delete template "${t.productType} · ${FIELD_DISPLAY[t.field]}"?`)) return;
    setActing(t.id);
    try {
      await wapi(`/api/content-templates/${t.id}`, { method: 'DELETE' });
      setRows(prev => prev.filter(row => row.id !== t.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    } finally {
      setActing(null);
    }
  }

  async function createTemplate() {
    if (!draft.productType.trim() || !draft.scaffold.trim()) return;
    setActing('new');
    try {
      const r = await wapi<{ template: LiveTemplate }>('/api/content-templates', {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setRows(prev => [...prev, r.template]);
      setDraft({ productType: '', field: 'title', scaffold: '', notes: '' });
      setAdding(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Create failed');
    } finally {
      setActing(null);
    }
  }

  if (loading) return <p className="text-sm text-editorial-muted py-8">Loading templates…</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <p className="text-xs text-editorial-muted/80">
          A <em>format</em> like <code className="font-mono bg-cream-dark px-1 rounded">[Brand] [Active] Serum — [Size]</code> tells the AI how to structure that field for that product type.
          {' '}<span className="text-editorial-muted/60">"default" applies when no specific match.</span>
        </p>
        {!adding && (
          <button onClick={() => setAdding(true)}
            className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-text px-3 py-1.5 rounded hover:bg-cream-dark transition-colors shrink-0 ml-3">
            <Plus size={11} /> Add Template
          </button>
        )}
      </div>

      {error && (
        <div className="px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-700 flex items-center gap-2">
          <AlertCircle size={12} /> {error}
          <button onClick={() => setError(null)} className="ml-auto"><X size={11} /></button>
        </div>
      )}

      {adding && (
        <div className="bg-rust/5 border border-rust/30 rounded p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <input value={draft.productType} onChange={e => setDraft(d => ({ ...d, productType: e.target.value }))}
              placeholder="Product type (e.g. Sunscreen, default)" autoFocus
              className="text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust" />
            <select value={draft.field} onChange={e => setDraft(d => ({ ...d, field: e.target.value as TemplateField }))}
              className="text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust bg-white">
              {TEMPLATE_FIELDS.map(f => <option key={f} value={f}>{FIELD_DISPLAY[f]}</option>)}
            </select>
          </div>
          <textarea value={draft.scaffold} onChange={e => setDraft(d => ({ ...d, scaffold: e.target.value }))}
            placeholder="Format scaffold (e.g. [Brand] [Key Actives] [Product Type] - [Size], for [Skin Type])" rows={2}
            className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust resize-none" />
          <input value={draft.notes} onChange={e => setDraft(d => ({ ...d, notes: e.target.value }))}
            placeholder="Optional notes / constraints"
            className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust" />
          <div className="flex gap-2 justify-end">
            <button onClick={() => { setAdding(false); setDraft({ productType: '', field: 'title', scaffold: '', notes: '' }); }}
              className="text-xs text-editorial-muted/60 hover:text-navy">Cancel</button>
            <button onClick={createTemplate} disabled={acting === 'new' || !draft.productType.trim() || !draft.scaffold.trim()}
              className="flex items-center gap-1 text-xs bg-rust text-white px-3 py-1.5 rounded hover:bg-rust-dark transition-colors disabled:opacity-40 font-semibold">
              {acting === 'new' && <Loader2 size={10} className="animate-spin" />}
              Create
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div className="grid gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '120px 110px 1fr 70px 70px' }}>
          <span>Product Type</span>
          <span>Field</span>
          <span>Format &amp; example</span>
          <span>Active</span>
          <span />
        </div>

        <div className="divide-y divide-cream-border/60">
          {rows.map(t => (
            <TemplateRow key={t.id}
              template={t}
              isEditing={editingId === t.id}
              isActing={acting === t.id}
              onStartEdit={() => setEditingId(t.id)}
              onCancelEdit={() => setEditingId(null)}
              onSaveEdit={(patch) => saveEdit(t, patch)}
              onToggle={() => toggleActive(t)}
              onDelete={() => deleteTemplate(t)}
            />
          ))}
          {rows.length === 0 && (
            <div className="px-4 py-10 text-center text-sm text-editorial-muted">
              No templates yet. Add one to override the hardcoded prompt scaffolds.
            </div>
          )}
        </div>
      </div>

      <p className="text-2xs text-editorial-muted/60">
        <span className="font-semibold">{rows.filter(r => r.active).length}</span> of {rows.length} active · Lookup priority: exact (productType + field) → default fallback → hardcoded.
      </p>
    </div>
  );
}

// Sample values for rendering an example next to each format. Keep these
// realistic so the user can read the example and immediately see what the
// AI would produce when applied to a real product.
const TEMPLATE_SAMPLE_VALUES: Record<string, string> = {
  Brand: 'Aqualogica',
  Vendor: 'Aqualogica',
  'Key Actives': 'Vitamin C',
  'Active Name': 'Vitamin C',
  'Active%': '5%',
  Active: 'Vitamin C',
  'Product Type': 'Serum',
  Size: '30 ml',
  'Size/Volume': '30 ml',
  Volume: '30 ml',
  'Pack Size': '30 ml',
  'Skin Type': 'Oily Skin',
  'Skin Concern': 'Dull Skin',
  'Skin Type/Concern': 'Oily Skin',
  'SPF if applicable': 'SPF 50+',
  'Product Title': 'Vitamin C Serum',
  'Kit Name': 'Detan Duo',
  'Kit Theme': 'Brightening',
  N: '50',
  '+++': '++++',
  'Item A': 'Sunscreen',
  'Item B': 'Cleanser',
  role: 'cleanser',
  X: '15',
};

function renderTemplatePreview(scaffold: string): { tokens: Array<{ kind: 'text' | 'placeholder'; value: string }>; sample: string } {
  if (!scaffold) return { tokens: [], sample: '' };
  // Split on bracketed placeholders. Keep the text between brackets too.
  const parts = scaffold.split(/(\[[^\]]+\])/g).filter(Boolean);
  const tokens: Array<{ kind: 'text' | 'placeholder'; value: string }> = parts.map(p => {
    if (p.startsWith('[') && p.endsWith(']')) {
      return { kind: 'placeholder', value: p.slice(1, -1) };
    }
    return { kind: 'text', value: p };
  });
  const sample = tokens
    .map(t => t.kind === 'placeholder' ? (TEMPLATE_SAMPLE_VALUES[t.value] ?? `〈${t.value}〉`) : t.value)
    .join('');
  return { tokens, sample };
}

function TemplateRow({
  template, isEditing, isActing,
  onStartEdit, onCancelEdit, onSaveEdit, onToggle, onDelete,
}: {
  template: LiveTemplate;
  isEditing: boolean;
  isActing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (patch: Partial<LiveTemplate>) => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const [productType, setProductType] = useState(template.productType);
  const [field, setField] = useState<TemplateField>(template.field);
  const [scaffold, setScaffold] = useState(template.scaffold);
  const [notes, setNotes] = useState(template.notes);

  useEffect(() => {
    if (isEditing) {
      setProductType(template.productType);
      setField(template.field);
      setScaffold(template.scaffold);
      setNotes(template.notes);
    }
  }, [isEditing, template]);

  if (isEditing) {
    return (
      <div className="px-4 py-3 bg-rust/5 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <input value={productType} onChange={e => setProductType(e.target.value)}
            className="text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust" />
          <select value={field} onChange={e => setField(e.target.value as TemplateField)}
            className="text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust bg-white">
            {TEMPLATE_FIELDS.map(f => <option key={f} value={f}>{FIELD_DISPLAY[f]}</option>)}
          </select>
        </div>
        <textarea value={scaffold} onChange={e => setScaffold(e.target.value)} rows={2}
          className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust resize-none" />
        <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="notes"
          className="w-full text-xs border border-cream-border rounded px-2 py-1.5 outline-none focus:border-rust" />
        <div className="flex gap-2 justify-end">
          <button onClick={onCancelEdit} className="text-xs text-editorial-muted/60 hover:text-navy">Cancel</button>
          <button onClick={() => onSaveEdit({ productType, field, scaffold, notes })}
            disabled={isActing || !productType.trim() || !scaffold.trim()}
            className="flex items-center gap-1 text-xs bg-rust text-white px-3 py-1.5 rounded hover:bg-rust-dark transition-colors disabled:opacity-40 font-semibold">
            {isActing && <Loader2 size={10} className="animate-spin" />}
            Save
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`grid gap-3 px-4 py-3 items-start transition-colors hover:bg-cream-dark/20 ${!template.active ? 'opacity-60' : ''} ${isActing ? 'opacity-50' : ''}`}
      style={{ gridTemplateColumns: '120px 110px 1fr 70px 70px' }}>
      <span className="text-xs font-medium text-navy mt-0.5">{template.productType}</span>
      <span className="text-2xs bg-navy/8 text-navy border border-navy/15 px-1.5 py-0.5 rounded w-fit mt-0.5">{FIELD_DISPLAY[template.field]}</span>
      <div className="min-w-0 space-y-1">
        {(() => {
          const { tokens, sample } = renderTemplatePreview(template.scaffold);
          return (
            <>
              <div className="text-xs text-editorial-text font-mono leading-relaxed flex flex-wrap items-center gap-1">
                {tokens.map((t, i) =>
                  t.kind === 'placeholder'
                    ? <span key={i} className="bg-rust/10 text-rust border border-rust/20 px-1.5 py-0.5 rounded text-2xs font-medium">{t.value}</span>
                    : <span key={i} className="text-editorial-text">{t.value}</span>
                )}
              </div>
              <p className="text-2xs text-editorial-muted/70 italic">
                <span className="text-editorial-muted/50 not-italic">Example:</span> {sample}
              </p>
            </>
          );
        })()}
        {template.notes && <p className="text-2xs text-editorial-muted/60 italic">{template.notes}</p>}
      </div>
      <button onClick={onToggle} disabled={isActing}
        className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded font-medium transition-colors w-fit ${
          template.active
            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            : 'bg-cream-dark text-editorial-muted border border-cream-border hover:bg-cream-border'
        }`}>
        {template.active ? <CheckCircle2 size={10} /> : <X size={10} />}
        {template.active ? 'On' : 'Off'}
      </button>
      <div className="flex items-center gap-1">
        <button onClick={onStartEdit} disabled={isActing}
          className="w-6 h-6 flex items-center justify-center text-editorial-muted/40 hover:text-navy transition-colors">
          <Pencil size={11} />
        </button>
        <button onClick={onDelete} disabled={isActing}
          className="w-6 h-6 flex items-center justify-center text-editorial-muted/40 hover:text-red-500 transition-colors">
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  );
}

// ─── Rules tab (derived from live metafield registry) ────────────────────────

function RulesTab({ brand }: { brand: string }) {
  const [data, setData] = useState<MetafieldRegistryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = brand ? `?brand=${encodeURIComponent(brand)}` : '';
    wapi<MetafieldRegistryResponse>(`/api/metafields/registry${params}`)
      .then(r => { if (!cancelled) { setData(r); setError(null); } })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load rules.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [brand]);

  if (loading) return <p className="text-sm text-editorial-muted py-8">Loading rules…</p>;
  if (error || !data) return <p className="text-sm text-red-500 py-8">{error}</p>;

  const fillMethodLabel = (m: MetafieldRegistryRow['fillMethod']) =>
    m === 'ai' ? 'AI' : m === 'ocr' ? 'OCR' : 'Manual';

  const fillMethodClass = (m: MetafieldRegistryRow['fillMethod']) =>
    m === 'ocr'  ? 'bg-amber-100 text-amber-700'
    : m === 'ai' ? 'bg-rust/10 text-rust'
    :              'bg-cream-dark text-editorial-muted border border-cream-border';

  const lockLabel = (l: MetafieldRegistryRow['lockState']) =>
    l === 'compliance_lock' ? 'Compliance'
    : l === 'manual_lock'   ? 'Manual lock'
    :                          'Auto';

  const lockClass = (l: MetafieldRegistryRow['lockState']) =>
    l === 'compliance_lock' ? 'bg-red-100 text-red-700 border border-red-200'
    : l === 'manual_lock'   ? 'bg-blue-100 text-blue-700 border border-blue-200'
    :                          'bg-cream-dark text-editorial-muted border border-cream-border';

  return (
    <div className="space-y-3">
      <p className="text-sm text-editorial-muted">
        Fill gate (AI / OCR / Manual) + compliance lock derived from each metafield's registry config. To change a rule, edit the metafield in the Attributes tab.
      </p>

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div className="grid gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '1fr 70px 130px 1fr' }}>
          <span>Field</span>
          <span>Gate</span>
          <span>Compliance</span>
          <span>Description</span>
        </div>

        <div className="divide-y divide-cream-border/60">
          {data.rows.map(r => {
            const id = `${r.namespace}.${r.key}`;
            return (
              <div key={id}
                className="grid gap-3 px-4 py-3 items-start hover:bg-cream-dark/20 transition-colors"
                style={{ gridTemplateColumns: '1fr 70px 130px 1fr' }}>
                <div className="min-w-0">
                  <code className="text-xs font-mono text-navy bg-cream-dark border border-cream-border px-2 py-0.5 rounded inline-block max-w-full truncate">{id}</code>
                  <span className="text-2xs text-editorial-muted/60 ml-2">{r.label}</span>
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold w-fit ${fillMethodClass(r.fillMethod)}`}>
                  {fillMethodLabel(r.fillMethod)}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium w-fit ${lockClass(r.lockState)}`}>
                  {lockLabel(r.lockState)}
                </span>
                <span className="text-xs text-editorial-muted leading-relaxed">{r.description || '—'}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Automation tab (live workflows + on/off toggle) ──────────────────────────

interface WorkflowView {
  key: string;
  label: string;
  description: string;
  autoApplyFields: string[];
  approvalRequiredFields: string[];
  enabled: boolean;
  updatedAt: string;
}

const TRIGGER_TYPE: Record<string, 'webhook' | 'cron'> = {
  product_created:  'webhook',
  product_updated:  'webhook',
  image_uploaded:   'webhook',
  discount_created: 'webhook',
  nightly_audit:    'cron',
};

interface DriftStatus {
  lastRun: {
    startedAt: string;
    completedAt: string;
    staleAtStart: number;
    productsProcessed: number;
    workflowsApplied: number;
    workflowsQueued: number;
    errors: Array<{ productId: string; message: string }>;
  } | null;
  nextRunAt: string | null;
  staleCount: number;
  intervalDays: number;
}

function AutomationTab() {
  const [rows, setRows] = useState<WorkflowView[]>([]);
  const [drift, setDrift] = useState<DriftStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runMsg, setRunMsg] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [w, d] = await Promise.all([
        wapi<{ workflows: WorkflowView[] }>('/api/workflows'),
        wapi<DriftStatus>('/api/drift/status'),
      ]);
      setRows(w.workflows ?? []);
      setDrift(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load automation state');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  async function runDriftNow() {
    setRunning(true); setRunMsg(null);
    try {
      const r = await wapi<DriftStatus['lastRun']>('/api/drift/run', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const processed = r?.productsProcessed ?? 0;
      const applied = r?.workflowsApplied ?? 0;
      const queued = r?.workflowsQueued ?? 0;
      const errs = r?.errors?.length ?? 0;
      setRunMsg(`Drift pass complete — ${processed} products processed · ${applied} applied · ${queued} queued${errs ? ` · ${errs} errors` : ''}`);
      // refresh drift status
      const d = await wapi<DriftStatus>('/api/drift/status');
      setDrift(d);
    } catch (e) {
      setRunMsg(e instanceof Error ? e.message : 'Drift run failed');
    } finally {
      setRunning(false);
    }
  }

  async function toggle(w: WorkflowView) {
    setActing(w.key);
    try {
      const r = await wapi<{ workflow: WorkflowView }>(`/api/workflows/${w.key}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !w.enabled }),
      });
      setRows(prev => prev.map(row => row.key === w.key ? r.workflow : row));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Toggle failed');
    } finally {
      setActing(null);
    }
  }

  if (loading) return <p className="text-sm text-editorial-muted py-8">Loading workflows…</p>;

  return (
    <div className="space-y-3">
      <p className="text-sm text-editorial-muted">
        Event-based and scheduled workflows. Toggle Off to stop a workflow from firing automatically — UI runs and webhook handlers both honor the gate.
      </p>

      {error && (
        <div className="px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-700 flex items-center gap-2">
          <AlertCircle size={12} /> {error}
          <button onClick={() => setError(null)} className="ml-auto"><X size={11} /></button>
        </div>
      )}

      {/* Drift cron status + manual run */}
      {drift && (
        <div className="bg-white border border-cream-border rounded p-4">
          <div className="flex items-start gap-4">
            <div className="flex items-center gap-2 shrink-0">
              <Clock size={14} className="text-rust" />
              <span className="text-sm font-semibold text-navy">Drift refresh</span>
            </div>
            <div className="flex-1 min-w-0 grid grid-cols-3 gap-4 text-xs">
              <div>
                <p className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">Cadence</p>
                <p className="text-navy mt-0.5">every {drift.intervalDays} days</p>
              </div>
              <div>
                <p className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">Stale products</p>
                <p className={`mt-0.5 ${drift.staleCount > 0 ? 'text-rust font-semibold' : 'text-navy'}`}>{drift.staleCount} pending re-eval</p>
              </div>
              <div>
                <p className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">Next auto-run</p>
                <p className="text-navy mt-0.5">
                  {drift.nextRunAt
                    ? new Date(drift.nextRunAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                    : '—'}
                </p>
              </div>
            </div>
            <button onClick={runDriftNow} disabled={running}
              className="flex items-center gap-1.5 text-xs bg-rust hover:bg-rust-dark text-white px-3 py-2 rounded transition-colors disabled:opacity-60 font-semibold shrink-0">
              {running ? <Loader2 size={11} className="animate-spin" /> : <Zap size={11} />}
              {running ? 'Running…' : 'Run drift now'}
            </button>
          </div>
          {runMsg && (
            <div className="mt-3 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-700 flex items-center gap-2">
              <CheckCircle2 size={11} /> {runMsg}
              <button onClick={() => setRunMsg(null)} className="ml-auto"><X size={10} /></button>
            </div>
          )}
          {drift.lastRun && (
            <p className="mt-2 text-2xs text-editorial-muted/60">
              Last run: {new Date(drift.lastRun.completedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })} —
              {' '}{drift.lastRun.productsProcessed} processed · {drift.lastRun.workflowsApplied} applied · {drift.lastRun.workflowsQueued} queued
              {drift.lastRun.errors.length > 0 && <> · <span className="text-red-600">{drift.lastRun.errors.length} errors</span></>}
            </p>
          )}
        </div>
      )}

      <div className="grid gap-4 px-4 py-2.5 bg-cream-dark border border-cream-border rounded-t text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
        style={{ gridTemplateColumns: '1fr 110px 1fr 70px' }}>
        <span>Workflow</span>
        <span>Trigger</span>
        <span>Fields touched</span>
        <span>Enabled</span>
      </div>

      <div className="bg-white border border-t-0 border-cream-border rounded-b shadow-sm divide-y divide-cream-border/60 -mt-3">
        {rows.map(w => {
          const triggerType = TRIGGER_TYPE[w.key] ?? 'webhook';
          return (
            <div key={w.key}
              className={`grid gap-4 px-4 py-3 items-start hover:bg-cream-dark/20 transition-colors ${!w.enabled ? 'opacity-60' : ''}`}
              style={{ gridTemplateColumns: '1fr 110px 1fr 70px' }}>
              <div>
                <p className="text-sm font-medium text-navy">{w.label}</p>
                <p className="text-2xs text-editorial-muted/70 mt-0.5">{w.description}</p>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-editorial-muted">
                {triggerType === 'cron'
                  ? <Clock size={11} className="text-editorial-muted/50 shrink-0" />
                  : <Webhook size={11} className="text-editorial-muted/50 shrink-0" />}
                <span className="truncate">{w.key}</span>
              </div>

              <div className="space-y-1">
                {w.autoApplyFields.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    <span className="text-2xs text-editorial-muted/60">auto:</span>
                    {w.autoApplyFields.map(f => (
                      <span key={f} className="text-2xs bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded">
                        {f}
                      </span>
                    ))}
                  </div>
                )}
                {w.approvalRequiredFields.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    <span className="text-2xs text-editorial-muted/60">queued:</span>
                    {w.approvalRequiredFields.map(f => (
                      <span key={f} className="text-2xs bg-amber-50 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded">
                        {f}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <button onClick={() => toggle(w)} disabled={acting === w.key}
                className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded font-medium transition-colors w-fit h-fit ${
                  w.enabled
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'bg-cream-dark text-editorial-muted border border-cream-border hover:bg-cream-border'
                }`}>
                {acting === w.key ? <Loader2 size={10} className="animate-spin" /> : (w.enabled ? <CheckCircle2 size={10} /> : <X size={10} />)}
                {w.enabled ? 'On' : 'Off'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Integration card ─────────────────────────────────────────────────────────

type TestState = 'idle' | 'testing' | 'pass' | 'fail';

function IntegrationCard({
  icon, name, envKey, description,
  testState, testMs, testMsg, onTest,
  extraActions, resultMsg, onDismissResult,
}: {
  icon: React.ReactNode;
  name: string;
  envKey: string;
  description: string;
  testState: TestState;
  testMs: number | null;
  testMsg: string | null;
  onTest: () => void;
  extraActions?: React.ReactNode;
  resultMsg?: string | null;
  onDismissResult?: () => void;
}) {
  return (
    <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
      <div className="px-5 py-4 flex items-start gap-4">
        <div className="w-9 h-9 bg-cream-dark border border-cream-border rounded flex items-center justify-center shrink-0 mt-0.5">
          {icon}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <p className="text-sm font-semibold text-navy">{name}</p>
            {testState === 'pass' && (
              <span className="flex items-center gap-1 text-2xs font-semibold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">
                <CheckCircle2 size={9} /> Connected {testMs !== null && `· ${testMs}ms`}
              </span>
            )}
            {testState === 'fail' && (
              <span className="flex items-center gap-1 text-2xs font-semibold bg-red-100 text-red-600 px-2 py-0.5 rounded-full">
                <AlertCircle size={9} /> Failed
              </span>
            )}
            {testState === 'idle' && (
              <span className="text-2xs text-editorial-muted/50 bg-cream-dark border border-cream-border px-2 py-0.5 rounded-full">Unknown</span>
            )}
          </div>
          <p className="text-xs text-editorial-muted/70 mb-1">{description}</p>
          <code className="text-2xs text-editorial-muted/50 font-mono">{envKey}</code>
          {testMsg && <p className="text-2xs text-editorial-muted mt-1 italic">{testMsg}</p>}
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          {extraActions}
          <button onClick={onTest} disabled={testState === 'testing'}
            className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-text px-3 py-1.5 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
            {testState === 'testing' ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
            {testState === 'testing' ? 'Testing…' : 'Test Connection'}
          </button>
        </div>
      </div>

      {resultMsg && (
        <div className="px-5 py-2.5 bg-cream-dark border-t border-cream-border flex items-center gap-2 text-xs text-editorial-muted">
          <span>{resultMsg}</span>
          {onDismissResult && (
            <button onClick={onDismissResult} className="ml-auto text-editorial-muted/40 hover:text-navy">
              <X size={12} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Integrations tab ─────────────────────────────────────────────────────────

function IntegrationsTab() {
  const [shopifyTest, setShopifyTest] = useState<TestState>('idle');
  const [shopifyMs, setShopifyMs]     = useState<number | null>(null);
  const [shopifyMsg, setShopifyMsg]   = useState<string | null>(null);
  const [syncing, setSyncing]         = useState(false);
  const [syncMsg, setSyncMsg]         = useState<string | null>(null);

  const [geminiTest, setGeminiTest]   = useState<TestState>('idle');
  const [geminiMs, setGeminiMs]       = useState<number | null>(null);
  const [geminiMsg, setGeminiMsg]     = useState<string | null>(null);
  const [geminiModel, setGeminiModel] = useState<GeminiModel>(
    () => (localStorage.getItem('webops_gemini_model') as GeminiModel | null) ?? DEFAULT_GEMINI_MODEL
  );

  const [kbTest, setKbTest]           = useState<TestState>('idle');
  const [kbMs, setKbMs]               = useState<number | null>(null);
  const [kbMsg, setKbMsg]             = useState<string | null>(null);
  const [kbPushing, setKbPushing]     = useState(false);
  const [kbPushMsg, setKbPushMsg]     = useState<string | null>(null);

  // ── Shopify ────────────────────────────────────────────────────────────────

  async function testShopify() {
    setShopifyTest('testing'); setShopifyMs(null); setShopifyMsg(null);
    const t0 = Date.now();
    try {
      await wapi('/api/shopify/health');
      setShopifyTest('pass'); setShopifyMs(Date.now() - t0);
    } catch (e) {
      try {
        await wapi('/health');
        setShopifyTest('pass'); setShopifyMs(Date.now() - t0);
        setShopifyMsg('Backend reachable (Shopify-specific health endpoint not yet implemented)');
      } catch {
        setShopifyTest('fail');
        setShopifyMsg(e instanceof Error ? e.message : 'Unreachable');
      }
    }
  }

  async function syncShopify() {
    setSyncing(true); setSyncMsg(null);
    try {
      const res = await wapi<{ synced: number; message?: string }>('/api/shopify/sync', { method: 'POST' });
      setSyncMsg(`Synced ${res.synced ?? '?'} products from Shopify`);
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : 'Sync failed');
    } finally { setSyncing(false); }
  }

  // ── Gemini ─────────────────────────────────────────────────────────────────

  function saveModel(m: GeminiModel) {
    setGeminiModel(m);
    localStorage.setItem('webops_gemini_model', m);
  }

  async function testGemini() {
    setGeminiTest('testing'); setGeminiMs(null); setGeminiMsg(null);
    const t0 = Date.now();
    try {
      try {
        await wapi('/api/gemini/health');
        setGeminiTest('pass'); setGeminiMs(Date.now() - t0);
      } catch {
        const res = await wapi<{ summary?: { queued?: number } }>('/api/run', {
          method: 'POST',
          body: JSON.stringify({ scope: { type: 'all' }, categories: ['content'], dryRun: true, minConfidenceForAutoApply: 85, actor: 'ui-gemini-test' }),
        });
        setGeminiTest('pass'); setGeminiMs(Date.now() - t0);
        setGeminiMsg(`Test run complete — ${res?.summary?.queued ?? '?'} items queued`);
      }
    } catch (e) {
      setGeminiTest('fail');
      setGeminiMsg(e instanceof Error ? e.message : 'Gemini unreachable');
    }
  }

  // ── Knowledge Base ─────────────────────────────────────────────────────────

  async function testKb() {
    setKbTest('testing'); setKbMs(null); setKbMsg(null);
    const t0 = Date.now();
    try {
      await wapi('/api/kb/health');
      setKbTest('pass'); setKbMs(Date.now() - t0);
    } catch (e) {
      setKbTest('fail');
      setKbMsg(e instanceof Error ? e.message : 'KB endpoint unreachable');
    }
  }

  async function pushFAQs() {
    setKbPushing(true); setKbPushMsg(null);
    try {
      const res = await wapi<{ pushed?: number; skipped?: number; blocked?: boolean; reason?: string }>('/api/kb/push', { method: 'POST', body: JSON.stringify({ scope: { type: 'all' }, actor: 'ui' }) });
      if (res.blocked) {
        setKbPushMsg(res.reason || 'KB push is blocked until Shopify metaobjects are configured.');
      } else {
        setKbPushMsg(`Pushed ${res.pushed ?? 0} FAQs to Shopify Metaobjects`);
      }
    } catch (e) {
      setKbPushMsg(e instanceof Error ? e.message : 'Push failed');
    } finally { setKbPushing(false); }
  }

  // ── Passive integrations ───────────────────────────────────────────────────

  const PASSIVE = [
    { name: 'Shopify Storefront API', key: 'STOREFRONT_API_KEY', icon: '🏪' },
    { name: 'Google Vision (OCR)',    key: 'GOOGLE_VISION_KEY',  icon: '👁' },
    { name: 'FX / Currency API',      key: 'FX_API_KEY',         icon: '💱' },
  ];

  return (
    <div className="space-y-4">

      {/* ── Shopify Admin API ── */}
      <IntegrationCard
        icon={<ShoppingBag size={16} className="text-[#5c6ac4]" />}
        name="Shopify Admin API"
        envKey="SHOPIFY_ACCESS_TOKEN"
        description="Product sync, metafield writes, taxonomy, collections, inventory"
        testState={shopifyTest} testMs={shopifyMs} testMsg={shopifyMsg} onTest={testShopify}
        extraActions={
          <button onClick={syncShopify} disabled={syncing}
            className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-text px-3 py-1.5 rounded hover:bg-cream-dark transition-colors disabled:opacity-60">
            {syncing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            {syncing ? 'Syncing…' : 'Sync Now'}
          </button>
        }
        resultMsg={syncMsg}
        onDismissResult={() => setSyncMsg(null)}
      />

      {/* ── Gemini ── */}
      <IntegrationCard
        icon={<Cpu size={16} className="text-rust" />}
        name="Gemini API"
        envKey="GEMINI_API_KEY"
        description="AI content generation — titles, descriptions, alt text, FAQs, attribute fill"
        testState={geminiTest} testMs={geminiMs} testMsg={geminiMsg} onTest={testGemini}
        extraActions={
          <div className="flex items-center gap-2">
            <label className="text-2xs text-editorial-muted font-medium">Model:</label>
            <select
              value={geminiModel}
              onChange={e => saveModel(e.target.value as GeminiModel)}
              className="text-xs border border-cream-border rounded px-2 py-1.5 bg-cream focus:outline-none text-navy"
            >
              <option value="gemini-3.1-pro-preview">gemini-3.1-pro-preview</option>
              <option value="gemini-2.0-flash">gemini-2.0-flash</option>
              <option value="gemini-1.5-pro">gemini-1.5-pro</option>
              <option value="gemini-1.5-flash">gemini-1.5-flash</option>
            </select>
            <span className="text-2xs text-editorial-muted/50 italic">Preferred — backend must match</span>
          </div>
        }
      />

      {/* ── Knowledge Base (Metaobjects) ── */}
      <IntegrationCard
        icon={<BookOpen size={16} className="text-emerald-600" />}
        name="Knowledge Base (Metaobjects)"
        envKey="KB_SHOPIFY_METAOBJECT"
        description="FAQ and knowledge base entries stored as Shopify Metaobjects — surfaced on PDP and in storefront search"
        testState={kbTest} testMs={kbMs} testMsg={kbMsg} onTest={testKb}
        extraActions={
          <div className="flex items-center gap-2">
            <button
              onClick={pushFAQs}
              disabled={kbPushing}
              className="flex items-center gap-1.5 text-xs border border-emerald-200 bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded hover:bg-emerald-100 transition-colors disabled:opacity-60"
            >
              {kbPushing ? <Loader2 size={11} className="animate-spin" /> : <ArrowRight size={11} />}
              {kbPushing ? 'Pushing…' : 'Push FAQs'}
            </button>
          </div>
        }
        resultMsg={kbPushMsg}
        onDismissResult={() => setKbPushMsg(null)}
      />

      {/* ── Passive integrations ── */}
      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 bg-cream-dark border-b border-cream-border">
          <p className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">Additional Integrations</p>
        </div>
        <div className="divide-y divide-cream-border/60">
          {PASSIVE.map(p => (
            <div key={p.name} className="flex items-center gap-4 px-4 py-3">
              <div className="w-8 h-8 bg-cream-dark border border-cream-border rounded flex items-center justify-center text-base shrink-0">{p.icon}</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-navy">{p.name}</p>
                <code className="text-2xs text-editorial-muted/60 font-mono">{p.key}</code>
              </div>
              <span className="text-2xs text-editorial-muted/50 bg-cream-dark border border-cream-border px-2 py-0.5 rounded">Unknown</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Breadcrumbs tab ──────────────────────────────────────────────────────────

const BREADCRUMB_PREVIEWS = [
  { type: 'Sunscreen',  path: ['Home', 'Skincare', 'Sun Protection', '{product}'] },
  { type: 'Serum',      path: ['Home', 'Skincare', 'Serums & Treatments', '{product}'] },
  { type: 'Face Wash',  path: ['Home', 'Skincare', 'Cleansers', 'Face Wash', '{product}'] },
  { type: 'Face Pack',  path: ['Home', 'Skincare', 'Masks & Treatments', '{product}'] },
  { type: 'Moisturiser',path: ['Home', 'Skincare', 'Moisturisers', '{product}'] },
  { type: 'Shampoo',    path: ['Home', 'Hair Care', 'Shampoos', '{product}'] },
  { type: 'Hair Oil',   path: ['Home', 'Hair Care', 'Oils', '{product}'] },
  { type: 'Combo/Kit',  path: ['Home', 'Bundles', '{product}'] },
];

function BreadcrumbsTab({ brand }: { brand: string }) {
  const [separator, setSeparator] = useState('/');
  const [maxDepth, setMaxDepth]   = useState(4);
  const [regenState, setRegenState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [regenMsg, setRegenMsg]   = useState<string | null>(null);

  async function regenerateAll() {
    setRegenState('running'); setRegenMsg(null);
    try {
      const res = await wapi<{ summary?: { queued?: number; autoApplied?: number } }>('/api/run', {
        method: 'POST',
        body: JSON.stringify({
          scope: brand ? { type: 'all' as const, brand } : { type: 'all' as const },
          categories: ['breadcrumbs'],
          dryRun: false,
          minConfidenceForAutoApply: 85,
          actor: 'ui-breadcrumbs-regen',
        }),
      });
      const queued = res?.summary?.queued ?? 0;
      const auto = res?.summary?.autoApplied ?? 0;
      setRegenState('done');
      setRegenMsg(`Regenerated breadcrumbs — ${auto} applied · ${queued} queued for review`);
    } catch (e) {
      setRegenState('error');
      setRegenMsg(e instanceof Error ? e.message : 'Regenerate failed');
    }
  }

  function renderPath(path: string[]) {
    const trimmed = path.slice(0, maxDepth + 1); // +1 for the product node
    return trimmed.map((seg, i) => (
      <span key={i} className="flex items-center gap-1">
        {i > 0 && <span className="text-editorial-muted/40 mx-0.5 font-medium">{separator}</span>}
        <span className={seg === '{product}' ? 'text-rust italic' : 'text-navy'}>{seg}</span>
      </span>
    ));
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-editorial-muted">
        Hierarchical breadcrumb paths generated from collection tree — written to <code className="font-mono text-xs bg-cream-dark border border-cream-border px-1.5 py-0.5 rounded">custom.breadcrumbs</code> metafield.
      </p>

      {/* Settings row */}
      <div className="flex items-center gap-6 bg-white border border-cream-border rounded px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-editorial-muted uppercase tracking-wider">Separator</span>
          <div className="flex gap-1.5">
            {['/', '>', '·'].map(s => (
              <button
                key={s}
                onClick={() => setSeparator(s)}
                className={`w-8 h-8 rounded text-sm font-mono font-semibold transition-colors ${
                  separator === s
                    ? 'bg-navy text-white'
                    : 'bg-cream-dark border border-cream-border text-editorial-muted hover:bg-cream-border'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="h-6 w-px bg-cream-border" />

        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-editorial-muted uppercase tracking-wider">Max Depth</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setMaxDepth(d => Math.max(1, d - 1))}
              className="w-7 h-7 rounded border border-cream-border bg-cream-dark text-editorial-muted hover:bg-cream-border flex items-center justify-center text-sm font-bold"
            >−</button>
            <span className="text-sm font-semibold text-navy w-4 text-center">{maxDepth}</span>
            <button
              onClick={() => setMaxDepth(d => Math.min(6, d + 1))}
              className="w-7 h-7 rounded border border-cream-border bg-cream-dark text-editorial-muted hover:bg-cream-border flex items-center justify-center text-sm font-bold"
            >+</button>
          </div>
          <span className="text-2xs text-editorial-muted/50">levels</span>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button onClick={regenerateAll} disabled={regenState === 'running'}
            className="flex items-center gap-1.5 text-xs bg-rust hover:bg-rust-dark text-white px-3 py-2 rounded transition-colors disabled:opacity-60 font-semibold">
            {regenState === 'running'
              ? <Loader2 size={11} className="animate-spin" />
              : <RefreshCw size={11} />}
            {regenState === 'running' ? 'Regenerating…' : 'Regenerate All'}
          </button>
        </div>
      </div>

      {regenMsg && (
        <div className={`flex items-center gap-2 px-4 py-2 rounded border text-xs ${
          regenState === 'error'
            ? 'bg-red-50 border-red-200 text-red-700'
            : 'bg-emerald-50 border-emerald-200 text-emerald-700'
        }`}>
          {regenState === 'error' ? <AlertCircle size={12} /> : <CheckCircle2 size={12} />}
          <span>{regenMsg}</span>
          <button onClick={() => { setRegenMsg(null); setRegenState('idle'); }} className="ml-auto opacity-60 hover:opacity-100">
            <X size={11} />
          </button>
        </div>
      )}

      {/* Collection hierarchy preview */}
      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 bg-cream-dark border-b border-cream-border flex items-center justify-between">
          <span className="text-2xs font-semibold text-editorial-muted uppercase tracking-wider">Breadcrumb Preview by Product Type</span>
          <span className="text-2xs text-editorial-muted/50">separator: <code className="font-mono">{separator}</code> · max depth: {maxDepth}</span>
        </div>

        <div className="divide-y divide-cream-border/60">
          {BREADCRUMB_PREVIEWS.map(row => (
            <div key={row.type} className="flex items-center gap-4 px-4 py-3 hover:bg-cream-dark/20 transition-colors">
              <span className="text-xs font-medium text-navy w-28 shrink-0">{row.type}</span>
              <div className="flex items-center gap-0 flex-wrap text-xs">
                {renderPath(row.path)}
              </div>
            </div>
          ))}
        </div>
      </div>

      <p className="text-2xs text-editorial-muted/60">
        <span className="text-rust italic">{'{product}'}</span> is replaced by the product title at render time. Paths deeper than max depth are truncated from the root.
      </p>
    </div>
  );
}

// ─── Tag Mappings tab (live, editable) ────────────────────────────────────────

interface TagMapping {
  id: string;
  tagPrefix: string;
  targetField: string;
  example: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

function TagMappingsTab() {
  const [rows, setRows] = useState<TagMapping[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ tagPrefix: '', targetField: '', example: '' });
  const [acting, setActing] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = await wapi<{ mappings: TagMapping[] }>('/api/tag-mappings');
      setRows(r.mappings ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load mappings');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  async function toggleActive(m: TagMapping) {
    setActing(m.id);
    try {
      const r = await wapi<{ mapping: TagMapping }>(`/api/tag-mappings/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: !m.active }),
      });
      setRows(prev => prev.map(row => row.id === m.id ? r.mapping : row));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Toggle failed');
    } finally {
      setActing(null);
    }
  }

  async function saveEdit(m: TagMapping, patch: Partial<TagMapping>) {
    setActing(m.id);
    try {
      const r = await wapi<{ mapping: TagMapping }>(`/api/tag-mappings/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setRows(prev => prev.map(row => row.id === m.id ? r.mapping : row));
      setEditingId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setActing(null);
    }
  }

  async function deleteMapping(m: TagMapping) {
    if (!confirm(`Delete mapping "${m.tagPrefix}" → "${m.targetField}"?`)) return;
    setActing(m.id);
    try {
      await wapi(`/api/tag-mappings/${m.id}`, { method: 'DELETE' });
      setRows(prev => prev.filter(row => row.id !== m.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    } finally {
      setActing(null);
    }
  }

  async function createMapping() {
    if (!draft.tagPrefix.trim() || !draft.targetField.trim()) return;
    setActing('new');
    try {
      const r = await wapi<{ mapping: TagMapping }>('/api/tag-mappings', {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setRows(prev => [...prev, r.mapping]);
      setDraft({ tagPrefix: '', targetField: '', example: '' });
      setAdding(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Create failed');
    } finally {
      setActing(null);
    }
  }

  if (loading) return <p className="text-sm text-editorial-muted py-8">Loading mappings…</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <p className="text-sm text-editorial-muted">
          Map Shopify product tag prefixes to structured attribute fields. Active mappings are applied during attribute sync.
        </p>
        {!adding && (
          <button onClick={() => setAdding(true)}
            className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-text px-3 py-1.5 rounded hover:bg-cream-dark transition-colors">
            <Plus size={11} /> Add Mapping
          </button>
        )}
      </div>

      {error && (
        <div className="px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-700 flex items-center gap-2">
          <AlertCircle size={12} /> {error}
          <button onClick={() => setError(null)} className="ml-auto"><X size={11} /></button>
        </div>
      )}

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div className="grid gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '140px 200px 1fr 70px 70px' }}>
          <span>Tag Prefix</span>
          <span>Target Field</span>
          <span>Example</span>
          <span>Active</span>
          <span />
        </div>

        {adding && (
          <div className="grid gap-3 px-4 py-3 items-center bg-rust/5 border-b border-cream-border/60"
            style={{ gridTemplateColumns: '140px 200px 1fr 70px 70px' }}>
            <input value={draft.tagPrefix} onChange={e => setDraft(d => ({ ...d, tagPrefix: e.target.value }))}
              placeholder="size:" autoFocus
              className="text-xs font-mono border border-cream-border rounded px-2 py-1 outline-none focus:border-rust" />
            <input value={draft.targetField} onChange={e => setDraft(d => ({ ...d, targetField: e.target.value }))}
              placeholder="custom.size"
              className="text-xs font-mono border border-cream-border rounded px-2 py-1 outline-none focus:border-rust" />
            <input value={draft.example} onChange={e => setDraft(d => ({ ...d, example: e.target.value }))}
              placeholder="size:50ml → 50 ml"
              className="text-xs italic border border-cream-border rounded px-2 py-1 outline-none focus:border-rust" />
            <span className="text-2xs text-editorial-muted/60">on by default</span>
            <div className="flex items-center gap-1.5">
              <button onClick={createMapping} disabled={acting === 'new' || !draft.tagPrefix.trim() || !draft.targetField.trim()}
                className="text-xs bg-rust text-white px-2 py-1 rounded hover:bg-rust-dark transition-colors disabled:opacity-40">
                {acting === 'new' ? <Loader2 size={10} className="animate-spin" /> : 'Save'}
              </button>
              <button onClick={() => { setAdding(false); setDraft({ tagPrefix: '', targetField: '', example: '' }); }}
                className="text-xs text-editorial-muted/60 hover:text-navy">
                <X size={11} />
              </button>
            </div>
          </div>
        )}

        <div className="divide-y divide-cream-border/60">
          {rows.map(r => (
            <MappingRow key={r.id}
              mapping={r}
              isEditing={editingId === r.id}
              isActing={acting === r.id}
              onStartEdit={() => setEditingId(r.id)}
              onCancelEdit={() => setEditingId(null)}
              onSaveEdit={(patch) => saveEdit(r, patch)}
              onToggle={() => toggleActive(r)}
              onDelete={() => deleteMapping(r)}
            />
          ))}

          {rows.length === 0 && !adding && (
            <div className="px-4 py-10 text-center text-sm text-editorial-muted">
              No tag mappings yet. Add one to start translating Shopify tags into metafields.
            </div>
          )}
        </div>
      </div>

      <p className="text-2xs text-editorial-muted/60">
        <span className="font-semibold">{rows.filter(r => r.active).length}</span> of {rows.length} mappings active
      </p>
    </div>
  );
}

function MappingRow({
  mapping, isEditing, isActing,
  onStartEdit, onCancelEdit, onSaveEdit, onToggle, onDelete,
}: {
  mapping: TagMapping;
  isEditing: boolean;
  isActing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (patch: Partial<TagMapping>) => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const [tagPrefix, setTagPrefix] = useState(mapping.tagPrefix);
  const [targetField, setTargetField] = useState(mapping.targetField);
  const [example, setExample] = useState(mapping.example);

  useEffect(() => {
    if (isEditing) {
      setTagPrefix(mapping.tagPrefix);
      setTargetField(mapping.targetField);
      setExample(mapping.example);
    }
  }, [isEditing, mapping]);

  if (isEditing) {
    return (
      <div className="grid gap-3 px-4 py-3 items-center bg-rust/5"
        style={{ gridTemplateColumns: '140px 200px 1fr 70px 70px' }}>
        <input value={tagPrefix} onChange={e => setTagPrefix(e.target.value)}
          className="text-xs font-mono border border-cream-border rounded px-2 py-1 outline-none focus:border-rust" />
        <input value={targetField} onChange={e => setTargetField(e.target.value)}
          className="text-xs font-mono border border-cream-border rounded px-2 py-1 outline-none focus:border-rust" />
        <input value={example} onChange={e => setExample(e.target.value)}
          className="text-xs italic border border-cream-border rounded px-2 py-1 outline-none focus:border-rust" />
        <span className="text-2xs text-editorial-muted/60">{mapping.active ? 'on' : 'off'}</span>
        <div className="flex items-center gap-1.5">
          <button onClick={() => onSaveEdit({ tagPrefix, targetField, example })}
            disabled={isActing || !tagPrefix.trim() || !targetField.trim()}
            className="text-xs bg-rust text-white px-2 py-1 rounded hover:bg-rust-dark transition-colors disabled:opacity-40">
            {isActing ? <Loader2 size={10} className="animate-spin" /> : 'Save'}
          </button>
          <button onClick={onCancelEdit} className="text-xs text-editorial-muted/60 hover:text-navy">
            <X size={11} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`grid gap-3 px-4 py-3 items-center transition-colors hover:bg-cream-dark/20 ${!mapping.active ? 'opacity-60' : ''} ${isActing ? 'opacity-50' : ''}`}
      style={{ gridTemplateColumns: '140px 200px 1fr 70px 70px' }}>
      <code className="text-xs font-mono font-semibold text-rust bg-rust/8 border border-rust/20 px-2 py-0.5 rounded">
        {mapping.tagPrefix}
      </code>
      <code className="text-xs font-mono text-navy bg-cream-dark border border-cream-border px-2 py-0.5 rounded truncate">
        {mapping.targetField}
      </code>
      <span className="text-xs text-editorial-muted/70 italic truncate">{mapping.example || '—'}</span>
      <button onClick={onToggle} disabled={isActing}
        className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded font-medium transition-colors w-fit ${
          mapping.active
            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            : 'bg-cream-dark text-editorial-muted border border-cream-border hover:bg-cream-border'
        }`}>
        {mapping.active ? <CheckCircle2 size={10} /> : <X size={10} />}
        {mapping.active ? 'On' : 'Off'}
      </button>
      <div className="flex items-center gap-1">
        <button onClick={onStartEdit} disabled={isActing}
          className="w-6 h-6 flex items-center justify-center text-editorial-muted/40 hover:text-navy transition-colors">
          <Pencil size={11} />
        </button>
        <button onClick={onDelete} disabled={isActing}
          className="w-6 h-6 flex items-center justify-center text-editorial-muted/40 hover:text-red-500 transition-colors">
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function ConfigScreen({ brand }: { brand: string }) {
  const [tab, setTab] = useState<ConfigTab>('attributes');

  return (
    <div className="max-w-5xl">

      {/* Header */}
      <div className="mb-5">
        <h2 className="editorial-heading text-xl">Configuration</h2>
        <p className="text-sm text-editorial-muted mt-0.5">Set rules once, run everywhere</p>
      </div>

      {/* Tab bar */}
      <div className="flex items-center gap-0 border-b border-cream-border mb-3 overflow-x-auto">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors shrink-0 border-b-2 -mb-px ${
              tab === id
                ? 'border-rust text-rust'
                : 'border-transparent text-editorial-muted hover:text-navy hover:border-cream-border'
            }`}
          >
            <Icon size={14} />
            {label}
          </button>
        ))}
      </div>

      {/* Hint for the active tab — plain-English explanation of what this tab controls */}
      <div className="mb-5 px-3 py-2 rounded bg-cream-dark/40 border border-cream-border text-xs text-editorial-text/85">
        {TABS.find(t => t.id === tab)?.hint}
      </div>

      {tab === 'attributes'      && <AttributesTab brand={brand} />}
      {tab === 'templates'       && <TemplatesTab />}
      {tab === 'rules'           && <RulesTab brand={brand} />}
      {tab === 'automation'      && <AutomationTab />}
      {tab === 'integrations'    && <IntegrationsTab />}
      {tab === 'breadcrumbs'     && <BreadcrumbsTab brand={brand} />}
      {tab === 'tag-mappings'    && <TagMappingsTab />}
    </div>
  );
}
