import { useState, useEffect } from 'react';
import {
  Tag,
  FileText,
  Sliders,
  Workflow,
  Plug,
  Plus,
  Save,
  Pencil,
  RefreshCw,
  Lock,
  ChevronDown,
  Eye,
  EyeOff,
  Key,
  Clock,
  Webhook,
  CheckCircle2,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import { getShopifyStatus, syncShopify, ShopifyStatus } from '../api';

type ConfigTab = 'attributes' | 'templates' | 'rules' | 'automation' | 'integrations';

const TABS: { id: ConfigTab; label: string; icon: React.ElementType }[] = [
  { id: 'attributes', label: 'Attributes', icon: Tag },
  { id: 'templates', label: 'Templates', icon: FileText },
  { id: 'rules', label: 'Rules', icon: Sliders },
  { id: 'automation', label: 'Automation', icon: Workflow },
  { id: 'integrations', label: 'Integrations', icon: Plug },
];

interface MetafieldRow {
  key: string;
  namespace: string;
  type: string;
  fillMethod: 'AI' | 'OCR' | 'Manual';
  frontendVisible: boolean;
  usedIn: string[];
  stability: 'one-time' | 'periodic';
}

const METAFIELDS: MetafieldRow[] = [
  { key: 'skin_concerns', namespace: 'custom', type: 'list.single_line_text_field', fillMethod: 'AI', frontendVisible: true, usedIn: ['Sunscreen', 'Serum', 'Face Pack'], stability: 'periodic' },
  { key: 'key_ingredients', namespace: 'custom', type: 'list.single_line_text_field', fillMethod: 'AI', frontendVisible: true, usedIn: ['Sunscreen', 'Serum', 'Shampoo'], stability: 'periodic' },
  { key: 'clinical_results', namespace: 'custom', type: 'multi_line_text_field', fillMethod: 'OCR', frontendVisible: true, usedIn: ['Sunscreen', 'Serum'], stability: 'one-time' },
  { key: 'pregnancy_safe', namespace: 'custom', type: 'boolean', fillMethod: 'Manual', frontendVisible: true, usedIn: ['Sunscreen', 'Serum', 'Face Pack', 'Face Wash'], stability: 'one-time' },
  { key: 'free_from', namespace: 'custom', type: 'list.single_line_text_field', fillMethod: 'AI', frontendVisible: true, usedIn: ['Sunscreen', 'Face Pack'], stability: 'one-time' },
  { key: 'suitable-for-skin', namespace: 'shopify', type: 'list.single_line_text_field', fillMethod: 'AI', frontendVisible: true, usedIn: ['Sunscreen', 'Serum', 'Face Pack'], stability: 'periodic' },
  { key: 'bundle_components', namespace: 'custom', type: 'json', fillMethod: 'Manual', frontendVisible: false, usedIn: ['Combo/Kit'], stability: 'one-time' },
  { key: 'concentration', namespace: 'custom', type: 'number_decimal', fillMethod: 'AI', frontendVisible: true, usedIn: ['Serum'], stability: 'one-time' },
  { key: 'country_of_origin', namespace: 'custom', type: 'single_line_text_field', fillMethod: 'Manual', frontendVisible: false, usedIn: ['Sunscreen', 'Serum', 'Face Pack', 'Shampoo', 'Hair Oil'], stability: 'one-time' },
  { key: 'what_it_does', namespace: 'custom', type: 'multi_line_text_field', fillMethod: 'AI', frontendVisible: true, usedIn: ['Sunscreen', 'Serum', 'Face Pack'], stability: 'periodic' },
];

function VisibilityToggle({ visible, onChange }: { visible: boolean; onChange: () => void }) {
  return (
    <button
      onClick={onChange}
      className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg font-medium transition-colors ${
        visible
          ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
          : 'bg-gray-100 text-gray-400 hover:bg-gray-200'
      }`}
    >
      {visible ? <Eye size={11} /> : <EyeOff size={11} />}
      {visible ? 'Visible' : 'Hidden'}
    </button>
  );
}

function AttributesTab() {
  const [rows, setRows] = useState(METAFIELDS);

  const toggleVisibility = (key: string) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, frontendVisible: !r.frontendVisible } : r)));
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-gray-500">Define custom product attributes and control frontend visibility.</p>
        <button className="flex items-center gap-1.5 text-sm bg-shopify-green text-white px-3 py-2 rounded-lg hover:bg-shopify-dark transition-colors font-medium">
          <Plus size={14} /> Add Attribute
        </button>
      </div>
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="grid gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-400 uppercase tracking-wide"
          style={{ gridTemplateColumns: '1fr 140px 80px 80px 100px 120px 36px' }}>
          <span>Field Key</span>
          <span>Type</span>
          <span>Fill</span>
          <span>Stability</span>
          <span>Used In</span>
          <span>Frontend</span>
          <span />
        </div>
        <div className="divide-y divide-gray-50">
          {rows.map((r) => (
            <div key={r.key} className="grid gap-3 px-4 py-3 hover:bg-gray-50 transition-colors items-center"
              style={{ gridTemplateColumns: '1fr 140px 80px 80px 100px 120px 36px' }}>
              <div>
                <code className="text-xs font-mono font-medium text-gray-800">{r.namespace}.{r.key}</code>
              </div>
              <span className="text-xs text-gray-500 font-mono bg-gray-100 px-2 py-0.5 rounded truncate">{r.type}</span>
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full w-fit ${
                r.fillMethod === 'OCR' ? 'bg-amber-100 text-amber-700'
                : r.fillMethod === 'AI' ? 'bg-blue-100 text-blue-600'
                : 'bg-gray-100 text-gray-500'
              }`}>
                {r.fillMethod}
              </span>
              <span className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-md w-fit ${
                r.stability === 'one-time' ? 'bg-blue-50 text-blue-500' : 'bg-gray-50 text-gray-500'
              }`}>
                {r.stability === 'one-time' ? <Lock size={9} /> : <RefreshCw size={9} />}
                {r.stability === 'one-time' ? 'Once' : 'Auto'}
              </span>
              <span className="text-xs text-gray-400 truncate">{r.usedIn.slice(0, 2).join(', ')}{r.usedIn.length > 2 ? ` +${r.usedIn.length - 2}` : ''}</span>
              <VisibilityToggle visible={r.frontendVisible} onChange={() => toggleVisibility(r.key)} />
              <button className="w-6 h-6 flex items-center justify-center text-gray-300 hover:text-red-400 transition-colors rounded-md hover:bg-red-50">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const TEMPLATES = [
  { id: 'sunscreen-v1', name: 'Sunscreen Template', version: 'v1', types: ['Sunscreen'], updatedAt: '2d ago', fields: 8 },
  { id: 'serum-v1', name: 'Serum Template', version: 'v1', types: ['Serum'], updatedAt: '5d ago', fields: 7 },
  { id: 'combo-v2', name: 'Combo/Kit Template', version: 'v2', types: ['Combo/Kit'], updatedAt: '1w ago', fields: 6 },
  { id: 'haircare-v1', name: 'Haircare Template', version: 'v1', types: ['Shampoo', 'Hair Oil', 'Conditioner'], updatedAt: '2w ago', fields: 9 },
  { id: 'default-v1', name: 'Default Template', version: 'v1', types: ['All'], updatedAt: '1mo ago', fields: 5 },
];

function TemplatesTab() {
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-gray-500">Content templates control structure for AI-generated titles and descriptions.</p>
        <button className="flex items-center gap-1.5 text-sm bg-shopify-green text-white px-3 py-2 rounded-lg hover:bg-shopify-dark transition-colors font-medium">
          <Plus size={14} /> New Template
        </button>
      </div>
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="divide-y divide-gray-100">
          {TEMPLATES.map((t) => (
            <div key={t.id} className="flex items-center gap-4 px-5 py-3.5 hover:bg-gray-50 transition-colors">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-gray-900">{t.name}</span>
                  <span className="text-xs text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">{t.version}</span>
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-xs text-gray-400">{t.fields} fields</span>
                  <span className="text-gray-200">·</span>
                  {t.types.map((ty) => (
                    <span key={ty} className="text-xs bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded-md">{ty}</span>
                  ))}
                </div>
              </div>
              <span className="text-xs text-gray-400">Updated {t.updatedAt}</span>
              <button className="flex items-center gap-1.5 text-xs border border-gray-200 text-gray-600 px-3 py-1.5 rounded-lg hover:bg-gray-100 transition-colors">
                <Pencil size={11} /> Edit
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const RULE_TYPES = [
  { type: 'Sunscreen', rules: [
    { field: 'clinical_results', gate: 'OCR', compliance: 'Compliance', desc: 'Require OCR scan before filling clinical claims' },
    { field: 'title', gate: 'AI', compliance: 'Business', desc: 'AI-generated; requires business review' },
    { field: 'skin_concerns', gate: 'AI', compliance: 'Low', desc: 'Auto-approve if confidence >85%' },
  ]},
  { type: 'Serum', rules: [
    { field: 'concentration', gate: 'AI', compliance: 'Low', desc: 'Extract from product name' },
    { field: 'clinical_results', gate: 'OCR', compliance: 'Compliance', desc: 'Require OCR for clinical claims' },
  ]},
];

function RulesTab() {
  const [activeType, setActiveType] = useState('Sunscreen');
  const current = RULE_TYPES.find((r) => r.type === activeType);

  return (
    <div>
      <p className="text-sm text-gray-500 mb-4">AI fill rules and risk thresholds per product type and field.</p>
      <div className="flex items-start gap-4">
        <div className="w-36 shrink-0">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            {RULE_TYPES.map((rt) => (
              <button
                key={rt.type}
                onClick={() => setActiveType(rt.type)}
                className={`w-full text-left px-3 py-2.5 text-sm border-b border-gray-50 last:border-0 transition-colors ${
                  activeType === rt.type ? 'bg-shopify-light text-shopify-green font-semibold border-l-2 border-shopify-green' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                {rt.type}
              </button>
            ))}
          </div>
        </div>
        <div className="flex-1 bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-800">{activeType} — Field Rules</span>
            <button className="flex items-center gap-1.5 text-xs border border-gray-200 text-gray-600 px-3 py-1.5 rounded-lg hover:bg-gray-50">
              <Plus size={11} /> Add Rule
            </button>
          </div>
          <div className="divide-y divide-gray-50">
            {current?.rules.map((rule) => (
              <div key={rule.field} className="px-5 py-3 flex items-center gap-4">
                <code className="text-xs font-mono text-gray-700 bg-gray-100 px-2 py-1 rounded w-32 shrink-0">{rule.field}</code>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${
                  rule.gate === 'OCR' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-600'
                }`}>{rule.gate}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${
                  rule.compliance === 'Compliance' ? 'bg-red-100 text-red-600'
                  : rule.compliance === 'Business' ? 'bg-orange-100 text-orange-600'
                  : 'bg-gray-100 text-gray-500'
                }`}>{rule.compliance}</span>
                <span className="text-xs text-gray-400 flex-1">{rule.desc}</span>
                <button className="text-gray-300 hover:text-gray-500 transition-colors"><Pencil size={13} /></button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const AUTOMATIONS = [
  { id: 'nightly', name: 'Nightly Audit', trigger: 'Cron · 2:00 AM IST', status: 'active', lastRun: '6h ago', ops: ['Fill Missing Attributes', 'Sync Inventory'] },
  { id: 'new-product', name: 'On Product Create', trigger: 'Webhook · product/create', status: 'active', lastRun: '1d ago', ops: ['Generate Alt Text', 'Standardize Title'] },
  { id: 'discount-sync', name: 'Discount Created', trigger: 'Webhook · discounts/create', status: 'active', lastRun: '3d ago', ops: ['Sync Price Rules'] },
  { id: 'image-upload', name: 'Image Upload Handler', trigger: 'Webhook · product/image', status: 'paused', lastRun: '5d ago', ops: ['Generate Alt Text', 'Run OCR'] },
];

function AutomationTab() {
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-gray-500">Event-based and scheduled workflows that run automatically.</p>
        <button className="flex items-center gap-1.5 text-sm bg-shopify-green text-white px-3 py-2 rounded-lg hover:bg-shopify-dark transition-colors font-medium">
          <Plus size={14} /> New Workflow
        </button>
      </div>
      <div className="space-y-2">
        {AUTOMATIONS.map((a) => (
          <div key={a.id} className="bg-white rounded-xl border border-gray-200 shadow-sm px-5 py-4 flex items-center gap-4">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-sm font-semibold text-gray-900">{a.name}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                  a.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-400'
                }`}>{a.status}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-400 flex items-center gap-1">
                  {a.trigger.startsWith('Cron') ? <Clock size={10} /> : <Webhook size={10} />}
                  {a.trigger}
                </span>
                <span className="text-gray-200">·</span>
                <span className="text-xs text-gray-400">{a.ops.join(' → ')}</span>
              </div>
            </div>
            <span className="text-xs text-gray-400 shrink-0">Last: {a.lastRun}</span>
            <button className="text-xs border border-gray-200 text-gray-600 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-1.5">
              <Pencil size={11} /> Edit
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function IntegrationsTab() {
  const [shopify, setShopify] = useState<ShopifyStatus | null>(null);
  const [shopifyLoading, setShopifyLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ syncedCount: number } | null>(null);

  useEffect(() => {
    getShopifyStatus()
      .then(setShopify)
      .catch(() => setShopify({ configured: false, scopes: [] }))
      .finally(() => setShopifyLoading(false));
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const result = await syncShopify();
      setSyncResult(result);
    } catch (err) {
      console.error(err);
    } finally {
      setSyncing(false);
    }
  };

  const integrations = [
    {
      name: 'Shopify Admin API',
      key: 'SHOPIFY_STORE_DOMAIN + SHOPIFY_ADMIN_ACCESS_TOKEN',
      icon: '🛍',
      status: shopifyLoading ? 'checking' : shopify?.configured ? 'connected' : 'missing',
      detail: shopify?.configured ? `${shopify.scopes.length} scopes granted` : 'Not configured',
      action: shopify?.configured ? (
        <button
          onClick={handleSync}
          disabled={syncing}
          className="flex items-center gap-1.5 text-xs bg-shopify-green text-white px-3 py-1.5 rounded-lg hover:bg-shopify-dark transition-colors font-medium disabled:opacity-60"
        >
          <RefreshCw size={11} className={syncing ? 'animate-spin' : ''} />
          {syncing ? 'Syncing…' : syncResult ? `Synced ${syncResult.syncedCount}` : 'Sync Now'}
        </button>
      ) : (
        <button className="flex items-center gap-1.5 text-xs bg-shopify-green text-white px-3 py-1.5 rounded-lg hover:bg-shopify-dark transition-colors font-medium">
          <Key size={11} /> Configure
        </button>
      ),
    },
    {
      name: 'Gemini (AI Generation)',
      key: 'GOOGLE_APPLICATION_CREDENTIALS',
      icon: '✨',
      status: 'connected',
      detail: 'gemini-2.5-flash + pro-preview · service account auth',
      action: (
        <button className="flex items-center gap-1.5 text-xs border border-gray-200 text-gray-600 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-colors">
          <Key size={11} /> Manage Key
        </button>
      ),
    },
    {
      name: 'Shopify Webhooks',
      key: 'SHOPIFY_WEBHOOK_SECRET',
      icon: '🔗',
      status: 'connected',
      detail: 'product/create · product/update · discounts/create',
      action: (
        <button className="flex items-center gap-1.5 text-xs border border-gray-200 text-gray-600 px-3 py-1.5 rounded-lg hover:bg-gray-50 transition-colors">
          <Key size={11} /> Manage
        </button>
      ),
    },
    {
      name: 'Currency Exchange API',
      key: 'FX_API_KEY',
      icon: '💱',
      status: 'missing',
      detail: 'Required for multi-currency markets',
      action: (
        <button className="flex items-center gap-1.5 text-xs bg-shopify-green text-white px-3 py-1.5 rounded-lg hover:bg-shopify-dark transition-colors font-medium">
          <Key size={11} /> Configure
        </button>
      ),
    },
  ];

  return (
    <div>
      <p className="text-sm text-gray-500 mb-4">Manage API credentials and third-party connections.</p>
      <div className="space-y-2">
        {integrations.map((int) => (
          <div key={int.name} className="bg-white rounded-xl border border-gray-200 shadow-sm px-5 py-4 flex items-center gap-4">
            <div className="w-9 h-9 bg-gray-100 rounded-lg flex items-center justify-center text-lg shrink-0">{int.icon}</div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-gray-900">{int.name}</span>
                <span className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
                  int.status === 'connected' ? 'bg-emerald-100 text-emerald-700'
                  : int.status === 'checking' ? 'bg-gray-100 text-gray-400'
                  : 'bg-red-100 text-red-500'
                }`}>
                  {int.status === 'connected' ? <CheckCircle2 size={9} /> : int.status === 'checking' ? <RefreshCw size={9} className="animate-spin" /> : <AlertCircle size={9} />}
                  {int.status === 'checking' ? 'checking…' : int.status}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <code className="text-xs text-gray-400 font-mono truncate max-w-xs">{int.key}</code>
                {int.detail && <span className="text-xs text-gray-400">· {int.detail}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {int.action}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ConfigScreen() {
  const [tab, setTab] = useState<ConfigTab>('attributes');

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Configuration</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Brand: <button className="font-medium text-gray-700 hover:text-shopify-green transition-colors">Mamaearth <ChevronDown size={12} className="inline" /></button>
          </p>
        </div>
        <button className="flex items-center gap-1.5 bg-shopify-green text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-shopify-dark transition-colors">
          <Save size={14} /> Save Changes
        </button>
      </div>

      <div className="flex items-center gap-0 border-b border-gray-200 mb-6 overflow-x-auto">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors shrink-0 border-b-2 -mb-px ${
              tab === id
                ? 'border-shopify-green text-shopify-green'
                : 'border-transparent text-gray-500 hover:text-gray-800 hover:border-gray-300'
            }`}
          >
            <Icon size={14} />
            {label}
          </button>
        ))}
      </div>

      {tab === 'attributes' && <AttributesTab />}
      {tab === 'templates' && <TemplatesTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'automation' && <AutomationTab />}
      {tab === 'integrations' && <IntegrationsTab />}
    </div>
  );
}
