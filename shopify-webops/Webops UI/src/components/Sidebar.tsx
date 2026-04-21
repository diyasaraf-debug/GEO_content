import { useState } from 'react';
import {
  Zap,
  ClipboardCheck,
  LayoutGrid,
  Rss,
  Settings,
  ChevronDown,
  Bell,
  User,
  Menu,
} from 'lucide-react';
import { NavItem } from '../types';

interface SidebarProps {
  active: NavItem;
  onNav: (item: NavItem) => void;
  reviewCount?: number;
}

const navItems: { id: NavItem; label: string; icon: React.ElementType }[] = [
  { id: 'operate', label: 'OPERATE', icon: Zap },
  { id: 'review', label: 'REVIEW', icon: ClipboardCheck },
  { id: 'catalog', label: 'CATALOG', icon: LayoutGrid },
  { id: 'blogs', label: 'BLOGS', icon: Rss },
  { id: 'config', label: 'CONFIG', icon: Settings },
];

export default function Sidebar({ active, onNav, reviewCount = 23 }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);

  return (
    <aside
      className={`flex flex-col bg-white border-r border-gray-200 h-screen sticky top-0 transition-all duration-200 shrink-0 ${
        collapsed ? 'w-14' : 'w-52'
      }`}
    >
      <div className="flex flex-col px-2 py-3 border-b border-gray-100 gap-1">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="p-1.5 rounded-md hover:bg-gray-100 text-gray-500 transition-colors"
          >
            <Menu size={16} />
          </button>
          {!collapsed && (
            <button
              onClick={() => setBrandOpen(!brandOpen)}
              className="flex items-center gap-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50 rounded-md px-2 py-1 flex-1 min-w-0"
            >
              <span className="truncate">Mamaearth</span>
              <ChevronDown size={13} className="text-gray-400 shrink-0" />
            </button>
          )}
          {!collapsed && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="flex items-center gap-1 text-xs text-gray-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Live
              </span>
              <button className="relative p-1 rounded-md hover:bg-gray-100 text-gray-500">
                <Bell size={14} />
                <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 bg-red-500 rounded-full" />
              </button>
            </div>
          )}
        </div>

        {!collapsed && brandOpen && (
          <div className="ml-8 bg-white rounded-lg border border-gray-200 shadow-md text-sm overflow-hidden">
            {['Mamaearth', 'The Derma Co.', 'Aqualogica'].map((b, i) => (
              <button
                key={b}
                onClick={() => setBrandOpen(false)}
                className={`w-full text-left px-3 py-2 hover:bg-gray-50 text-gray-700 ${i === 0 ? 'font-medium text-shopify-green bg-shopify-light' : ''}`}
              >
                {b}
              </button>
            ))}
          </div>
        )}
      </div>

      <nav className="flex-1 px-2 py-3 flex flex-col gap-0.5">
        {navItems.map(({ id, label, icon: Icon }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              onClick={() => onNav(id)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all w-full text-left ${
                isActive
                  ? 'bg-shopify-light text-shopify-green border-l-2 border-shopify-green -ml-0.5 pl-3.5'
                  : 'text-gray-500 hover:bg-gray-50 hover:text-gray-900'
              }`}
            >
              <Icon size={16} className="shrink-0" />
              {!collapsed && (
                <span className="flex-1 tracking-widest text-xs">{label}</span>
              )}
              {!collapsed && id === 'review' && reviewCount > 0 && (
                <span className="bg-amber-100 text-amber-700 text-xs font-bold px-1.5 py-0.5 rounded-full">
                  {reviewCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-2 py-3 border-t border-gray-100">
        <button className="flex items-center gap-2.5 w-full px-3 py-2 rounded-lg hover:bg-gray-50 transition-colors">
          <div className="w-7 h-7 rounded-full bg-shopify-green text-white flex items-center justify-center text-xs font-bold shrink-0">
            A
          </div>
          {!collapsed && (
            <>
              <div className="flex-1 min-w-0 text-left">
                <div className="text-xs font-medium text-gray-800 truncate">Admin User</div>
                <div className="text-xs text-gray-400 truncate">admin@brand.com</div>
              </div>
              <User size={13} className="text-gray-400 shrink-0" />
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
