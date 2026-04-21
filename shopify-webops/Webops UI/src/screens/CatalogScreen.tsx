import { useState } from 'react';
import CatalogListView from '../components/catalog/CatalogListView';
import CatalogDetailView from '../components/catalog/CatalogDetailView';

export default function CatalogScreen() {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  return (
    <div className="max-w-4xl mx-auto px-6 py-8">
      {selectedId ? (
        <CatalogDetailView productId={selectedId} onBack={() => setSelectedId(null)} />
      ) : (
        <CatalogListView onSelect={(id) => setSelectedId(id)} />
      )}
    </div>
  );
}
