import { seedState } from "../../data/seed-state.ts";
import { getDatabasePath, readStateFromDb, writeStateToDb } from "../db/database.ts";
import type { AuditLogEntry, BrandStore, Product, QueuedSuggestion } from "../../types.ts";
import type { RollbackSnapshot, WorkflowRunRecord } from "../../types.ts";

export type PersistedState = {
  brandStore: BrandStore;
  products: Product[];
  auditLog: AuditLogEntry[];
  approvalQueue: QueuedSuggestion[];
  workflowRuns: WorkflowRunRecord[];
  rollbackSnapshots: RollbackSnapshot[];
};

export function loadState(): PersistedState {
  return readStateFromDb();
}

export function saveState(state: PersistedState): PersistedState {
  writeStateToDb(state);
  return state;
}

export function updateState(
  updater: (current: PersistedState) => PersistedState
): PersistedState {
  const current = loadState();
  const next = updater(current);
  return saveState(next);
}

export function resetState(): PersistedState {
  return saveState(structuredClone(seedState));
}

export function getStateStorageInfo() {
  return {
    driver: "sqlite",
    path: getDatabasePath()
  };
}
