/**
 * Workflow on/off state. The workflow definitions themselves live in code
 * (workflow-definitions.ts) — they're machinery. This file stores only the
 * operator-controllable bit: is each workflow enabled to fire automatically?
 */
import { getDatabase } from "../db/database.ts";
import { workflowDefinitions } from "./workflow-definitions.ts";
import type { WorkflowDefinition, WorkflowTrigger } from "../../types.ts";

export type WorkflowView = WorkflowDefinition & {
  enabled: boolean;
  updatedAt: string;
};

let initialized = false;
function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_state (
      workflow_key TEXT PRIMARY KEY,
      enabled      INTEGER NOT NULL DEFAULT 1,
      updated_at   TEXT NOT NULL
    );
  `);

  // Seed default = enabled for every known workflow.
  const now = new Date().toISOString();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO workflow_state (workflow_key, enabled, updated_at) VALUES (?, 1, ?)"
  );
  for (const def of workflowDefinitions) {
    insert.run(def.key, now);
  }

  initialized = true;
}

type Row = { workflow_key: string; enabled: number; updated_at: string };

export function listWorkflows(): WorkflowView[] {
  ensureTable();
  const db = getDatabase();
  const rows = db.prepare("SELECT * FROM workflow_state").all() as Row[];
  const stateByKey = new Map(rows.map((r) => [r.workflow_key, r]));
  return workflowDefinitions.map((def) => {
    const row = stateByKey.get(def.key);
    return {
      ...def,
      enabled: row ? row.enabled === 1 : true,
      updatedAt: row?.updated_at ?? new Date().toISOString(),
    };
  });
}

export function isWorkflowEnabled(key: WorkflowTrigger): boolean {
  ensureTable();
  const db = getDatabase();
  const row = db
    .prepare("SELECT enabled FROM workflow_state WHERE workflow_key = ?")
    .get(key) as { enabled: number } | undefined;
  return row ? row.enabled === 1 : true;
}

export function setWorkflowEnabled(
  key: WorkflowTrigger,
  enabled: boolean
): WorkflowView | null {
  ensureTable();
  const db = getDatabase();
  const definition = workflowDefinitions.find((d) => d.key === key);
  if (!definition) return null;
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO workflow_state (workflow_key, enabled, updated_at) VALUES (?, ?, ?) " +
    "ON CONFLICT(workflow_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at"
  ).run(key, enabled ? 1 : 0, now);
  return { ...definition, enabled, updatedAt: now };
}
