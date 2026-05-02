import { useState } from 'react';
import type { TabId } from './types';
import Header from './components/layout/Header';
import RedditTab from './components/reddit/RedditTab';
import RawDataTab from './components/raw-data/RawDataTab';
import EntityMapTab from './components/entity-map/EntityMapTab';
import PipelineTab from './components/pipeline/PipelineTab';
import BlogTab from './components/blog/BlogTab';
import BlogRefreshTab from './components/blog-refresh/BlogRefreshTab';
import WebopsTab from './components/webops/WebopsTab';
import LanguagesTab from './components/languages/LanguagesTab';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('reddit');

  return (
    <div className="min-h-screen bg-cream font-sans">
      <Header activeTab={activeTab} onTabChange={setActiveTab} />
      <main className="ml-52">
        {activeTab === 'reddit' && <RedditTab />}
        {activeTab === 'raw-data' && <RawDataTab />}
        {activeTab === 'entity-map' && <EntityMapTab />}
        {activeTab === 'pipeline' && <PipelineTab />}
        {activeTab === 'blog' && <BlogTab />}
        <div style={{ display: activeTab === 'blog-refresh' ? 'block' : 'none' }}><BlogRefreshTab /></div>
        {activeTab === 'webops' && <WebopsTab />}
        {activeTab === 'languages' && <LanguagesTab />}
      </main>
    </div>
  );
}
