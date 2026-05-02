/**
 * Stale-flag table — tracks products whose generated content needs to be
 * re-evaluated. Populated by webhook handlers (`products/update`) and the
 * UI's manual "mark stale" actions; drained by the bimonthly drift cron.
 */
import { getDatabase } from "../db/database.ts";

export type StaleFlag = {
  productId: string;
  brand: string | null;
  reason: string;
  markedAt: string;
};

let initialized = false;
function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS stale_products (
      product_id TEXT PRIMARY KEY,
      brand      TEXT,
      reason     TEXT NOT NULL,
      marked_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stale_brand ON stale_products(brand);
    CREATE INDEX IF NOT EXISTS idx_stale_marked_at ON stale_products(marked_at);
  `);
  initialized = true;
}

type Row = {
  product_id: string;
  brand: string | null;
  reason: string;
  marked_at: string;
};

function rowToFlag(r: Row): StaleFlag {
  return {
    productId: r.product_id,
    brand: r.brand,
    reason: r.reason,
    markedAt: r.marked_at,
  };
}

export function markStale(productId: string, opts?: { brand?: string; reason?: string }) {
  ensureTable();
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO stale_products (product_id, brand, reason, marked_at) VALUES (?, ?, ?, ?) " +
    "ON CONFLICT(product_id) DO UPDATE SET brand = excluded.brand, reason = excluded.reason, marked_at = excluded.marked_at"
  ).run(productId, opts?.brand ?? null, opts?.reason ?? "product_updated", now);
}

export function clearStale(productId: string) {
  ensureTable();
  const db = getDatabase();
  db.prepare("DELETE FROM stale_products WHERE product_id = ?").run(productId);
}

export function listStale(filter?: { brand?: string; limit?: number }): StaleFlag[] {
  ensureTable();
  const db = getDatabase();
  const where = filter?.brand ? "WHERE brand = ?" : "";
  const limit = filter?.limit ?? 1000;
  const params: unknown[] = filter?.brand ? [filter.brand, limit] : [limit];
  const rows = db
    .prepare(`SELECT * FROM stale_products ${where} ORDER BY marked_at LIMIT ?`)
    .all(...params) as Row[];
  return rows.map(rowToFlag);
}

export function countStale(brand?: string): number {
  ensureTable();
  const db = getDatabase();
  const where = brand ? "WHERE brand = ?" : "";
  const params: unknown[] = brand ? [brand] : [];
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM stale_products ${where}`)
    .get(...params) as { c: number };
  return row.c;
}
