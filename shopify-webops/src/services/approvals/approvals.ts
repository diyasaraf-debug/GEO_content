import type { ApprovalQueueFilters, QueuedSuggestion, SuggestedChange } from "../../types.ts";

export type ApprovalQueues = {
  autoApply: QueuedSuggestion[];
  postApplyReview: QueuedSuggestion[];
  preApplyApproval: QueuedSuggestion[];
  manualOnly: QueuedSuggestion[];
};

function queueIdForSuggestion(suggestion: SuggestedChange) {
  // Stable per (entityType, entityId, field). Newer proposals for the same
  // tuple overwrite older ones — the queue holds at most one row per
  // logical suggestion target so the reviewer never sees alternatives.
  const payload = JSON.stringify({
    entityType: suggestion.entityType,
    entityId: suggestion.entityId,
    field: suggestion.field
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

import { createAuditEntry } from "../audit/audit.ts";
import type { AuditLogEntry } from "../../types.ts";

/**
 * Build audit-log entries describing displaced suggestions so callers can
 * append them to state.auditLog before saving. Each entry captures the OLD
 * proposal that just got overwritten by a newer run.
 */
export function buildDisplacedHistoryEntries(
  displaced: QueuedSuggestion[],
  actor: string
): AuditLogEntry[] {
  return displaced.map((item) =>
    createAuditEntry({
      action: "suggestion_replaced",
      entityType: item.suggestion.entityType,
      entityId: item.suggestion.entityId,
      field: item.suggestion.field,
      status: "success",
      message: "Suggestion overwritten by newer proposal.",
      actor,
      suggestion: item.suggestion,
      shopifyApplied: false
    })
  );
}

export function upsertQueuedSuggestions(
  existing: QueuedSuggestion[],
  incoming: QueuedSuggestion[]
): { next: QueuedSuggestion[]; displaced: QueuedSuggestion[] } {
  const map = new Map(existing.map((item) => [item.id, item]));
  const displaced: QueuedSuggestion[] = [];

  for (const item of incoming) {
    const previous = map.get(item.id);
    if (!previous || previous.status !== "pending") {
      map.set(item.id, item);
      continue;
    }
    // Overwriting a pending suggestion. Capture the old proposal so the
    // caller can log it to history before it disappears.
    if (
      JSON.stringify(previous.suggestion.proposedValue)
      !== JSON.stringify(item.suggestion.proposedValue)
    ) {
      displaced.push(previous);
    }
    map.set(item.id, {
      ...previous,
      suggestion: item.suggestion,
      updatedAt: item.updatedAt,
      workflowKey: item.workflowKey ?? previous.workflowKey
    });
  }

  return { next: [...map.values()], displaced };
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
