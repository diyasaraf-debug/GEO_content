/**
 * User-defined metafields. The hardcoded `metafieldRegistry` in
 * src/config/metafields.ts is the canonical config; this table holds
 * additional definitions created from the UI. The /api/metafields/registry
 * view returns the union.
 */
import { getDatabase } from "../db/database.ts";
import type { FieldOwner, FillMethod, LockState, MetafieldDefinition } from "../../types.ts";

let initialized = false;
function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_metafields (
      id              TEXT PRIMARY KEY,
      namespace       TEXT NOT NULL,
      key             TEXT NOT NULL,
      owner           TEXT NOT NULL,
      type            TEXT NOT NULL,
      label           TEXT NOT NULL,
      description     TEXT NOT NULL DEFAULT '',
      allowed_values  TEXT,
      overwrite_policy TEXT NOT NULL DEFAULT 'allow_if_empty',
      lock_state      TEXT NOT NULL DEFAULT 'auto_managed',
      fill_method     TEXT NOT NULL DEFAULT 'manual',
      visible_storefront INTEGER NOT NULL DEFAULT 0,
      visible_internal   INTEGER NOT NULL DEFAULT 1,
      schema_eligible    INTEGER NOT NULL DEFAULT 1,
      kb_eligible        INTEGER NOT NULL DEFAULT 1,
      agentic_eligible   INTEGER NOT NULL DEFAULT 1,
      shopify_def_id  TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      UNIQUE(namespace, key, owner)
    );
  `);
  initialized = true;
}

type Row = {
  id: string;
  namespace: string;
  key: string;
  owner: string;
  type: string;
  label: string;
  description: string;
  allowed_values: string | null;
  overwrite_policy: string;
  lock_state: string;
  fill_method: string;
  visible_storefront: number;
  visible_internal: number;
  schema_eligible: number;
  kb_eligible: number;
  agentic_eligible: number;
  shopify_def_id: string | null;
  created_at: string;
  updated_at: string;
};

function rowToDef(r: Row): MetafieldDefinition & { id: string; shopifyDefinitionId: string | null } {
  return {
    id: r.id,
    namespace: r.namespace,
    key: r.key,
    owner: r.owner as FieldOwner,
    type: r.type,
    label: r.label,
    description: r.description,
    allowedValues: r.allowed_values ? JSON.parse(r.allowed_values) as string[] : undefined,
    overwritePolicy: r.overwrite_policy as MetafieldDefinition["overwritePolicy"],
    lockState: r.lock_state as LockState,
    fillMethod: r.fill_method as FillMethod,
    visibility: {
      visibleOnStorefront: r.visible_storefront === 1,
      visibleInInternalUi: r.visible_internal === 1,
      schemaEligible: r.schema_eligible === 1,
      kbEligible: r.kb_eligible === 1,
      agenticCatalogEligible: r.agentic_eligible === 1,
    },
    shopifyDefinitionId: r.shopify_def_id,
  };
}

export type UserMetafieldInput = {
  namespace: string;
  key: string;
  owner: FieldOwner;
  type: string;
  label: string;
  description?: string;
  allowedValues?: string[];
  overwritePolicy?: MetafieldDefinition["overwritePolicy"];
  lockState?: LockState;
  fillMethod?: FillMethod;
  visibility?: Partial<MetafieldDefinition["visibility"]>;
  shopifyDefinitionId?: string;
};

function randomId() {
  return `umf_${Math.random().toString(36).slice(2, 10)}`;
}

export function listUserMetafields(): Array<MetafieldDefinition & { id: string; shopifyDefinitionId: string | null }> {
  ensureTable();
  const db = getDatabase();
  const rows = db.prepare("SELECT * FROM user_metafields ORDER BY namespace, key").all() as Row[];
  return rows.map(rowToDef);
}

export function createUserMetafield(input: UserMetafieldInput) {
  ensureTable();
  const db = getDatabase();
  const now = new Date().toISOString();
  const id = randomId();
  const vis = input.visibility ?? {};
  db.prepare(
    `INSERT INTO user_metafields (
      id, namespace, key, owner, type, label, description, allowed_values,
      overwrite_policy, lock_state, fill_method,
      visible_storefront, visible_internal, schema_eligible, kb_eligible, agentic_eligible,
      shopify_def_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.namespace.trim(),
    input.key.trim(),
    input.owner,
    input.type,
    input.label.trim(),
    (input.description ?? "").trim(),
    input.allowedValues ? JSON.stringify(input.allowedValues) : null,
    input.overwritePolicy ?? "allow_if_empty",
    input.lockState ?? "auto_managed",
    input.fillMethod ?? "manual",
    vis.visibleOnStorefront ? 1 : 0,
    vis.visibleInInternalUi !== false ? 1 : 0,
    vis.schemaEligible !== false ? 1 : 0,
    vis.kbEligible !== false ? 1 : 0,
    vis.agenticCatalogEligible !== false ? 1 : 0,
    input.shopifyDefinitionId ?? null,
    now, now
  );
  const row = db.prepare("SELECT * FROM user_metafields WHERE id = ?").get(id) as Row;
  return rowToDef(row);
}

export function deleteUserMetafield(id: string): boolean {
  ensureTable();
  const db = getDatabase();
  const result = db.prepare("DELETE FROM user_metafields WHERE id = ?").run(id);
  return result.changes > 0;
}
