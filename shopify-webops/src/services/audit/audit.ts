import type { AuditAction, AuditLogEntry, SuggestedChange } from "../../types.ts";

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

export function createAuditEntry(input: {
  action: AuditAction;
  entityType: AuditLogEntry["entityType"];
  entityId: string;
  field?: string;
  status: AuditLogEntry["status"];
  message: string;
  actor?: string;
  suggestion?: SuggestedChange;
  shopifyApplied?: boolean;
}): AuditLogEntry {
  return {
    id: `audit_${randomId()}`,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    field: input.field,
    status: input.status,
    message: input.message,
    timestamp: new Date().toISOString(),
    actor: input.actor ?? "system",
    suggestion: input.suggestion,
    shopifyApplied: input.shopifyApplied
  };
}
