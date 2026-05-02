import { useState } from 'react';
import {
  Radio, Database, Map, Send, FileText, Rss, Store, Languages,
  ChevronRight, Search, Sparkles, Settings, ShoppingBag,
} from 'lucide-react';
import type { TabId } from '../../types';

// ---------------------------------------------------------------------------
// Sidebar nav — collapsible parent groups. Each group has a parent row that
// expands/collapses its children. The active child auto-expands its parent so
// the user always sees where they are after a refresh.
// ---------------------------------------------------------------------------

interface Item {
  id: TabId;
  label: string;
  sublabel: string;
  icon: typeof Radio;
}

interface Group {
  id: string;
  label: string;
  icon: typeof Radio;
  items: Item[];
}

const GROUPS: Group[] = [
  {
    id: 'research',
    label: 'Research',
    icon: Search,
    items: [
      { id: 'reddit', label: 'Signal Capture', sublabel: 'Reddit, Keywords, YouTube', icon: Radio },
      { id: 'raw-data', label: 'Raw Data', sublabel: 'Research & query output', icon: Database },
      { id: 'entity-map', label: 'Entity Map', sublabel: 'Coverage matrix & graph', icon: Map },
    ],
  },
  {
    id: 'content',
    label: 'Content',
    icon: Sparkles,
    items: [
      { id: 'pipeline', label: 'FAQ', sublabel: 'Answers & publishing', icon: Send },
      { id: 'blog', label: 'Blog', sublabel: 'Topics & publishing', icon: FileText },
      { id: 'blog-refresh', label: 'Blog Refresh', sublabel: 'Republish date daily', icon: Rss },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    icon: ShoppingBag,
    items: [
      { id: 'webops', label: 'WebOps', sublabel: 'Shopify catalog ops', icon: Store },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    items: [
      { id: 'languages', label: 'Languages', sublabel: 'Per-surface translation toggles', icon: Languages },
    ],
  },
];

interface Props {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
}

function findGroupOfTab(tab: TabId): string {
  for (const g of GROUPS) {
    if (g.items.some((i) => i.id === tab)) return g.id;
  }
  return GROUPS[0].id;
}

export default function Header({ activeTab, onTabChange }: Props) {
  // Collapsed-by-default for groups other than the one containing the
  // currently active tab — keeps the sidebar tight while still showing
  // where the user is.
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const active = findGroupOfTab(activeTab);
    const init: Record<string, boolean> = {};
    for (const g of GROUPS) init[g.id] = g.id === active;
    return init;
  });

  function toggle(groupId: string) {
    setExpanded((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  return (
    <aside className="fixed left-0 top-0 bottom-0 w-52 bg-cream border-r border-cream-border flex flex-col z-20">
      {/* Branding */}
      <div className="px-5 pt-6 pb-5 border-b border-cream-border">
        <p className="section-label text-2xs mb-1">Content Automation</p>
        <h1 className="text-base font-serif font-bold text-navy">Contentus</h1>
      </div>

      {/* Navigation — collapsible groups */}
      <nav className="flex-1 py-3 overflow-y-auto">
        {GROUPS.map((group) => {
          const GIcon = group.icon;
          const isOpen = !!expanded[group.id];
          const groupHasActive = group.items.some((i) => i.id === activeTab);
          return (
            <div key={group.id} className="mb-1">
              {/* Parent row */}
              <button
                onClick={() => toggle(group.id)}
                className={`w-full flex items-center gap-2 px-5 py-2 text-left transition-colors ${
                  groupHasActive ? 'text-navy' : 'text-editorial-muted hover:text-navy'
                }`}
              >
                <ChevronRight
                  size={12}
                  className={`shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`}
                />
                <GIcon size={14} className="shrink-0" />
                <span className={`text-sm tracking-wide ${groupHasActive ? 'font-semibold' : 'font-medium'}`}>
                  {group.label}
                </span>
              </button>

              {/* Children */}
              {isOpen && (
                <div className="mt-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => onTabChange(item.id)}
                        className={`w-full flex items-start gap-3 pl-9 pr-5 py-2 text-left transition-colors ${
                          active
                            ? 'bg-cream-dark border-l-2 border-rust'
                            : 'border-l-2 border-transparent hover:bg-cream-dark/50'
                        }`}
                      >
                        <Icon size={12} className={`mt-0.5 shrink-0 ${active ? 'text-rust' : 'text-editorial-muted'}`} />
                        <div>
                          <span className={`text-sm block leading-tight ${active ? 'font-medium text-navy' : 'text-editorial-muted'}`}>
                            {item.label}
                          </span>
                          <span className="text-2xs text-editorial-muted/60 block mt-0.5">{item.sublabel}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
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
