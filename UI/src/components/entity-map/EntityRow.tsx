import { useState } from 'react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import type { Entity } from '../../types';
import { fetchQueryGroups } from '../../lib/api';
import StatusBadge from '../shared/StatusBadge';
import TagsInput from '../shared/TagsInput';

const brandColors: Record<string, string> = {
  Mamaearth: 'text-emerald-700',
  "Dr. Sheth's": 'text-blue-600',
  'The Derma Co': 'text-violet-600',
  Aqualogica: 'text-sky-600',
};

const groupTypeLabels: Record<string, string> = {
  core_queries: 'Core',
  comparison_queries: 'Compare',
  side_effect_queries: 'Side Effects',
  availability_queries: 'Availability',
  dermat_clinical_queries: 'Dermat/Clinical',
  dermat_clinical_trust_queries: 'Dermat/Clinical',
  purchase_queries: 'Purchase',
  support_faq_queries: 'Support FAQ',
};

const groupTypeColors: Record<string, string> = {
  core_queries: 'text-navy bg-navy/5',
  comparison_queries: 'text-amber-600 bg-amber-50',
  side_effect_queries: 'text-rose-600 bg-rose-50',
  availability_queries: 'text-sky-600 bg-sky-50',
  dermat_clinical_queries: 'text-blue-600 bg-blue-50',
  dermat_clinical_trust_queries: 'text-blue-600 bg-blue-50',
  purchase_queries: 'text-emerald-700 bg-emerald-50',
  support_faq_queries: 'text-violet-600 bg-violet-50',
};

const phaseCycle: Record<string, string> = {
  draft: 'query_approved',
  ready_for_answer: 'query_approved',
  query_draft: 'query_approved',
  query_approved: 'answer_generating',
  answer_review: 'publish_ready',
  publish_ready: 'published',
};

interface Props {
  entity: Entity;
  onUpdate: (id: string, changes: Partial<Entity>) => void;
  onDelete: (id: string) => void;
  onAddQuery: (id: string) => void;
}

export default function EntityRow({ entity, onUpdate }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [queryGroups, setQueryGroups] = useState<any[] | null>(null);
  const [loadingGroups, setLoadingGroups] = useState(false);

  const handleExpand = async () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !queryGroups) {
      setLoadingGroups(true);
      try {
        const groups = await fetchQueryGroups(entity.slot_id);
        setQueryGroups(groups);
      } catch {
        setQueryGroups([]);
      }
      setLoadingGroups(false);
    }
  };

  return (
    <>
      <tr>
        <td className="w-8">
          <button onClick={handleExpand} className="text-editorial-muted hover:text-navy">
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        </td>
        <td>
          <input
            defaultValue={entity.entity}
            onBlur={(e) => onUpdate(entity.id, { entity: e.target.value })}
            className="inline-edit font-medium"
          />
        </td>
        <td>
          <input
            defaultValue={entity.sub_entity}
            onBlur={(e) => onUpdate(entity.id, { sub_entity: e.target.value })}
            className="inline-edit text-editorial-muted"
          />
        </td>
        <td>
          <span className="text-xs text-editorial-muted">{entity.intent_stage}</span>
        </td>
        <td>
          <TagsInput
            tags={entity.modifiers}
            onChange={(tags) => onUpdate(entity.id, { modifiers: tags })}
            placeholder="Add modifier..."
          />
        </td>
        <td>
          <span className={`text-xs font-medium ${brandColors[entity.brand_owner] || 'text-editorial-muted'}`}>
            {entity.brand_owner || '—'}
          </span>
        </td>
        <td>
          <StatusBadge
            status={entity.status}
            onClick={() => {
              const next = phaseCycle[entity.status] || 'query_draft';
              onUpdate(entity.id, { status: next as any });
            }}
          />
        </td>
      </tr>

      {expanded && (
        <tr className="bg-cream-dark">
          <td colSpan={7} className="py-4 px-8">
            {/* Slot details */}
            <div className="grid grid-cols-3 gap-4 mb-4">
              <div>
                <p className="section-label text-2xs mb-1">Primary Query</p>
                <p className="text-sm text-editorial-text leading-relaxed">
                  {entity.normalized_q || entity.primary_prompt || '—'}
                </p>
              </div>
              <div>
                <p className="section-label text-2xs mb-1">Secondary Job</p>
                <p className="text-xs text-editorial-muted">{entity.secondary_job || '—'}</p>
                <p className="section-label text-2xs mb-1 mt-3">User Job</p>
                <p className="text-xs text-editorial-muted">{entity.user_job || '—'}</p>
              </div>
              <div>
                <p className="section-label text-2xs mb-1">Modifiers</p>
                <div className="flex flex-wrap gap-1">
                  {entity.modifiers.map((m, i) => (
                    <span key={i} className="text-2xs bg-white border border-cream-border rounded px-1.5 py-0.5 text-editorial-muted">
                      {m}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Query groups */}
            <div className="border-t border-cream-border pt-4">
              <p className="section-label text-2xs mb-3">Query Groups (7)</p>

              {loadingGroups && (
                <div className="flex items-center gap-2 text-xs text-editorial-muted py-4">
                  <Loader2 size={14} className="animate-spin" /> Loading query groups...
                </div>
              )}

              {queryGroups && queryGroups.length === 0 && (
                <p className="text-xs text-editorial-muted italic py-2">No query groups generated yet</p>
              )}

              {queryGroups && queryGroups.length > 0 && (
                <div className="space-y-2">
                  {queryGroups.map((qg, i) => (
                    <QueryGroupRow key={i} group={qg} />
                  ))}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function QueryGroupRow({ group }: { group: any }) {
  const [showFanOuts, setShowFanOuts] = useState(false);
  const type = group.query_group_type || '';
  const label = groupTypeLabels[type] || type;
  const color = groupTypeColors[type] || 'text-editorial-muted bg-cream-dark';
  const ownership = group.suggested_ownership || '';
  const fanOuts = group.fan_outs || {};

  const fanOutKeys = ['reformulation', 'related', 'implicit_intent', 'comparative', 'entity_expansion', 'personalized'];

  return (
    <div className="border border-cream-border rounded bg-white">
      <div
        className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-cream-dark/20"
        onClick={() => setShowFanOuts((p) => !p)}
      >
        <span className={`text-2xs font-medium px-2 py-0.5 rounded-full ${color}`}>
          {label}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-editorial-text truncate">{group.query_en}</p>
          <p className="text-2xs text-editorial-muted truncate">{group.query_hinglish}</p>
        </div>
        <span className={`text-2xs font-medium ${brandColors[ownership] || 'text-editorial-muted'}`}>
          {ownership || '—'}
        </span>
        <button className="text-editorial-muted">
          {showFanOuts ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        </button>
      </div>

      {showFanOuts && (
        <div className="border-t border-cream-border px-4 py-2 bg-cream-dark/10">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            {fanOutKeys.map((bucket) => {
              const enVals = fanOuts[`${bucket}_en`] || [];
              const hiVals = fanOuts[`${bucket}_hinglish`] || [];
              const en = Array.isArray(enVals) ? enVals : [enVals];
              const hi = Array.isArray(hiVals) ? hiVals : [hiVals];
              if (en.length === 0 && hi.length === 0) return null;

              return (
                <div key={bucket} className="py-1">
                  <p className="text-2xs font-medium text-rust uppercase tracking-wide mb-0.5">
                    {bucket.replace(/_/g, ' ')}
                  </p>
                  {en.map((v: string, j: number) => (
                    <p key={`en-${j}`} className="text-2xs text-editorial-text leading-relaxed">{v}</p>
                  ))}
                  {hi.map((v: string, j: number) => (
                    <p key={`hi-${j}`} className="text-2xs text-editorial-muted italic leading-relaxed">{v}</p>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
