import { useState } from 'react';
import { Check, Pencil, X, ChevronDown, ChevronRight, ExternalLink, Info, ArrowRight } from 'lucide-react';
import { ReviewProduct, FieldChange } from '../../types';
import { applyById, rejectById, editById, bulkApply } from '../../api';

interface Props {
  product: ReviewProduct;
  selected: boolean;
  onSelect: () => void;
  onRefresh: () => void;
}

function confColor(score: number) {
  if (score >= 85) return { pill: 'bg-emerald-100 text-emerald-700', dot: 'bg-emerald-500' };
  if (score >= 70) return { pill: 'bg-amber-100 text-amber-700', dot: 'bg-amber-400' };
  return { pill: 'bg-red-100 text-red-600', dot: 'bg-red-500' };
}

interface FieldRowProps {
  change: FieldChange;
  onDone: () => void;
}

function FieldRow({ change, onDone }: FieldRowProps) {
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState(change.to);
  const [showRationale, setShowRationale] = useState(false);
  const [approved, setApproved] = useState<boolean | null>(null);
  const [working, setWorking] = useState(false);
  const c = confColor(change.confidence);

  const handleApprove = async () => {
    if (!change.queueId) return;
    setWorking(true);
    try {
      await applyById(change.queueId);
      setApproved(true);
      onDone();
    } catch (err) {
      console.error('Approve failed', err);
    } finally {
      setWorking(false);
    }
  };

  const handleReject = async () => {
    if (!change.queueId) return;
    setWorking(true);
    try {
      await rejectById(change.queueId);
      setApproved(false);
      onDone();
    } catch (err) {
      console.error('Reject failed', err);
    } finally {
      setWorking(false);
    }
  };

  const handleSaveEdit = async () => {
    if (change.queueId) {
      setWorking(true);
      try {
        await editById(change.queueId, editVal);
      } catch (err) {
        console.error('Edit failed', err);
      } finally {
        setWorking(false);
      }
    }
    setEditing(false);
  };

  if (approved !== null) {
    return (
      <div className={`flex items-center gap-3 py-2.5 px-3 rounded-lg text-xs border ${approved ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-red-50 border-red-100 text-red-500 line-through'}`}>
        <span className="font-mono font-medium">{change.field}</span>
        <span className="truncate flex-1">{editVal}</span>
        <button onClick={() => setApproved(null)} className="text-gray-400 hover:text-gray-600 ml-auto shrink-0">Undo</button>
      </div>
    );
  }

  return (
    <div className="py-3 border-b border-gray-50 last:border-0 group">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex items-center gap-2">
            <code className="text-xs text-gray-500 font-medium bg-gray-100 px-1.5 py-0.5 rounded">{change.field}</code>
            <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${c.pill}`}>{change.confidence}%</span>
          </div>
          {change.from && (
            <div className="flex items-center gap-1.5 text-xs text-gray-400">
              <span className="truncate max-w-xs line-through">{change.from}</span>
              <ArrowRight size={10} className="shrink-0" />
            </div>
          )}
          {editing ? (
            <div className="space-y-1.5">
              <textarea
                value={editVal}
                onChange={(e) => setEditVal(e.target.value)}
                rows={2}
                className="w-full text-sm text-gray-800 border border-shopify-green rounded-lg px-3 py-2 outline-none resize-none focus:ring-2 focus:ring-shopify-green/20"
              />
              <div className="flex gap-2">
                <button onClick={handleSaveEdit} disabled={working} className="text-xs bg-shopify-green text-white px-3 py-1 rounded-md hover:bg-shopify-dark transition-colors disabled:opacity-60">Save</button>
                <button onClick={() => { setEditing(false); setEditVal(change.to); }} className="text-xs border border-gray-200 text-gray-600 px-3 py-1 rounded-md hover:bg-gray-50 transition-colors">Cancel</button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-gray-800 leading-relaxed">{editVal}</p>
          )}
          {(showRationale && change.rationale) && (
            <div className="mt-1.5 p-2.5 bg-gray-50 rounded-lg border border-gray-100 text-xs text-gray-500 leading-relaxed">
              {change.rationale}
            </div>
          )}
          {change.rationale && (
            <button onClick={() => setShowRationale(!showRationale)} className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1 transition-colors">
              <Info size={10} />
              {showRationale ? 'Hide' : 'Why this?'}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 pt-1">
          <button
            onClick={handleApprove}
            disabled={working || !change.queueId}
            className="w-7 h-7 rounded-md bg-emerald-50 hover:bg-emerald-500 hover:text-white text-emerald-600 flex items-center justify-center transition-colors disabled:opacity-40"
            title="Approve"
          >
            <Check size={13} />
          </button>
          <button
            onClick={() => setEditing(!editing)}
            disabled={working}
            className="w-7 h-7 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-500 flex items-center justify-center transition-colors disabled:opacity-40"
            title="Edit"
          >
            <Pencil size={12} />
          </button>
          <button
            onClick={handleReject}
            disabled={working || !change.queueId}
            className="w-7 h-7 rounded-md bg-red-50 hover:bg-red-500 hover:text-white text-red-500 flex items-center justify-center transition-colors disabled:opacity-40"
            title="Reject"
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ProductReviewCard({ product, selected, onSelect, onRefresh }: Props) {
  const [expanded, setExpanded] = useState(true);
  const [working, setWorking] = useState(false);
  const c = confColor(product.avgConfidence);

  const handleApproveAll = async () => {
    const ids = product.changes.map((c) => c.queueId).filter((id): id is string => Boolean(id));
    if (!ids.length) return;
    setWorking(true);
    try {
      await bulkApply(ids);
      onRefresh();
    } catch (err) {
      console.error('Approve all failed', err);
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className={`bg-white rounded-xl border shadow-sm overflow-hidden transition-all ${selected ? 'border-shopify-green ring-1 ring-shopify-green/20' : 'border-gray-200'}`}>
      <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100">
        <input type="checkbox" checked={selected} onChange={onSelect} className="accent-shopify-green w-4 h-4 shrink-0" />
        <button onClick={() => setExpanded(!expanded)} className="flex-1 flex items-center gap-2 min-w-0 text-left">
          <span className="text-sm font-semibold text-gray-900 truncate">{product.name}</span>
          <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-md shrink-0">{product.type}</span>
          <span className="text-xs text-gray-400 shrink-0">{product.changes.length} fields</span>
          <span className="flex items-center gap-1 shrink-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${c.dot}`} />
            <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${c.pill}`}>{product.avgConfidence}%</span>
          </span>
          <span className="text-xs text-gray-300 shrink-0 bg-gray-50 border border-gray-100 px-2 py-0.5 rounded-md">{product.operationType}</span>
        </button>
        {expanded ? <ChevronDown size={14} className="text-gray-400 shrink-0" /> : <ChevronRight size={14} className="text-gray-400 shrink-0" />}
        <button
          onClick={handleApproveAll}
          disabled={working}
          className="shrink-0 text-xs bg-shopify-green text-white px-3 py-1.5 rounded-md hover:bg-shopify-dark transition-colors font-semibold disabled:opacity-60"
        >
          {working ? '…' : 'Approve All'}
        </button>
      </div>

      {expanded && (
        <div className="px-4 py-1">
          {product.changes.map((change, i) => (
            <FieldRow key={change.queueId ?? i} change={change} onDone={onRefresh} />
          ))}
          <div className="flex gap-3 py-2.5 border-t border-gray-50 mt-1">
            <button className="text-xs text-gray-400 hover:text-shopify-green flex items-center gap-1 transition-colors">
              <ExternalLink size={11} /> View in Catalog
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
