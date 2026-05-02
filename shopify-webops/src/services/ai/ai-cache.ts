import { createHash } from "node:crypto";

import { getDatabase } from "../db/database.ts";

let initialized = false;

function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_draft_cache (
      cache_key TEXT PRIMARY KEY,
      brand TEXT,
      product_id TEXT,
      field TEXT,
      draft_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_cache_product ON ai_draft_cache(product_id);
    CREATE INDEX IF NOT EXISTS idx_ai_cache_brand ON ai_draft_cache(brand);
    CREATE INDEX IF NOT EXISTS idx_ai_cache_created ON ai_draft_cache(created_at);
  `);
  initialized = true;
}

export type CacheKeyParts = {
  brand?: string | null;
  productId: string;
  field: string;
  system: string;
  prompt: string;
  imageUrls?: string[];
};

export function computeCacheKey(parts: CacheKeyParts): string {
  const h = createHash("sha256");
  h.update(parts.brand ?? "");
  h.update("\n");
  h.update(parts.productId);
  h.update("\n");
  h.update(parts.field);
  h.update("\n");
  h.update(parts.system);
  h.update("\n");
  h.update(parts.prompt);
  if (parts.imageUrls?.length) {
    h.update("\n");
    h.update([...parts.imageUrls].sort().join("|"));
  }
  return h.digest("hex");
}

export function getCachedDraft(cacheKey: string): unknown | null {
  ensureTable();
  const db = getDatabase();
  const row = db
    .prepare("SELECT draft_json, created_at FROM ai_draft_cache WHERE cache_key = ?")
    .get(cacheKey) as { draft_json: string; created_at: string } | undefined;
  if (!row) return null;

  const ttlDays = Number(process.env.AI_CACHE_TTL_DAYS ?? 30);
  if (ttlDays > 0) {
    const ageMs = Date.now() - new Date(row.created_at).getTime();
    if (ageMs > ttlDays * 86_400_000) return null;
  }

  try {
    return JSON.parse(row.draft_json);
  } catch {
    return null;
  }
}

export function putCachedDraft(
  cacheKey: string,
  draft: unknown,
  meta: { brand?: string | null; productId: string; field: string }
) {
  ensureTable();
  const db = getDatabase();
  db.prepare(
    "INSERT OR REPLACE INTO ai_draft_cache (cache_key, brand, product_id, field, draft_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(
    cacheKey,
    meta.brand ?? null,
    meta.productId,
    meta.field,
    JSON.stringify(draft),
    new Date().toISOString()
  );
}

export function clearCacheForProduct(productId: string): { cleared: number } {
  ensureTable();
  const db = getDatabase();
  const res = db.prepare("DELETE FROM ai_draft_cache WHERE product_id = ?").run(productId);
  return { cleared: Number(res.changes ?? 0) };
}

export function clearCacheForBrand(brand: string): { cleared: number } {
  ensureTable();
  const db = getDatabase();
  const res = db.prepare("DELETE FROM ai_draft_cache WHERE brand = ?").run(brand);
  return { cleared: Number(res.changes ?? 0) };
}

export function clearAllCache(): { cleared: number } {
  ensureTable();
  const db = getDatabase();
  const res = db.prepare("DELETE FROM ai_draft_cache").run();
  return { cleared: Number(res.changes ?? 0) };
}
