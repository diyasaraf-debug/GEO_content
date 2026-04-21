import { useState, useEffect } from 'react';
import Layout from './components/Layout';
import OperationsScreen from './screens/OperationsScreen';
import ReviewScreen from './screens/ReviewScreen';
import CatalogScreen from './screens/CatalogScreen';
import BlogRefreshScreen from './screens/BlogRefreshScreen';
import ConfigScreen from './screens/ConfigScreen';
import { NavItem } from './types';
import { getApprovalQueue } from './api';

export default function App() {
  const [active, setActive] = useState<NavItem>('operate');
  const [pendingCount, setPendingCount] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;

    async function fetchPending() {
      try {
        const groups = await getApprovalQueue({ groupBy: 'product', status: 'pending' });
        if (!cancelled) setPendingCount(groups.reduce((sum, g) => sum + g.itemCount, 0));
      } catch {
        // backend not running — leave count at 0
      }
    }

    fetchPending();
    const timer = setInterval(fetchPending, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  // Refresh badge when leaving review tab (user may have approved items)
  const handleNav = (item: NavItem) => {
    if (active === 'review' && item !== 'review') {
      getApprovalQueue({ groupBy: 'product', status: 'pending' })
        .then((groups) => setPendingCount(groups.reduce((sum, g) => sum + g.itemCount, 0)))
        .catch(() => {});
    }
    setActive(item);
  };

  return (
    <Layout active={active} onNav={handleNav} reviewCount={pendingCount}>
      {active === 'operate' && <OperationsScreen />}
      {active === 'review' && <ReviewScreen onRunNew={() => setActive('operate')} onCountChange={setPendingCount} />}
      {active === 'catalog' && <CatalogScreen />}
      {active === 'blogs' && <BlogRefreshScreen />}
      {active === 'config' && <ConfigScreen />}
    </Layout>
  );
}
