import type { ApprovalQueueFilters, QueuedSuggestion, SuggestedChange } from "../../types.ts";

export type ApprovalQueues = {
  autoApply: QueuedSuggestion[];
  postApplyReview: QueuedSuggestion[];
  preApplyApproval: QueuedSuggestion[];
  manualOnly: QueuedSuggestion[];
};

function queueIdForSuggestion(suggestion: SuggestedChange) {
  const payload = JSON.stringify({
    entityType: suggestion.entityType,
    entityId: suggestion.entityId,
    field: suggestion.field,
    proposedValue: suggestion.proposedValue
  });

  let hash = 0;
  for (let index = 0; index < payload.length; index += 1) {
    hash = (hash * 31 + payload.charCodeAt(index)) >>> 0;
  }
  return `queue_${hash.toString(16)}`;
}

export function toQueuedSuggestion(
  suggestion: SuggestedChange,
  workflowKey?: string
): QueuedSuggestion {
  const now = new Date().toISOString();
  return {
    id: queueIdForSuggestion(suggestion),
    status: "pending",
    createdAt: now,
    updatedAt: now,
    workflowKey,
    suggestion
  };
}

export function upsertQueuedSuggestions(
  existing: QueuedSuggestion[],
  incoming: QueuedSuggestion[]
) {
  const map = new Map(existing.map((item) => [item.id, item]));

  for (const item of incoming) {
    const previous = map.get(item.id);
    if (!previous || previous.status !== "pending") {
      map.set(item.id, item);
      continue;
    }

    map.set(item.id, {
      ...previous,
      suggestion: item.suggestion,
      updatedAt: item.updatedAt,
      workflowKey: item.workflowKey ?? previous.workflowKey
    });
  }

  return [...map.values()];
}

export function groupApprovals(changes: QueuedSuggestion[]): ApprovalQueues {
  return changes.reduce<ApprovalQueues>(
    (queues, change) => {
      if (change.suggestion.reviewRequirement === "auto_apply") queues.autoApply.push(change);
      if (change.suggestion.reviewRequirement === "post_apply_review") queues.postApplyReview.push(change);
      if (change.suggestion.reviewRequirement === "pre_apply_approval") queues.preApplyApproval.push(change);
      if (change.suggestion.reviewRequirement === "manual_only") queues.manualOnly.push(change);
      return queues;
    },
    {
      autoApply: [],
      postApplyReview: [],
      preApplyApproval: [],
      manualOnly: []
    }
  );
}

export function filterQueuedSuggestions(
  queue: QueuedSuggestion[],
  filters?: ApprovalQueueFilters
) {
  if (!filters) return queue;

  return queue.filter((item) => {
    if (filters.status && item.status !== filters.status) return false;
    if (filters.entityId && item.suggestion.entityId !== filters.entityId) return false;
    if (filters.field && item.suggestion.field !== filters.field) return false;
    if (filters.workflowKey && item.workflowKey !== filters.workflowKey) return false;
    if (filters.riskClass && item.suggestion.riskClass !== filters.riskClass) return false;
    if (
      filters.reviewRequirement &&
      item.suggestion.reviewRequirement !== filters.reviewRequirement
    ) {
      return false;
    }
    return true;
  });
}
