interface Props {
  status: string;
  onClick?: () => void;
}

const phaseLabels: Record<string, string> = {
  query_draft: 'Query Draft',
  query_approved: 'Query OK',
  answer_generating: 'Generating…',
  answer_review: 'Answer Review',
  hinglish_review: 'Hinglish Review',
  schema_review: 'Schema Review',
  publish_ready: 'Ready',
  published: 'Published',
  // Legacy statuses
  draft: 'Draft',
  review: 'Review',
  ready_for_answer: 'Ready',
  pending_review: 'Pending',
  approved: 'Approved',
  needs_revision: 'Revise',
};

const phaseStyles: Record<string, string> = {
  query_draft: 'text-editorial-muted bg-cream-dark',
  query_approved: 'text-blue-600 bg-blue-50',
  answer_generating: 'text-violet-600 bg-violet-50',
  answer_review: 'text-amber-600 bg-amber-50',
  hinglish_review: 'text-amber-600 bg-amber-50',
  schema_review: 'text-amber-600 bg-amber-50',
  publish_ready: 'text-emerald-700 bg-emerald-50',
  published: 'text-blue-600 bg-blue-50',
  draft: 'text-editorial-muted bg-cream-dark',
  review: 'text-amber-600 bg-amber-50',
  ready_for_answer: 'text-blue-600 bg-blue-50',
  pending_review: 'text-amber-600 bg-amber-50',
  approved: 'text-emerald-700 bg-emerald-50',
  needs_revision: 'text-rose-600 bg-rose-50',
};

export default function StatusBadge({ status, onClick }: Props) {
  const label = phaseLabels[status] || status.replace(/_/g, ' ');
  const style = phaseStyles[status] || 'text-editorial-muted bg-cream-dark';

  return (
    <button
      onClick={onClick}
      className={`text-2xs font-semibold tracking-wide px-2 py-0.5 rounded-full ${style} ${onClick ? 'hover:opacity-70 cursor-pointer' : 'cursor-default'}`}
    >
      {label}
    </button>
  );
}
