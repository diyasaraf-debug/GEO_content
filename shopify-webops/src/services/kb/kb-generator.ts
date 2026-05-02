/**
 * Knowledge Base generator — orchestrates the 3 tabs defined in BUILD_PLAN §11:
 *   1. Per-product KB
 *   2. Per-category KB (keyed off sptCategory or productType)
 *   3. Overall / brand-level KB
 *
 * Storage: until Shopify ships a Knowledge Base admin API, drafts are held
 * in a SQLite table and surfaced via CSV export for manual paste into the
 * Shopify Knowledge Base app.
 */
import {
  generateProductKbDraft,
  generateCategoryKbDraft,
  generateOverallKbDraft,
  type KbQa
} from "../ai/ai.ts";
import { getDatabase } from "../db/database.ts";
import { loadState } from "../runtime/state.ts";
import type { Product } from "../../types.ts";

let initialized = false;
function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS kb_drafts (
      scope_type TEXT NOT NULL,       -- 'product' | 'category' | 'overall'
      scope_key  TEXT NOT NULL,       -- productId | categoryKey | brand
      brand      TEXT,
      qa_json    TEXT NOT NULL,       -- JSON array of {question, answer}
      generated_at TEXT NOT NULL,
      PRIMARY KEY (scope_type, scope_key)
    );
    CREATE INDEX IF NOT EXISTS idx_kb_brand ON kb_drafts(brand);
    CREATE INDEX IF NOT EXISTS idx_kb_scope ON kb_drafts(scope_type);
  `);
  initialized = true;
}

function upsert(row: {
  scopeType: "product" | "category" | "overall";
  scopeKey: string;
  brand: string | null;
  qa: KbQa[];
}) {
  ensureTable();
  const db = getDatabase();
  db.prepare(
    "INSERT OR REPLACE INTO kb_drafts (scope_type, scope_key, brand, qa_json, generated_at) VALUES (?, ?, ?, ?, ?)"
  ).run(
    row.scopeType,
    row.scopeKey,
    row.brand,
    JSON.stringify(row.qa),
    new Date().toISOString()
  );
}

export async function generateKbForProduct(productId: string): Promise<KbQa[]> {
  const state = loadState();
  const product = (state.products as Product[]).find((p) => p.id === productId);
  if (!product) return [];
  const qa = await generateProductKbDraft(product);
  const brand = (product as Product & { brand?: string }).brand ?? null;
  upsert({ scopeType: "product", scopeKey: productId, brand, qa });
  return qa;
}

export async function generateKbForCategory(brand: string, categoryKey: string): Promise<KbQa[]> {
  const state = loadState();
  const needle = categoryKey.toLowerCase();
  const brandProducts = (state.products as (Product & { brand?: string })[])
    .filter((p) => p.brand === brand);
  const inCategory = brandProducts.filter((p) => {
    const haystack = [
      p.sptCategory?.value ?? "",
      p.productType?.value ?? "",
      p.title?.value ?? "",
      ...(p.tags ?? [])
    ].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
  if (!inCategory.length) return [];
  const qa = await generateCategoryKbDraft(categoryKey, inCategory);
  upsert({ scopeType: "category", scopeKey: `${brand}::${categoryKey}`, brand, qa });
  return qa;
}

export async function generateKbForBrand(brand: string): Promise<KbQa[]> {
  const state = loadState();
  const brandProducts = (state.products as (Product & { brand?: string })[])
    .filter((p) => p.brand === brand)
    .slice(0, 20);
  if (!brandProducts.length) return [];
  const qa = await generateOverallKbDraft(brand, brandProducts);
  upsert({ scopeType: "overall", scopeKey: brand, brand, qa });
  return qa;
}

export function listKbDrafts(filter?: { brand?: string; scopeType?: "product" | "category" | "overall" }) {
  ensureTable();
  const db = getDatabase();
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter?.brand) {
    clauses.push("brand = ?");
    params.push(filter.brand);
  }
  if (filter?.scopeType) {
    clauses.push("scope_type = ?");
    params.push(filter.scopeType);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(`SELECT scope_type, scope_key, brand, qa_json, generated_at FROM kb_drafts ${where} ORDER BY generated_at DESC`)
    .all(...params) as Array<{
      scope_type: string;
      scope_key: string;
      brand: string | null;
      qa_json: string;
      generated_at: string;
    }>;
  return rows.map((r) => ({
    scopeType: r.scope_type,
    scopeKey: r.scope_key,
    brand: r.brand,
    qa: JSON.parse(r.qa_json) as KbQa[],
    generatedAt: r.generated_at
  }));
}

export function exportKbAsCsv(filter?: { brand?: string; scopeType?: "product" | "category" | "overall" }): string {
  const drafts = listKbDrafts(filter);
  const lines = ['"scope_type","scope_key","brand","question","answer"'];
  for (const d of drafts) {
    for (const qa of d.qa) {
      const cell = (s: string) => `"${(s ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
      lines.push([cell(d.scopeType), cell(d.scopeKey), cell(d.brand ?? ""), cell(qa.question), cell(qa.answer)].join(","));
    }
  }
  return lines.join("\n");
}
