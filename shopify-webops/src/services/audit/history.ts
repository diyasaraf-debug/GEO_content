import type { RollbackSnapshot, WorkflowResult, WorkflowRunRecord } from "../../types.ts";

function randomId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createWorkflowRunRecord(input: {
  trigger: WorkflowRunRecord["trigger"];
  productId?: string;
  result: WorkflowResult;
  queuedCount: number;
}): WorkflowRunRecord {
  return {
    id: randomId("workflow"),
    workflowKey: input.result.workflowKey,
    trigger: input.trigger,
    productId: input.productId,
    createdAt: new Date().toISOString(),
    changeCount: input.result.changes.length,
    issueCount: input.result.issues.length,
    queuedCount: input.queuedCount
  };
}

export function createRollbackSnapshot(input: {
  actor?: string;
  entityType: RollbackSnapshot["entityType"];
  entityId: string;
  field?: string;
  previousValue: unknown;
  queueId?: string;
  auditEntryId?: string;
}): RollbackSnapshot {
  return {
    id: randomId("rollback"),
    createdAt: new Date().toISOString(),
    actor: input.actor ?? "system",
    entityType: input.entityType,
    entityId: input.entityId,
    field: input.field,
    previousValue: input.previousValue,
    queueId: input.queueId,
    auditEntryId: input.auditEntryId
  };
}
