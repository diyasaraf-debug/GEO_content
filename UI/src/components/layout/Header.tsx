import { Radio, Database, Map, Send, FileText, Rss, Store } from 'lucide-react';
import type { TabId } from '../../types';

interface Tab {
  id: TabId;
  label: string;
  sublabel: string;
  icon: typeof Radio;
}

const TABS: Tab[] = [
  { id: 'reddit', label: 'Signal Capture', sublabel: 'Reddit, Keywords, YouTube', icon: Radio },
  { id: 'raw-data', label: 'Raw Data', sublabel: 'Research & query output', icon: Database },
  { id: 'entity-map', label: 'Entity Map', sublabel: 'Coverage matrix & graph', icon: Map },
  { id: 'pipeline', label: 'Pipeline', sublabel: 'Answers & publishing', icon: Send },
  { id: 'blog', label: 'Blog', sublabel: 'Topics & publishing', icon: FileText },
  { id: 'blog-refresh', label: 'Blog Refresh', sublabel: 'Republish date daily', icon: Rss },
  { id: 'webops', label: 'WebOps', sublabel: 'Shopify catalog ops', icon: Store },
];

interface Props {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
}

export default function Header({ activeTab, onTabChange }: Props) {
  return (
    <aside className="fixed left-0 top-0 bottom-0 w-52 bg-cream border-r border-cream-border flex flex-col z-20">
      {/* Branding */}
      <div className="px-5 pt-6 pb-5 border-b border-cream-border">
        <p className="section-label text-2xs mb-1">Content Automation</p>
        <h1 className="text-base font-serif font-bold text-navy">Contentus</h1>
      </div>

      {/* Navigation */}
      <nav className="flex-1 py-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`w-full flex items-start gap-3 px-5 py-2.5 text-left transition-colors ${
                active
                  ? 'bg-cream-dark border-l-2 border-rust'
                  : 'border-l-2 border-transparent hover:bg-cream-dark/50'
              }`}
            >
              <Icon size={14} className={`mt-0.5 shrink-0 ${active ? 'text-rust' : 'text-editorial-muted'}`} />
              <div>
                <span className={`text-sm block leading-tight ${active ? 'font-medium text-navy' : 'text-editorial-muted'}`}>
                  {tab.label}
                </span>
                <span className="text-2xs text-editorial-muted/60 block mt-0.5">{tab.sublabel}</span>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="px-5 py-3 border-t border-cream-border">
        <p className="text-2xs text-editorial-muted/40">Contentus v0.1</p>
      </div>
    </aside>
  );
}
