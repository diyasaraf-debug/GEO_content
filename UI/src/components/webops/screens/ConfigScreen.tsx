import { useState } from 'react';
import {
  Tag, FileText, Sliders, Workflow, Plug,
  Plus, Pencil, RefreshCw, Lock,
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
  DEFAULT_GEMINI_MODEL, type GeminiModel,
} from '../webops-api';

// ─── Tab bar ──────────────────────────────────────────────────────────────────

const TABS: { id: ConfigTab; label: string; icon: React.ElementType }[] = [
  { id: 'attributes',     label: 'Attributes',     icon: Tag        },
  { id: 'templates',      label: 'Templates',      icon: FileText   },
  { id: 'rules',          label: 'Rules',          icon: Sliders    },
  { id: 'automation',     label: 'Automation',     icon: Workflow   },
  { id: 'integrations',   label: 'Integrations',   icon: Plug       },
  { id: 'breadcrumbs',    label: 'Breadcrumbs',    icon: GitBranch  },
  { id: 'catalog-mapping',label: 'Catalog Mapping',icon: Map        },
];

// ─── Extended attribute type ──────────────────────────────────────────────────

interface AttributeRow extends MetafieldDef {
  fillRate: number;
  aiCommerce: boolean;
}

// ─── Mock data ────────────────────────────────────────────────────────────────

const MOCK_METAFIELDS: AttributeRow[] = [
  { id: '1',  key: 'skin_concerns',     namespace: 'custom',  valueType: 'list.single_line_text_field', fillMethod: 'AI',     frontendVisible: true,  usedIn: ['Sunscreen', 'Serum', 'Face Pack'],            stability: 'periodic',  fillRate: 78, aiCommerce: true  },
  { id: '2',  key: 'key_ingredients',   namespace: 'custom',  valueType: 'list.single_line_text_field', fillMethod: 'AI',     frontendVisible: true,  usedIn: ['Sunscreen', 'Serum', 'Shampoo'],             stability: 'periodic',  fillRate: 91, aiCommerce: true  },
  { id: '3',  key: 'clinical_results',  namespace: 'custom',  valueType: 'multi_line_text_field',       fillMethod: 'OCR',    frontendVisible: true,  usedIn: ['Sunscreen', 'Serum'],                       stability: 'one-time',  fillRate: 45, aiCommerce: false },
  { id: '4',  key: 'pregnancy_safe',    namespace: 'custom',  valueType: 'boolean',                     fillMethod: 'Manual', frontendVisible: true,  usedIn: ['Sunscreen', 'Serum', 'Face Pack', 'Face Wash'], stability: 'one-time', fillRate: 62, aiCommerce: true  },
  { id: '5',  key: 'free_from',         namespace: 'custom',  valueType: 'list.single_line_text_field', fillMethod: 'AI',     frontendVisible: true,  usedIn: ['Sunscreen', 'Face Pack'],                   stability: 'one-time',  fillRate: 83, aiCommerce: true  },
  { id: '6',  key: 'suitable-for-skin', namespace: 'shopify', valueType: 'list.single_line_text_field', fillMethod: 'AI',     frontendVisible: true,  usedIn: ['Sunscreen', 'Serum', 'Face Pack'],           stability: 'periodic',  fillRate: 71, aiCommerce: true  },
  { id: '7',  key: 'bundle_components', namespace: 'custom',  valueType: 'json',                        fillMethod: 'Manual', frontendVisible: false, usedIn: ['Combo/Kit'],                                stability: 'one-time',  fillRate: 34, aiCommerce: false },
  { id: '8',  key: 'concentration',     namespace: 'custom',  valueType: 'number_decimal',              fillMethod: 'AI',     frontendVisible: true,  usedIn: ['Serum'],                                    stability: 'one-time',  fillRate: 88, aiCommerce: false },
  { id: '9',  key: 'country_of_origin', namespace: 'shopify', valueType: 'single_line_text_field',      fillMethod: 'Manual', frontendVisible: false, usedIn: ['Sunscreen', 'Serum', 'Face Pack', 'Shampoo'], stability: 'one-time', fillRate: 57, aiCommerce: false },
  { id: '10', key: 'condition',         namespace: 'shopify', valueType: 'single_line_text_field',      fillMethod: 'Manual', frontendVisible: false, usedIn: ['All'],                                      stability: 'one-time',  fillRate: 69, aiCommerce: false },
  { id: '11', key: 'what_it_does',      namespace: 'custom',  valueType: 'multi_line_text_field',       fillMethod: 'AI',     frontendVisible: true,  usedIn: ['Sunscreen', 'Serum', 'Face Pack'],           stability: 'periodic',  fillRate: 69, aiCommerce: true  },
];

const MOCK_TEMPLATES: ContentTemplate[] = [
  { id: 't1', name: 'Sunscreen Template',   version: 'v1', productTypes: ['Sunscreen'],                          fieldCount: 8, updatedAt: '2d ago'  },
  { id: 't2', name: 'Serum Template',       version: 'v1', productTypes: ['Serum'],                              fieldCount: 7, updatedAt: '5d ago'  },
  { id: 't3', name: 'Combo/Kit Template',   version: 'v2', productTypes: ['Combo/Kit'],                          fieldCount: 6, updatedAt: '1w ago'  },
  { id: 't4', name: 'Haircare Template',    version: 'v1', productTypes: ['Shampoo', 'Hair Oil', 'Conditioner'], fieldCount: 9, updatedAt: '2w ago'  },
  { id: 't5', name: 'Default Template',     version: 'v1', productTypes: ['All'],                                fieldCount: 5, updatedAt: '1mo ago' },
];

const MOCK_RULES: ProductTypeRule[] = [
  { type: 'Sunscreen', rules: [
    { field: 'clinical_results', gate: 'OCR', compliance: 'Compliance', desc: 'Require OCR scan before filling clinical claims' },
    { field: 'title',            gate: 'AI',  compliance: 'Business',   desc: 'AI-generated; requires business review' },
    { field: 'skin_concerns',    gate: 'AI',  compliance: 'Low',        desc: 'Auto-approve if confidence ≥85%' },
  ]},
  { type: 'Serum', rules: [
    { field: 'concentration',    gate: 'AI',  compliance: 'Low',        desc: 'Extract from product name' },
    { field: 'clinical_results', gate: 'OCR', compliance: 'Compliance', desc: 'Require OCR for clinical claims' },
  ]},
  { type: 'Combo/Kit', rules: [
    { field: 'bundle_components', gate: 'AI', compliance: 'Business',   desc: 'AI infers components; business review required' },
  ]},
];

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

function AttributesTab() {
  const [rows, setRows] = useState(MOCK_METAFIELDS);

  const toggleVisibility = (id: string) =>
    setRows(prev => prev.map(r => r.id === id ? { ...r, frontendVisible: !r.frontendVisible } : r));

  return (
    <div>
      <p className="text-sm text-editorial-muted mb-3">
        Product attributes — controls PDP rendering, AI fill, and AI Commerce eligibility.
      </p>

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        {/* Header */}
        <div
          className="grid gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '1fr 130px 55px 75px 100px 90px 40px 32px' }}
        >
          <span>Field Key</span>
          <span>Type</span>
          <span>Fill</span>
          <span>Stability</span>
          <span>Used In</span>
          <span>Fill Rate</span>
          <span title="Used in AI Commerce features">AI ⚡</span>
          <span />
        </div>

        <div className="divide-y divide-cream-border/60">
          {rows.map(r => (
            <div
              key={r.id}
              className="grid gap-3 px-4 py-3 hover:bg-cream-dark/20 transition-colors items-center"
              style={{ gridTemplateColumns: '1fr 130px 55px 75px 100px 90px 40px 32px' }}
            >
              <div className="min-w-0">
                <code className="text-xs font-mono font-medium text-navy truncate block">
                  {r.namespace}.{r.key}
                </code>
              </div>

              <span className="text-xs font-mono text-editorial-muted bg-cream-dark border border-cream-border px-2 py-0.5 rounded truncate">
                {r.valueType}
              </span>

              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full w-fit ${
                r.fillMethod === 'OCR'   ? 'bg-amber-100 text-amber-700'
                : r.fillMethod === 'AI' ? 'bg-rust/10 text-rust'
                : 'bg-cream-dark text-editorial-muted border border-cream-border'
              }`}>
                {r.fillMethod}
              </span>

              <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded w-fit bg-cream-dark text-editorial-muted border border-cream-border">
                {r.stability === 'one-time' ? <Lock size={9} /> : <RefreshCw size={9} />}
                {r.stability === 'one-time' ? 'Once' : 'Auto'}
              </span>

              <span className="text-xs text-editorial-muted truncate">
                {r.usedIn.slice(0, 2).join(', ')}{r.usedIn.length > 2 ? ` +${r.usedIn.length - 2}` : ''}
              </span>

              <FillRateBar pct={r.fillRate} />

              <button
                onClick={() => toggleVisibility(r.id)}
                title={r.aiCommerce ? 'Used in AI Commerce' : 'Not in AI Commerce'}
                className={`flex items-center justify-center w-7 h-6 rounded text-xs transition-colors ${
                  r.aiCommerce
                    ? 'bg-violet-100 text-violet-700 hover:bg-violet-200'
                    : 'bg-cream-dark text-editorial-muted/30 border border-cream-border hover:bg-cream-border'
                }`}
              >
                <Zap size={10} fill={r.aiCommerce ? 'currentColor' : 'none'} />
              </button>

              <button
                disabled
                title="Delete coming soon"
                className="w-6 h-6 flex items-center justify-center text-editorial-muted/30 rounded cursor-not-allowed"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-4 mt-3 text-2xs text-editorial-muted">
        <span className="flex items-center gap-1"><Zap size={10} className="text-violet-600" fill="currentColor" /> AI ⚡ — field powers personalization / recommendations</span>
        <span>Fill Rate — % of products with this field populated</span>
      </div>
    </div>
  );
}

// ─── Templates tab ────────────────────────────────────────────────────────────

function TemplatesTab() {
  return (
    <div>
      <p className="text-sm text-editorial-muted mb-3">Content templates control AI-generation structure for titles and descriptions.</p>

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        <div
          className="grid gap-4 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '1fr 80px 180px 60px 80px 60px' }}
        >
          <span>Name</span><span>Version</span><span>Product Types</span><span>Fields</span><span>Updated</span><span />
        </div>
        <div className="divide-y divide-cream-border/60">
          {MOCK_TEMPLATES.map(t => (
            <div
              key={t.id}
              className="grid gap-4 px-4 py-3 hover:bg-cream-dark/20 transition-colors items-center"
              style={{ gridTemplateColumns: '1fr 80px 180px 60px 80px 60px' }}
            >
              <span className="text-sm font-medium text-navy">{t.name}</span>
              <span className="text-xs text-editorial-muted bg-cream-dark border border-cream-border px-2 py-0.5 rounded w-fit">{t.version}</span>
              <div className="flex gap-1 flex-wrap">
                {t.productTypes.map(pt => (
                  <span key={pt} className="text-2xs bg-navy/8 text-navy border border-navy/15 px-1.5 py-0.5 rounded">{pt}</span>
                ))}
              </div>
              <span className="text-xs text-editorial-muted">{t.fieldCount} fields</span>
              <span className="text-xs text-editorial-muted/60">{t.updatedAt}</span>
              <button disabled title="Edit coming soon"
                className="flex items-center gap-1 text-xs border border-cream-border text-editorial-muted/40 px-2.5 py-1.5 rounded cursor-not-allowed">
                <Pencil size={11} /> Edit
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Rules tab ────────────────────────────────────────────────────────────────

function RulesTab() {
  const [activeType, setActiveType] = useState(MOCK_RULES[0].type);
  const current = MOCK_RULES.find(r => r.type === activeType);

  return (
    <div>
      <p className="text-sm text-editorial-muted mb-4">AI fill rules and risk thresholds per product type and field.</p>
      <div className="flex items-start gap-4">

        <div className="w-36 shrink-0 bg-white rounded border border-cream-border overflow-hidden">
          {MOCK_RULES.map(rt => (
            <button key={rt.type} onClick={() => setActiveType(rt.type)}
              className={`w-full text-left px-3 py-2.5 text-xs border-b border-cream-border/50 last:border-0 transition-colors ${
                activeType === rt.type
                  ? 'bg-rust/5 text-rust font-semibold border-l-2 border-rust'
                  : 'text-editorial-muted hover:bg-cream-dark border-l-2 border-transparent'
              }`}>
              {rt.type}
            </button>
          ))}
        </div>

        <div className="flex-1 bg-white rounded border border-cream-border shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-cream-border bg-cream-dark flex items-center justify-between">
            <span className="text-xs font-semibold text-navy">{activeType} — Field Rules</span>
            <button disabled title="Coming soon"
              className="flex items-center gap-1 text-xs border border-cream-border text-editorial-muted/40 px-2.5 py-1.5 rounded cursor-not-allowed">
              <Plus size={11} /> Add Rule
            </button>
          </div>

          <div
            className="grid gap-3 px-4 py-2 bg-cream-dark/50 border-b border-cream-border/60 text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
            style={{ gridTemplateColumns: '140px 60px 100px 1fr 32px' }}
          >
            <span>Field</span><span>Gate</span><span>Compliance</span><span>Description</span><span />
          </div>

          <div className="divide-y divide-cream-border/60">
            {current?.rules.map(rule => (
              <div
                key={rule.field}
                className="grid gap-3 px-4 py-3 items-center hover:bg-cream-dark/20 transition-colors"
                style={{ gridTemplateColumns: '140px 60px 100px 1fr 32px' }}
              >
                <code className="text-xs font-mono text-navy bg-cream-dark border border-cream-border px-2 py-0.5 rounded">{rule.field}</code>
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold w-fit ${
                  rule.gate === 'OCR' ? 'bg-amber-100 text-amber-700' : 'bg-rust/10 text-rust'
                }`}>{rule.gate}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold w-fit ${
                  rule.compliance === 'Compliance' ? 'bg-red-100 text-red-600'
                  : rule.compliance === 'Business'  ? 'bg-blue-100 text-blue-700'
                  : 'bg-cream-dark text-editorial-muted border border-cream-border'
                }`}>{rule.compliance}</span>
                <span className="text-xs text-editorial-muted">{rule.desc}</span>
                <button disabled className="w-6 h-6 flex items-center justify-center text-editorial-muted/30 cursor-not-allowed">
                  <Pencil size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Automation tab ───────────────────────────────────────────────────────────

function AutomationTab() {
  return (
    <div>
      <p className="text-sm text-editorial-muted mb-3">Event-based and scheduled workflows that run automatically.</p>

      <div
        className="grid gap-4 px-4 py-2.5 bg-cream-dark border border-cream-border rounded-t text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
        style={{ gridTemplateColumns: '1fr 200px 80px 120px 60px' }}
      >
        <span>Workflow</span><span>Trigger</span><span>Status</span><span>Last Run</span><span />
      </div>

      <div className="bg-white border border-t-0 border-cream-border rounded-b shadow-sm divide-y divide-cream-border/60">
        {MOCK_WORKFLOWS.map(w => (
          <div
            key={w.id}
            className="grid gap-4 px-4 py-3 hover:bg-cream-dark/20 transition-colors items-center"
            style={{ gridTemplateColumns: '1fr 200px 80px 120px 60px' }}
          >
            <div>
              <p className="text-sm font-medium text-navy">{w.name}</p>
              <p className="text-2xs text-editorial-muted/60 mt-0.5">{w.ops.join(' → ')}</p>
            </div>

            <div className="flex items-center gap-1.5 text-xs text-editorial-muted">
              {w.triggerType === 'cron'
                ? <Clock size={11} className="text-editorial-muted/50 shrink-0" />
                : <Webhook size={11} className="text-editorial-muted/50 shrink-0" />
              }
              <span className="truncate">{w.trigger}</span>
            </div>

            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full w-fit ${
              w.status === 'active'
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-cream-dark text-editorial-muted border border-cream-border'
            }`}>
              {w.status}
            </span>

            <span className="text-xs text-editorial-muted/60">
              {w.lastRun ? timeAgo(w.lastRun) : '—'}
            </span>

            <button disabled title="Edit coming soon"
              className="flex items-center gap-1 text-xs border border-cream-border text-editorial-muted/40 px-2.5 py-1.5 rounded cursor-not-allowed w-fit">
              <Pencil size={11} /> Edit
            </button>
          </div>
        ))}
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
          <button disabled title="Set env variable directly"
            className="flex items-center gap-1 text-xs border border-cream-border text-editorial-muted/40 px-3 py-1.5 rounded cursor-not-allowed">
            <Key size={11} /> Manage Key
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
      const res = await wapi<{ pushed: number }>('/api/kb/push', { method: 'POST', body: JSON.stringify({ scope: { type: 'all' }, actor: 'ui' }) });
      setKbPushMsg(`Pushed ${res.pushed ?? '?'} FAQs to Shopify Metaobjects`);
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
            <span className="text-2xs text-editorial-muted/70">
              <span className="font-semibold text-emerald-700">89</span> FAQs synced
            </span>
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
              <button disabled title="Set env variable to configure"
                className="flex items-center gap-1 text-xs border border-cream-border text-editorial-muted/40 px-3 py-1.5 rounded cursor-not-allowed">
                <Key size={11} /> Manage Key
              </button>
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

function BreadcrumbsTab() {
  const [separator, setSeparator] = useState('/');
  const [maxDepth, setMaxDepth]   = useState(4);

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

        <div className="ml-auto">
          <button disabled title="Coming soon"
            className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-muted/40 px-3 py-1.5 rounded cursor-not-allowed">
            <RefreshCw size={11} /> Regenerate All
          </button>
        </div>
      </div>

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

// ─── Catalog Mapping tab ──────────────────────────────────────────────────────

interface MappingRow {
  id: string;
  tagPrefix: string;
  targetField: string;
  example: string;
  active: boolean;
}

const INIT_MAPPINGS: MappingRow[] = [
  { id: 'm1', tagPrefix: 'skin_type:',   targetField: 'custom.skin_concerns',   example: 'skin_type:oily → Oily Skin',           active: true  },
  { id: 'm2', tagPrefix: 'spf:',         targetField: 'custom.spf_value',        example: 'spf:50 → SPF 50',                     active: true  },
  { id: 'm3', tagPrefix: 'ingredient:',  targetField: 'custom.key_ingredients',  example: 'ingredient:niacinamide → Niacinamide', active: true  },
  { id: 'm4', tagPrefix: 'concern:',     targetField: 'custom.skin_concerns',    example: 'concern:acne → Acne',                 active: true  },
  { id: 'm5', tagPrefix: 'free_from:',   targetField: 'custom.free_from',        example: 'free_from:paraben → Paraben-free',    active: true  },
  { id: 'm6', tagPrefix: 'size:',        targetField: 'variants.option',         example: 'size:50ml → 50 ml',                   active: false },
  { id: 'm7', tagPrefix: 'pack_of:',     targetField: 'custom.bundle_components',example: 'pack_of:3 → Bundle of 3',             active: false },
  { id: 'm8', tagPrefix: 'collection:',  targetField: 'shopify.collection',      example: 'collection:sunscreen → Sunscreen',    active: true  },
];

function CatalogMappingTab() {
  const [rows, setRows] = useState(INIT_MAPPINGS);

  const toggleActive = (id: string) =>
    setRows(prev => prev.map(r => r.id === id ? { ...r, active: !r.active } : r));

  return (
    <div className="space-y-4">
      <p className="text-sm text-editorial-muted">
        Map Shopify product tag prefixes to structured attribute fields. Active mappings are applied during attribute sync.
      </p>

      <div className="bg-white rounded border border-cream-border shadow-sm overflow-hidden">
        {/* Header */}
        <div
          className="grid gap-3 px-4 py-2.5 bg-cream-dark border-b border-cream-border text-2xs font-semibold text-editorial-muted uppercase tracking-wider"
          style={{ gridTemplateColumns: '140px 200px 1fr 70px 32px' }}
        >
          <span>Tag Prefix</span>
          <span>Target Field</span>
          <span>Example</span>
          <span>Active</span>
          <span />
        </div>

        <div className="divide-y divide-cream-border/60">
          {rows.map(r => (
            <div
              key={r.id}
              className={`grid gap-3 px-4 py-3 items-center transition-colors hover:bg-cream-dark/20 ${!r.active ? 'opacity-50' : ''}`}
              style={{ gridTemplateColumns: '140px 200px 1fr 70px 32px' }}
            >
              <code className="text-xs font-mono font-semibold text-rust bg-rust/8 border border-rust/20 px-2 py-0.5 rounded">
                {r.tagPrefix}
              </code>

              <code className="text-xs font-mono text-navy bg-cream-dark border border-cream-border px-2 py-0.5 rounded truncate">
                {r.targetField}
              </code>

              <span className="text-xs text-editorial-muted/70 italic truncate">{r.example}</span>

              <button
                onClick={() => toggleActive(r.id)}
                className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded font-medium transition-colors w-fit ${
                  r.active
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'bg-cream-dark text-editorial-muted border border-cream-border hover:bg-cream-border'
                }`}
              >
                {r.active ? <CheckCircle2 size={10} /> : <X size={10} />}
                {r.active ? 'On' : 'Off'}
              </button>

              <button disabled className="w-6 h-6 flex items-center justify-center text-editorial-muted/30 cursor-not-allowed">
                <Pencil size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-2xs text-editorial-muted/60">
          <span className="font-semibold">{rows.filter(r => r.active).length}</span> of {rows.length} mappings active
        </p>
        <button disabled title="Coming soon"
          className="flex items-center gap-1.5 text-xs border border-cream-border text-editorial-muted/40 px-3 py-1.5 rounded cursor-not-allowed">
          <Plus size={11} /> Add Mapping
        </button>
      </div>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function ConfigScreen() {
  const [tab, setTab] = useState<ConfigTab>('attributes');

  return (
    <div className="max-w-5xl">

      {/* Header */}
      <div className="mb-5">
        <h2 className="editorial-heading text-xl">Configuration</h2>
        <p className="text-sm text-editorial-muted mt-0.5">Set rules once, run everywhere</p>
      </div>

      {/* Tab bar */}
      <div className="flex items-center gap-0 border-b border-cream-border mb-6 overflow-x-auto">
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

      {tab === 'attributes'      && <AttributesTab />}
      {tab === 'templates'       && <TemplatesTab />}
      {tab === 'rules'           && <RulesTab />}
      {tab === 'automation'      && <AutomationTab />}
      {tab === 'integrations'    && <IntegrationsTab />}
      {tab === 'breadcrumbs'     && <BreadcrumbsTab />}
      {tab === 'catalog-mapping' && <CatalogMappingTab />}
    </div>
  );
}
