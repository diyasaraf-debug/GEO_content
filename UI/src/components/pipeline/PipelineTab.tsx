import { useState, useEffect, useCallback } from 'react';
import { fetchAnswers, updateAnswer, approveAnswer, rejectAnswer, fetchSchema, publishAnswer, publishAnswersBulk } from '../../lib/api';
import type { ToastMessage } from '../../types';
import PipelineRow from './PipelineRow';
import Toast from '../shared/Toast';
import ApprovalProgressBar from '../shared/ApprovalProgressBar';

type PipelineView = 'pending' | 'published';

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

export default function PipelineTab() {
  const [answers, setAnswers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<PipelineView>('pending');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, type, message }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadAnswers = useCallback(async () => {
    try {
      const data = await fetchAnswers();
      setAnswers(data);
    } catch {
      addToast('error', 'Failed to load answers');
    }
    setLoading(false);
  }, [addToast]);

  useEffect(() => { loadAnswers(); }, [loadAnswers]);

  const handleUpdate = useCallback(async (id: number, changes: Record<string, any>) => {
    try {
      const updated = await updateAnswer(id, changes);
      setAnswers((prev) => prev.map((a) => a.id === id ? { ...a, ...updated } : a));
      addToast('success', 'Updated');
    } catch { addToast('error', 'Failed to update'); }
  }, [addToast]);

  const handleApprove = useCallback(async (id: number) => {
    try {
      const r: any = await approveAnswer(id);
      setAnswers((prev) => prev.map((a) => a.id === id ? {
        ...a,
        review_status: 'approved',
        approval_source: r?.approval_source || 'manual',
        _publishing: r?.publish_triggered ? true : a._publishing,
      } : a));
      if (r?.already_approved) addToast('success', 'Already approved — no change.');
      else if (r?.publish_triggered) addToast('success', 'Approved. Publishing in background…');
      else addToast('success', 'Approved');
    } catch { addToast('error', 'Failed to approve'); }
  }, [addToast]);

  const handleReject = useCallback(async (id: number) => {
    try {
      await rejectAnswer(id);
      setAnswers((prev) => prev.map((a) => a.id === id ? { ...a, review_status: 'needs_revision' } : a));
      addToast('success', 'Sent back for revision');
    } catch { addToast('error', 'Failed'); }
  }, [addToast]);

  const handlePublish = useCallback(async (id: number) => {
    try {
      const result = await publishAnswer(id);
      setAnswers((prev) => prev.map((a) =>
        a.id === id
          ? { ...a, review_status: 'published', published_url: result.url, shopify_article_id: result.shopify_article_id }
          : a,
      ));
      addToast('success', `Published to Shopify: ${result.url || '(no URL returned)'}`);
    } catch (e: any) {
      addToast('error', `Publish failed: ${e?.message || 'unknown error'}`);
    }
  }, [addToast]);

  const [bulkPublishing, setBulkPublishing] = useState(false);
  const handleBulkPublish = useCallback(async () => {
    const approvedCount = answers.filter((a) => a.review_status === 'approved' && !a.published_url).length;
    if (approvedCount === 0) { addToast('error', 'No approved FAQs awaiting publish.'); return; }
    const confirmed = window.confirm(
      `About to publish ${approvedCount} approved FAQs to Shopify.\n\n` +
      `This writes real articles to the brand's live storefront. URLs appear in search and sitemaps within minutes.\n\nContinue?`,
    );
    if (!confirmed) return;
    setBulkPublishing(true);
    try {
      const result = await publishAnswersBulk({});
      addToast('success', `Published ${result.succeeded}/${result.count}`);
      await loadAnswers();
    } catch (e: any) {
      addToast('error', `Bulk publish failed: ${e?.message || 'unknown error'}`);
    } finally {
      setBulkPublishing(false);
    }
  }, [answers, addToast, loadAnswers]);

  const handleViewSchema = useCallback(async (id: number) => {
    try {
      const schema = await fetchSchema(id);
      const w = window.open('', '_blank', 'width=700,height=600');
      if (w) {
        w.document.write(`<pre style="font-family:monospace;font-size:13px;padding:20px;background:#faf8f5">${JSON.stringify(schema.jsonld, null, 2)}</pre>`);
        w.document.title = `Schema — Answer ${id}`;
      }
    } catch { addToast('error', 'No schema found'); }
  }, [addToast]);

  // Group by query_id: each query has its own EN + Hinglish answer pair
  const grouped = new Map<number, { en?: any; hinglish?: any }>();
  for (const a of answers) {
    // Group by canonical_answer_id for hinglish, or by id for EN
    const key = a.language === 'hinglish' ? (a.canonical_answer_id || a.id) : a.id;
    if (!grouped.has(key)) grouped.set(key, {});
    const pair = grouped.get(key)!;
    if (a.language === 'en') pair.en = a;
    else if (a.language === 'hinglish') pair.hinglish = a;
  }

  const pending: [number, { en?: any; hinglish?: any }][] = [];
  const published: [number, { en?: any; hinglish?: any }][] = [];
  for (const [key, pair] of grouped.entries()) {
    const primary = pair.en || pair.hinglish;
    if (!primary) continue;
    if (primary.review_status === 'published' || primary.published_url) {
      published.push([key, pair]);
    } else {
      pending.push([key, pair]);
    }
  }
  const displayList = view === 'pending' ? pending : published;

  if (loading) return <div className="py-16 text-center text-editorial-muted text-sm">Loading...</div>;

  return (
    <div className="max-w-7xl mx-auto px-8 py-10">
      <div className="flex items-start justify-between mb-6">
        <div>
          <p className="section-label mb-1">Content Pipeline</p>
          <h2 className="editorial-heading text-2xl">Answers & Publishing</h2>
        </div>
        {pending.some(([, p]) => (p.en?.review_status === 'approved' || p.hinglish?.review_status === 'approved')) && (
          <button
            onClick={handleBulkPublish}
            disabled={bulkPublishing}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 disabled:opacity-50"
            title="Publish all approved FAQs to their brand's Shopify store"
          >
            {bulkPublishing ? 'Publishing…' : 'Publish all approved to Shopify'}
          </button>
        )}
      </div>

      <ApprovalProgressBar kind="answer" />

      {/* Pending vs Published tabs */}
      <div className="flex gap-0 mb-6 border-b border-cream-border">
        <button
          onClick={() => setView('pending')}
          className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
            view === 'pending' ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'
          }`}
        >
          Pending <span className="text-2xs ml-1 text-editorial-muted">{pending.length}</span>
        </button>
        <button
          onClick={() => setView('published')}
          className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
            view === 'published' ? 'border-rust text-rust' : 'border-transparent text-editorial-muted hover:text-navy'
          }`}
        >
          Published <span className="text-2xs ml-1 text-editorial-muted">{published.length}</span>
        </button>
      </div>

      <div className="space-y-4">
        {displayList.map(([key, pair]) => {
          const primary = pair.en || pair.hinglish;
          return (
            <PipelineRow
              key={key}
              researchId={primary?.research_id || 0}
              en={pair.en}
              hinglish={pair.hinglish}
              date={formatDate(primary?.created_at)}
              onUpdate={handleUpdate}
              onApprove={handleApprove}
              onReject={handleReject}
              onPublish={handlePublish}
              onViewSchema={handleViewSchema}
            />
          );
        })}
        {displayList.length === 0 && (
          <div className="text-center py-16 text-editorial-muted border border-cream-border rounded text-sm">
            {view === 'pending' ? 'No pending answers. Run the pipeline to generate content.' : 'No published answers yet.'}
          </div>
        )}
      </div>

      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
