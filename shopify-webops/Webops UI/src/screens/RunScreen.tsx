import { useState } from 'react';
import {
  Play,
  Clock,
  HelpCircle,
  FileText,
  Layers,
  Database,
  Zap,
  ChevronDown,
  Search,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Download,
  ArrowRight,
} from 'lucide-react';

type Scope = 'all' | 'type' | 'specific';

const updateCategories = [
  { id: 'content', label: 'Content', desc: 'Titles, descriptions, SEO', icon: FileText },
  { id: 'structure', label: 'Structure', desc: 'Categories, variants, bundles', icon: Layers },
  { id: 'data', label: 'Data', desc: 'Metafields, alt text, schema', icon: Database },
  { id: 'advanced', label: 'Advanced', desc: 'OCR, bulk defaults, scheduling', icon: Zap },
];

export default function RunScreen({ onGoToReview }: { onGoToReview: () => void }) {
  const [scope, setScope] = useState<Scope>('all');
  const [selected, setSelected] = useState<string[]>(['content', 'structure', 'data']);
  const [dryRun, setDryRun] = useState(true);
  const [showSummary, setShowSummary] = useState(false);
  const [running, setRunning] = useState(false);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleRun = () => {
    setRunning(true);
    setTimeout(() => {
      setRunning(false);
      setShowSummary(true);
    }, 1400);
  };

  return (
    <div className="max-w-2xl mx-auto px-6 py-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Run Operations</h1>
          <p className="text-sm text-gray-500 mt-0.5">Process and update your Shopify product catalog</p>
        </div>
        <button className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50 transition-colors">
          <HelpCircle size={14} />
          Help
        </button>
      </div>

      {!showSummary ? (
        <div className="space-y-5">
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-3">Scope</p>
            <div className="space-y-2">
              {[
                { id: 'all' as Scope, label: 'All 126 products' },
                { id: 'type' as Scope, label: 'By product type' },
                { id: 'specific' as Scope, label: 'Specific products' },
              ].map(({ id, label }) => (
                <label
                  key={id}
                  className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                    scope === id
                      ? 'border-shopify-green bg-shopify-light'
                      : 'border-gray-100 hover:border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="scope"
                    checked={scope === id}
                    onChange={() => setScope(id)}
                    className="accent-shopify-green"
                  />
                  <span className="text-sm font-medium text-gray-800">{label}</span>
                  {id === 'all' && (
                    <span className="ml-auto text-xs text-gray-400 font-medium">126 products</span>
                  )}
                  {id === 'type' && scope === 'type' && (
                    <button className="ml-auto flex items-center gap-1 text-xs text-gray-600 border border-gray-200 rounded-md px-2 py-1 hover:bg-white">
                      Sunscreen (34) <ChevronDown size={12} />
                    </button>
                  )}
                  {id === 'specific' && scope === 'specific' && (
                    <div className="ml-auto flex items-center gap-1.5 flex-1 max-w-xs bg-white border border-gray-200 rounded-md px-2 py-1">
                      <Search size={12} className="text-gray-400" />
                      <input
                        type="text"
                        placeholder="Search or paste IDs..."
                        className="text-xs text-gray-600 outline-none flex-1 bg-transparent"
                      />
                    </div>
                  )}
                </label>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest mb-3">What to Update</p>
            <div className="space-y-2">
              {updateCategories.map(({ id, label, desc, icon: Icon }) => {
                const checked = selected.includes(id);
                return (
                  <label
                    key={id}
                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all min-h-[44px] ${
                      checked
                        ? 'border-shopify-green bg-shopify-light'
                        : 'border-gray-100 hover:border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(id)}
                      className="accent-shopify-green w-4 h-4"
                    />
                    <Icon size={16} className={checked ? 'text-shopify-green' : 'text-gray-400'} />
                    <div>
                      <span className="text-sm font-medium text-gray-800">{label}</span>
                      <span className="text-xs text-gray-400 ml-2">{desc}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-gray-800">Dry run mode</p>
                <p className="text-xs text-gray-400 mt-0.5">Preview all changes before applying to Shopify</p>
              </div>
              <button
                onClick={() => setDryRun(!dryRun)}
                className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                  dryRun ? 'bg-shopify-green' : 'bg-gray-300'
                }`}
                style={{ width: 40, height: 22 }}
              >
                <span
                  className={`absolute top-0.5 w-4.5 h-4.5 bg-white rounded-full shadow transition-transform ${
                    dryRun ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                  style={{ width: 18, height: 18, top: 2 }}
                />
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              onClick={handleRun}
              disabled={running || selected.length === 0}
              className="w-full flex items-center justify-center gap-2 bg-shopify-green hover:bg-shopify-dark text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-60 text-sm shadow-sm"
            >
              {running ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  Running...
                </>
              ) : (
                <>
                  <Play size={16} />
                  Run Everything
                </>
              )}
            </button>
            <button className="w-full flex items-center justify-center gap-2 border border-gray-200 text-gray-700 font-medium py-3 rounded-xl hover:bg-gray-50 transition-colors text-sm">
              <Clock size={15} />
              Schedule for later
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-100 bg-emerald-50 flex items-center gap-2">
            <CheckCircle2 size={18} className="text-emerald-600" />
            <span className="font-semibold text-emerald-800">Complete — 126 products processed</span>
          </div>
          <div className="divide-y divide-gray-100">
            {[
              { label: 'Auto-applied', count: 47, color: 'text-emerald-600', bg: 'bg-emerald-50', icon: CheckCircle2, note: 'Low risk, >85% confidence' },
              { label: 'Needs review', count: 23, color: 'text-amber-600', bg: 'bg-amber-50', icon: AlertCircle, note: 'Queued below' },
              { label: 'OCR blocked', count: 13, color: 'text-red-500', bg: 'bg-red-50', icon: XCircle, note: 'Open OCR Queue' },
              { label: 'Errors', count: 2, color: 'text-gray-500', bg: 'bg-gray-50', icon: AlertCircle, note: 'View details' },
            ].map(({ label, count, color, bg, icon: Icon, note }) => (
              <div key={label} className="flex items-center justify-between px-6 py-3.5 hover:bg-gray-50 transition-colors">
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-lg ${bg} flex items-center justify-center shrink-0`}>
                    <Icon size={15} className={color} />
                  </div>
                  <span className="text-sm font-medium text-gray-800">{label}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-lg font-bold ${color}`}>{count}</span>
                  <button className="text-xs text-gray-400 hover:text-shopify-green underline-offset-2 hover:underline transition-colors">
                    {note}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="px-6 py-4 flex gap-3 border-t border-gray-100 bg-gray-50">
            <button
              onClick={onGoToReview}
              className="flex items-center gap-2 bg-shopify-green hover:bg-shopify-dark text-white text-sm font-semibold px-4 py-2.5 rounded-lg transition-colors"
            >
              Go to Review Queue <ArrowRight size={14} />
            </button>
            <button className="flex items-center gap-2 border border-gray-200 text-gray-700 text-sm font-medium px-4 py-2.5 rounded-lg hover:bg-white transition-colors">
              <Download size={14} /> Download Report
            </button>
            <button
              onClick={() => setShowSummary(false)}
              className="ml-auto text-sm text-gray-400 hover:text-gray-600 transition-colors"
            >
              Run again
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
