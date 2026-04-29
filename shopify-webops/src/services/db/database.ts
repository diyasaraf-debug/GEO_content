import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { seedState } from "../../data/seed-state.ts";
import type { PersistedState } from "../runtime/state.ts";

const defaultDbPath = resolve(process.cwd(), "storage", "webops.db");
const dbPath = process.env.SQLITE_PATH
  ? resolve(process.cwd(), process.env.SQLITE_PATH)
  : defaultDbPath;
const legacyStatePath = resolve(process.cwd(), "storage", "state.json");

let database: DatabaseSync | null = null;

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  return JSON.parse(value) as T;
}

function writeSeedData(db: DatabaseSync, state: PersistedState) {
  const insertMeta = db.prepare(
    "INSERT OR REPLACE INTO app_meta (key, value_json) VALUES (?, ?)"
  );
  const insertProduct = db.prepare(
    "INSERT OR REPLACE INTO products (id, brand, value_json) VALUES (?, ?, ?)"
  );
  const insertAudit = db.prepare(
    "INSERT OR REPLACE INTO audit_log (id, value_json) VALUES (?, ?)"
  );
  const insertQueue = db.prepare(
    "INSERT OR REPLACE INTO approval_queue (id, value_json) VALUES (?, ?)"
  );
  const insertWorkflowRun = db.prepare(
    "INSERT OR REPLACE INTO workflow_runs (id, value_json) VALUES (?, ?)"
  );
  const insertRollback = db.prepare(
    "INSERT OR REPLACE INTO rollback_snapshots (id, value_json) VALUES (?, ?)"
  );

  insertMeta.run("brand_store", JSON.stringify(state.brandStore));

  for (const product of state.products) {
    insertProduct.run(product.id, product.brand ?? null, JSON.stringify(product));
  }

  for (const auditEntry of state.auditLog) {
    insertAudit.run(auditEntry.id, JSON.stringify(auditEntry));
  }

  for (const queueItem of state.approvalQueue) {
    insertQueue.run(queueItem.id, JSON.stringify(queueItem));
  }

  for (const run of state.workflowRuns) {
    insertWorkflowRun.run(run.id, JSON.stringify(run));
  }

  for (const snapshot of state.rollbackSnapshots) {
    insertRollback.run(snapshot.id, JSON.stringify(snapshot));
  }
}

function readLegacyState(): PersistedState | null {
  if (!existsSync(legacyStatePath)) return null;

  try {
    const raw = readFileSync(legacyStatePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      brandStore: parsed.brandStore ?? seedState.brandStore,
      products: parsed.products ?? seedState.products,
      auditLog: parsed.auditLog ?? [],
      approvalQueue: parsed.approvalQueue ?? [],
      workflowRuns: parsed.workflowRuns ?? [],
      rollbackSnapshots: parsed.rollbackSnapshots ?? []
    };
  } catch {
    return null;
  }
}

function initializeDatabase(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      brand TEXT,
      value_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand);
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS approval_queue (
      id TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rollback_snapshots (
      id TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
  `);

  // Idempotent migration: add brand column to pre-existing products tables
  const productCols = db.prepare("PRAGMA table_info(products)").all() as Array<{
    name: string;
  }>;
  if (!productCols.some((c) => c.name === "brand")) {
    db.exec("ALTER TABLE products ADD COLUMN brand TEXT");
    db.exec("CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand)");
  }

  const hasBrandStore = db
    .prepare("SELECT value_json FROM app_meta WHERE key = ?")
    .get("brand_store") as { value_json?: string } | undefined;

  if (hasBrandStore?.value_json) return;

  const initialState = readLegacyState() ?? seedState;
  writeSeedData(db, initialState);
}

export function getDatabase() {
  if (database) return database;

  mkdirSync(dirname(dbPath), { recursive: true });
  database = new DatabaseSync(dbPath);
  initializeDatabase(database);
  return database;
}

export function getDatabasePath() {
  return dbPath;
}

export function readStateFromDb(): PersistedState {
  const db = getDatabase();

  const brandStoreRow = db
    .prepare("SELECT value_json FROM app_meta WHERE key = ?")
    .get("brand_store") as { value_json?: string } | undefined;
  const productRows = db
    .prepare("SELECT value_json FROM products ORDER BY id")
    .all() as Array<{ value_json: string }>;
  const auditRows = db
    .prepare("SELECT value_json FROM audit_log ORDER BY id")
    .all() as Array<{ value_json: string }>;
  const queueRows = db
    .prepare("SELECT value_json FROM approval_queue ORDER BY id")
    .all() as Array<{ value_json: string }>;
  const workflowRunRows = db
    .prepare("SELECT value_json FROM workflow_runs ORDER BY id")
    .all() as Array<{ value_json: string }>;
  const rollbackRows = db
    .prepare("SELECT value_json FROM rollback_snapshots ORDER BY id")
    .all() as Array<{ value_json: string }>;

  return {
    brandStore: parseJson(brandStoreRow?.value_json ?? null, seedState.brandStore),
    products: productRows.map((row) => parseJson(row.value_json, null)).filter(Boolean),
    auditLog: auditRows.map((row) => parseJson(row.value_json, null)).filter(Boolean),
    approvalQueue: queueRows.map((row) => parseJson(row.value_json, null)).filter(Boolean),
    workflowRuns: workflowRunRows.map((row) => parseJson(row.value_json, null)).filter(Boolean),
    rollbackSnapshots: rollbackRows.map((row) => parseJson(row.value_json, null)).filter(Boolean)
  } as PersistedState;
}

/**
 * Replaces all products belonging to a single brand with the given set,
 * leaving other brands' products untouched. Use this for Shopify sync.
 */
export function replaceProductsForBrand(
  brand: string,
  products: PersistedState["products"]
) {
  const db = getDatabase();
  try {
    db.exec("BEGIN IMMEDIATE TRANSACTION");
    db.prepare("DELETE FROM products WHERE brand = ?").run(brand);
    const insert = db.prepare(
      "INSERT OR REPLACE INTO products (id, brand, value_json) VALUES (?, ?, ?)"
    );
    for (const product of products) {
      insert.run(product.id, brand, JSON.stringify({ ...product, brand }));
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function writeStateToDb(state: PersistedState) {
  const db = getDatabase();
  try {
    db.exec("BEGIN IMMEDIATE TRANSACTION");

    // brand_store: single row, always replace
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value_json) VALUES (?, ?)").run(
      "brand_store",
      JSON.stringify(state.brandStore)
    );

    // products: upsert only. Cross-brand deletion is handled by
    // replaceProductsForBrand(), never here — otherwise a per-brand sync
    // would wipe out other brands' products.
    const upsertProduct = db.prepare(
      "INSERT OR REPLACE INTO products (id, brand, value_json) VALUES (?, ?, ?)"
    );
    for (const product of state.products) {
      upsertProduct.run(product.id, product.brand ?? null, JSON.stringify(product));
    }

    // audit_log: append-only — INSERT OR IGNORE so existing entries are never rewritten
    const upsertAudit = db.prepare(
      "INSERT OR IGNORE INTO audit_log (id, value_json) VALUES (?, ?)"
    );
    for (const entry of state.auditLog) {
      upsertAudit.run(entry.id, JSON.stringify(entry));
    }

    // approval_queue: items mutate in place (pending → applied/rejected), always replace
    const upsertQueue = db.prepare(
      "INSERT OR REPLACE INTO approval_queue (id, value_json) VALUES (?, ?)"
    );
    for (const item of state.approvalQueue) {
      upsertQueue.run(item.id, JSON.stringify(item));
    }

    // workflow_runs: append-only
    const upsertRun = db.prepare(
      "INSERT OR IGNORE INTO workflow_runs (id, value_json) VALUES (?, ?)"
    );
    for (const run of state.workflowRuns) {
      upsertRun.run(run.id, JSON.stringify(run));
    }

    // rollback_snapshots: append-only
    const upsertSnapshot = db.prepare(
      "INSERT OR IGNORE INTO rollback_snapshots (id, value_json) VALUES (?, ?)"
    );
    for (const snap of state.rollbackSnapshots) {
      upsertSnapshot.run(snap.id, JSON.stringify(snap));
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
