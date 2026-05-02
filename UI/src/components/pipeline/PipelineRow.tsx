import { useState } from 'react';
import { ChevronDown, ChevronRight, Check, X, Send, Code2, ExternalLink } from 'lucide-react';

const brandColors: Record<string, string> = {
  Mamaearth: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  "Dr. Sheth's": 'bg-blue-50 text-blue-600 border-blue-200',
  'The Derma Co': 'bg-violet-50 text-violet-600 border-violet-200',
  Aqualogica: 'bg-sky-50 text-sky-600 border-sky-200',
};

const statusStyles: Record<string, string> = {
  pending_review: 'text-amber-600 bg-amber-50',
  approved: 'text-emerald-700 bg-emerald-50',
  needs_revision: 'text-rose-600 bg-rose-50',
  published: 'text-blue-600 bg-blue-50',
  draft: 'text-editorial-muted bg-cream-dark',
};

function formatApprovedAt(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  const isToday = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isToday) return time;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${time}`;
}

const groupLabels: Record<string, string> = {
  core_queries: 'Core',
  comparison_queries: 'Compare',
  side_effect_queries: 'Side Effects',
  availability_queries: 'Availability',
  dermat_clinical_queries: 'Clinical',
  dermat_clinical_trust_queries: 'Clinical',
  purchase_queries: 'Purchase',
  support_faq_queries: 'Support',
};

interface Props {
  researchId: number;
  en: any | null;
  hinglish: any | null;
  date: string;
  onUpdate: (id: number, changes: Record<string, any>) => void;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  onPublish: (id: number) => void;
  onViewSchema: (id: number) => void;
}

export default function PipelineRow({ researchId, en, hinglish, date, onUpdate, onApprove, onReject, onPublish, onViewSchema }: Props) {
  const [expanded, setExpanded] = useState(false);

  const primary = en || hinglish;
  if (!primary) return null;

  const status = primary.review_status || 'draft';
  const brand = primary.brand || '';
  const researchIdDisplay = primary.research_id || '';
  const queryType = primary.query_type || '';

  const typeColors: Record<string, string> = {
    main: 'bg-navy/10 text-navy',
    personalized: 'bg-violet-100 text-violet-700',
    comparison: 'bg-amber-100 text-amber-700',
    freshness: 'bg-sky-100 text-sky-700',
    follow_up: 'bg-emerald-100 text-emerald-700',
  };

  const handleExpand = () => setExpanded((p) => !p);

  return (
    <div className="border border-cream-border rounded bg-white">
      {/* ─── COLLAPSED: Summary bar ─── */}
      <div
        className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-cream-dark/20"
        onClick={handleExpand}
      >
        <button className="text-editorial-muted shrink-0">
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            {researchIdDisplay && <span className="text-2xs text-editorial-muted">#{researchIdDisplay}</span>}
            {queryType && (
              <span className={`text-2xs px-1 py-0.5 rounded ${typeColors[queryType] || 'bg-gray-100 text-gray-600'}`}>
                {queryType.replace('_', ' ')}
              </span>
            )}
            <span className="text-2xs font-medium text-rust uppercase tracking-wide">
              {primary.entity || 'sunscreen'}
            </span>
            <span className="text-2xs text-editorial-muted">/ {primary.sub_entity || ''}</span>
            {brand && (
              <span className={`text-2xs font-medium px-1.5 py-0.5 rounded border ${brandColors[brand] || 'text-editorial-muted bg-cream-dark border-cream-border'}`}>
                {brand}
              </span>
            )}
          </div>
          <p className="text-sm font-serif font-semibold text-navy truncate">
            {primary.title || primary.primary_query || '—'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-2xs text-editorial-muted">{date}</span>
          {en && <span className="text-2xs font-medium text-navy bg-navy/5 px-2 py-0.5 rounded">EN</span>}
          {hinglish && <span className="text-2xs font-medium text-violet-600 bg-violet-50 px-2 py-0.5 rounded">HI</span>}
          <span className={`text-2xs font-medium px-2 py-0.5 rounded-full ${statusStyles[status] || 'text-editorial-muted bg-cream-dark'}`}>
            {status.replace(/_/g, ' ')}
          </span>
          {primary.published_url && (
            <a
              href={primary.published_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-1 text-2xs font-medium text-blue-600 hover:text-blue-800 hover:underline px-2 py-0.5 rounded bg-blue-50"
              title={primary.published_url}
            >
              <ExternalLink size={10} /> View live
            </a>
          )}
        </div>
      </div>

      {/* ─── EXPANDED: Full approval view ─── */}
      {expanded && (
        <div className="border-t border-cream-border">

          {/* ─── SECTION 1: Editable title + slug ─── */}
          <div className="px-6 py-3 border-b border-cream-border">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-2xs text-editorial-muted mb-1 block">Title</label>
                <input
                  defaultValue={primary.title}
                  onBlur={(e) => onUpdate(primary.id, { title: e.target.value })}
                  className="w-full text-sm font-serif font-semibold text-navy bg-transparent border border-cream-border rounded px-2 py-1.5 focus:border-navy outline-none"
                />
              </div>
              <div>
                <label className="text-2xs text-editorial-muted mb-1 block">SEO Slug</label>
                <div className="flex items-center">
                  <span className="text-xs text-editorial-muted mr-1">/</span>
                  <input
                    defaultValue={primary.seo_slug}
                    onBlur={(e) => onUpdate(primary.id, { seo_slug: e.target.value })}
                    className="w-full text-xs font-mono text-editorial-muted bg-transparent border border-cream-border rounded px-2 py-1.5 focus:border-navy outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ─── SECTION 3: Answers side by side ─── */}
          <div className="grid grid-cols-2 divide-x divide-cream-border border-b border-cream-border">
            <AnswerPane label="English" answer={en} onUpdate={onUpdate}
              onApprove={onApprove} onReject={onReject} onPublish={onPublish} onViewSchema={onViewSchema} />
            <AnswerPane label="Hinglish" answer={hinglish} onUpdate={onUpdate}
              onApprove={onApprove} onReject={onReject} onPublish={onPublish} onViewSchema={onViewSchema} />
          </div>

        </div>
      )}
    </div>
  );
}


function AnswerPane({
  label,
  answer,
  onUpdate,
  onApprove,
  onReject,
  onPublish,
  onViewSchema,
}: {
  label: string;
  answer: any | null;
  onUpdate: (id: number, changes: Record<string, any>) => void;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  onPublish: (id: number) => void;
  onViewSchema: (id: number) => void;
}) {
  if (!answer) {
    return (
      <div className="p-6 flex items-center justify-center text-editorial-muted text-xs italic min-h-[200px]">
        No {label.toLowerCase()} version yet
      </div>
    );
  }

  const status = answer.review_status || 'draft';

  return (
    <div className="p-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <span className="section-label text-2xs">{label}</span>
        <div className="flex items-center gap-2">
          {answer.published_url && (
            <a
              href={answer.published_url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-2xs font-medium text-blue-600 hover:text-blue-800 hover:underline"
              title={answer.published_url}
            >
              <ExternalLink size={11} /> View live
            </a>
          )}
          <button
            onClick={() => onViewSchema(answer.id)}
            className="flex items-center gap-1 text-2xs text-editorial-muted hover:text-navy"
          >
            <Code2 size={11} /> Schema
          </button>
          <span className={`text-2xs font-medium px-2 py-0.5 rounded-full ${statusStyles[status]}`}
            title={answer.approved_at ? `Approved ${answer.approved_at}` : undefined}>
            {status.replace(/_/g, ' ')}
            {status === 'approved' && answer.approval_source ? ` (${answer.approval_source})` : ''}
            {status === 'approved' && answer.approved_at ? (
              <span className="ml-1 opacity-60">· {formatApprovedAt(answer.approved_at)}</span>
            ) : null}
          </span>
        </div>
      </div>

      {/* Answer — question visible above for context */}
      <div className="bg-cream-dark/30 rounded px-3 py-2 mb-2">
        <p className="text-2xs text-editorial-muted mb-1">Question</p>
        <p className="text-xs text-editorial-text font-medium">{answer.primary_query || answer.title}</p>
      </div>

      {/* Answer HTML — rendered preview + editable source */}
      <p className="text-2xs text-editorial-muted mb-1">Answer</p>
      <div className="bg-white border border-cream-border rounded px-3 py-2 mb-2 max-h-64 overflow-y-auto text-xs text-editorial-text leading-relaxed"
        dangerouslySetInnerHTML={{ __html: answer.answer_html || '' }} />
      <details className="text-2xs text-editorial-muted">
        <summary className="cursor-pointer hover:text-navy">Edit HTML source</summary>
        <textarea
          defaultValue={answer.answer_html}
          onBlur={(e) => onUpdate(answer.id, { answer_html: e.target.value })}
          rows={8}
          className="w-full mt-1 text-xs text-editorial-text bg-white border border-cream-border rounded px-2 py-1.5 focus:border-navy outline-none resize-y font-mono leading-relaxed"
        />
      </details>

      {/* Citations — always visible, not hidden */}
      {answer.citation_notes && (
        <div className="mt-2 bg-cream-dark/30 rounded px-3 py-2">
          <p className="text-2xs text-rust font-medium mb-1">Citations</p>
          <textarea
            defaultValue={answer.citation_notes}
            onBlur={(e) => onUpdate(answer.id, { citation_notes: e.target.value })}
            rows={2}
            className="w-full text-2xs text-editorial-muted bg-transparent border-none outline-none resize-y leading-relaxed"
          />
        </div>
      )}

      {/* Actions — clear approve/revise/publish */}
      <div className="flex items-center gap-2 mt-3 pt-2 border-t border-cream-border">
        {status !== 'approved' && status !== 'published' && (
          <button
            onClick={() => onApprove(answer.id)}
            className="flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded"
          >
            <Check size={12} /> Approve
          </button>
        )}
        {status === 'approved' && (
          <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded"
            title={answer.approved_at ? `Approved ${answer.approved_at}` : undefined}>
            <Check size={12} /> Approved{answer.approval_source ? ` (${answer.approval_source})` : ''}
            {answer.approved_at ? <span className="opacity-60 font-normal ml-1">· {formatApprovedAt(answer.approved_at)}</span> : null}
          </span>
        )}
        {status !== 'published' && (
          <button
            onClick={() => onReject(answer.id)}
            className="flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700"
          >
            <X size={12} /> Revise
          </button>
        )}
        {status === 'approved' && !answer._publishing && !answer.published_url && (
          <button onClick={() => onPublish(answer.id)}
            className="flex items-center gap-1 text-xs font-medium text-rust hover:text-rust-light ml-auto bg-rust/5 px-2.5 py-1 rounded">
            <Send size={11} /> Publish
          </button>
        )}
        {answer._publishing && !answer.published_url && (
          <span className="text-2xs text-editorial-muted italic ml-auto">Publishing…</span>
        )}
        {answer.published_url && (
          <a href={answer.published_url} target="_blank" rel="noopener noreferrer"
             className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 ml-auto">
            <ExternalLink size={11} /> Published
          </a>
        )}
      </div>
    </div>
  );
}
