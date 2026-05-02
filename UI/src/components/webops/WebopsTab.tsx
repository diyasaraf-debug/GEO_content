import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Zap, ClipboardCheck, LayoutGrid, Settings, BookOpen,
  ChevronDown, RefreshCw, Menu, CheckCircle, XCircle, Clock,
} from 'lucide-react';
import {
  wapi,
  WEBOPS_BRANDS,
  getSelectedBrand,
  setSelectedBrand,
  type ConnStatus,
  type SubTab,
  type OperationsSummary
} from './webops-api';
import OperationsScreen from './screens/RunScreen';
import ReviewScreen from './screens/ReviewScreen';
import CatalogScreen from './screens/CatalogScreen';
import KbScreen from './screens/KbScreen';
import ConfigScreen from './screens/ConfigScreen';

const BRANDS = WEBOPS_BRANDS.map((id) => ({ id, label: id }));

export default function WebopsTab() {
  const [subTab, setSubTab]           = useState<SubTab>('operate');
  const [brand, setBrandState]        = useState<string>(getSelectedBrand());
  const setBrand = useCallback((b: string) => {
    setSelectedBrand(b);
    setBrandState(b);
  }, []);
  const [connStatus, setConnStatus]   = useState<ConnStatus>('loading');
  const [summary, setSummary]         = useState<OperationsSummary | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [collapsed, setCollapsed]     = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    try {
      await wapi('/health');
      if (!mounted.current) return;
      setConnStatus('online');
      try {
        const s = await wapi<OperationsSummary>('/api/operations/summary');
        if (mounted.current) { setSummary(s); setPendingCount(s.queue.pending); }
      } catch { /* non-fatal */ }
    } catch {
      if (mounted.current) setConnStatus('offline');
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="flex min-h-screen">
      <WebopsSidebar
        active={subTab}
        onNav={setSubTab}
        brand={brand}
        onBrandChange={setBrand}
        pendingCount={pendingCount}
        collapsed={collapsed}
        onCollapse={() => setCollapsed(c => !c)}
        connStatus={connStatus}
        onRefresh={refresh}
      />

      <div className="flex-1 min-w-0 px-8 py-8">
        {connStatus === 'offline' ? (
          <div className="border border-cream-border rounded px-6 py-16 text-center max-w-md mx-auto mt-16">
            <XCircle size={24} className="text-red-400 mx-auto mb-3" />
            <p className="text-sm text-editorial-muted mb-3">WebOps backend is unreachable</p>
            <code className="text-xs bg-cream-dark px-3 py-1.5 rounded border border-cream-border text-navy block w-fit mx-auto mb-4">
              cd shopify-webops && node --env-file=.env src/server.ts
            </code>
            <button onClick={refresh} className="btn-secondary text-xs">Try again</button>
          </div>
        ) : (
          <>
            {subTab === 'operate' && (
              <OperationsScreen
                summary={summary}
                brand={brand}
                onOperateComplete={() => { setSubTab('review'); refresh(); }}
              />
            )}
            {subTab === 'review'  && (
              <ReviewScreen
                onQueueChange={n => setPendingCount(n)}
                brand={brand}
              />
            )}
            {subTab === 'catalog' && <CatalogScreen brand={brand} />}
            {subTab === 'kb'      && <KbScreen brand={brand} />}
            {subTab === 'config'  && <ConfigScreen brand={brand} />}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

interface SidebarProps {
  active: SubTab;
  onNav: (t: SubTab) => void;
  brand: string;
  onBrandChange: (b: string) => void;
  pendingCount: number;
  collapsed: boolean;
  onCollapse: () => void;
  connStatus: ConnStatus;
  onRefresh: () => void;
}

const NAV_ITEMS: { id: SubTab; label: string; icon: typeof Zap }[] = [
  { id: 'operate',  label: 'Operate',  icon: Zap           },
  { id: 'review',   label: 'Review',   icon: ClipboardCheck },
  { id: 'catalog',  label: 'Catalog',  icon: LayoutGrid    },
  { id: 'kb',       label: 'KB',       icon: BookOpen      },
  { id: 'config',   label: 'Config',   icon: Settings      },
];

function WebopsSidebar({
  active, onNav, brand, onBrandChange, pendingCount,
  collapsed, onCollapse, connStatus, onRefresh,
}: SidebarProps) {
  const [brandOpen, setBrandOpen] = useState(false);
  const currentBrandLabel = BRANDS.find(b => b.id === brand)?.label ?? 'All brands';

  return (
    <aside className={`flex flex-col bg-white border-r border-cream-border sticky top-0 h-screen shrink-0 transition-all duration-200 ${collapsed ? 'w-14' : 'w-44'}`}>

      {/* Header */}
      <div className="px-2 py-3 border-b border-cream-border space-y-1">
        <div className="flex items-center gap-1.5">
          <button
            onClick={onCollapse}
            className="p-1.5 rounded text-editorial-muted hover:bg-cream-dark hover:text-navy transition-colors shrink-0"
            title={collapsed ? 'Expand' : 'Collapse'}
          >
            <Menu size={14} />
          </button>
          {!collapsed && (
            <button
              onClick={() => setBrandOpen(o => !o)}
              className="flex items-center gap-1.5 flex-1 min-w-0 px-2 py-1 rounded hover:bg-cream-dark transition-colors text-left"
            >
              <span className="text-sm font-semibold text-navy truncate">{currentBrandLabel}</span>
              <ChevronDown size={12} className={`text-editorial-muted shrink-0 transition-transform ${brandOpen ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>

        {!collapsed && brandOpen && (
          <div className="ml-1 rounded border border-cream-border bg-cream shadow-sm overflow-hidden">
            {BRANDS.map(b => (
              <button
                key={b.id}
                onClick={() => { onBrandChange(b.id); setBrandOpen(false); }}
                className={`w-full text-left px-3 py-2 text-xs transition-colors hover:bg-cream-dark ${brand === b.id ? 'text-rust font-semibold bg-rust/5' : 'text-editorial-text'}`}
              >
                {b.label}
              </button>
            ))}
          </div>
        )}

        {!collapsed && (
          <div className="flex items-center justify-between px-1.5">
            <ConnDot status={connStatus} />
            <button onClick={onRefresh} className="p-1 text-editorial-muted/40 hover:text-navy transition-colors" title="Refresh">
              <RefreshCw size={11} />
            </button>
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 px-1.5 py-3 flex flex-col gap-0.5">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = active === id;
          const badge = id === 'review' && pendingCount > 0 ? pendingCount : 0;
          return (
            <button
              key={id}
              onClick={() => onNav(id)}
              title={collapsed ? label : undefined}
              className={`relative flex items-center gap-2.5 px-2.5 py-2 rounded text-xs font-medium transition-all w-full text-left ${
                isActive
                  ? 'bg-rust/8 text-rust border-l-2 border-rust'
                  : 'text-editorial-muted border-l-2 border-transparent hover:bg-cream-dark hover:text-navy'
              }`}
            >
              <Icon size={15} className="shrink-0" />
              {!collapsed && (
                <span className="flex-1 tracking-wide uppercase text-2xs font-semibold">{label}</span>
              )}
              {!collapsed && badge > 0 && (
                <span className={`text-2xs font-semibold px-1.5 py-0.5 rounded-full leading-none ${isActive ? 'bg-rust/10 text-rust' : 'bg-amber-100 text-amber-700'}`}>
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
              {collapsed && badge > 0 && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 bg-amber-500 rounded-full" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer */}
      {!collapsed && (
        <div className="px-3 py-3 border-t border-cream-border">
          <p className="text-2xs text-editorial-muted/40 leading-relaxed">Shopify · Automation</p>
        </div>
      )}
    </aside>
  );
}

// ─── Connection dot ────────────────────────────────────────────────────────────

function ConnDot({ status }: { status: ConnStatus }) {
  const map: Record<ConnStatus, { cls: string; icon: React.ReactNode; label: string }> = {
    loading: { cls: 'text-editorial-muted',  icon: <Clock size={10} />,       label: 'Connecting…' },
    online:  { cls: 'text-emerald-600',      icon: <CheckCircle size={10} />, label: 'Synced'      },
    offline: { cls: 'text-red-500',          icon: <XCircle size={10} />,     label: 'Offline'     },
  };
  const { cls, icon, label } = map[status];
  return (
    <div className={`flex items-center gap-1 text-2xs ${cls}`}>
      {icon} {label}
    </div>
  );
}
