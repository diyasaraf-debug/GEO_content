import { ReactNode } from 'react';
import Sidebar from './Sidebar';
import { NavItem } from '../types';

interface LayoutProps {
  active: NavItem;
  onNav: (item: NavItem) => void;
  reviewCount?: number;
  children: ReactNode;
}

export default function Layout({ active, onNav, reviewCount, children }: LayoutProps) {
  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      <Sidebar active={active} onNav={onNav} reviewCount={reviewCount} />
      <main className="flex-1 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
