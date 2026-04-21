import { brandStore, mockProducts } from "./mock-store.ts";

export const seedState = {
  brandStore,
  products: mockProducts,
  auditLog: [],
  approvalQueue: [],
  workflowRuns: [],
  rollbackSnapshots: []
};
