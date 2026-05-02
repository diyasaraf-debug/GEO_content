/**
 * Content Templates — server-side store of prompt scaffolds used by AI
 * generators (title, description, SEO, alt). Templates are keyed by
 * (productType, field). Generators look up the active template at runtime
 * and fall back to a hardcoded default if none is set.
 *
 * The "scaffold" is the format hint string injected into Gemini prompts —
 * not the full system prompt. Editing a scaffold lets brand voice change
 * without code deploys.
 */
import { getDatabase } from "../db/database.ts";

export type ContentField =
  | "title"
  | "descriptionHtml"
  | "seoTitle"
  | "seoDescription"
  | "altText";

export type ContentTemplate = {
  id: string;
  productType: string;     // "Sunscreen" | "Serum" | "Combo/Kit" | "default"
  field: ContentField;
  scaffold: string;
  notes: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

let initialized = false;
function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_templates (
      id            TEXT PRIMARY KEY,
      product_type  TEXT NOT NULL,
      field         TEXT NOT NULL,
      scaffold      TEXT NOT NULL,
      notes         TEXT NOT NULL DEFAULT '',
      active        INTEGER NOT NULL DEFAULT 1,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      UNIQUE(product_type, field)
    );
    CREATE INDEX IF NOT EXISTS idx_content_templates_lookup ON content_templates(product_type, field, active);
  `);

  // Seed a baseline set so the UI starts populated. Insert-or-ignore preserves
  // user edits across restarts. These mirror the format hints baked into ai.ts.
  const seed: Array<Omit<ContentTemplate, "id" | "createdAt" | "updatedAt">> = [
    {
      productType: "default",
      field: "title",
      scaffold: "[Brand] [Key Actives] [Product Type] - [Size/Volume], for [Skin Type/Concern]",
      notes: "Default title format. Max 150 chars. No brand fluff like 'Ultimate' or 'Best'.",
      active: true,
    },
    {
      productType: "Sunscreen",
      field: "title",
      scaffold: "[Brand] [Key Actives] Sunscreen SPF [N] PA[+++] - [Size], for [Skin Type]",
      notes: "Sunscreen titles must include SPF rating. PA rating optional.",
      active: true,
    },
    {
      productType: "Serum",
      field: "title",
      scaffold: "[Brand] [Active%] [Active Name] Serum - [Size], for [Skin Concern]",
      notes: "Serums lead with concentration where known.",
      active: true,
    },
    {
      productType: "Combo/Kit",
      field: "title",
      scaffold: "[Brand] [Kit Theme] Combo - [N items], for [Skin Type/Concern]",
      notes: "Combos include item count. Avoid 'set' or 'bundle' alone.",
      active: true,
    },
    {
      productType: "default",
      field: "descriptionHtml",
      scaffold: "Lead paragraph: what + key actives + primary benefit. Bullets: 3-5 benefits. Closing: how to use.",
      notes: "Default description structure. Stick to verifiable claims.",
      active: true,
    },
    {
      productType: "Combo/Kit",
      field: "descriptionHtml",
      scaffold: "[Kit Name] includes: (1) [Item A — role] (2) [Item B — role] ... Combined benefit: ... Best for: ... Save X%",
      notes: "Combos enumerate items + save %.",
      active: true,
    },
    {
      productType: "default",
      field: "seoTitle",
      scaffold: "[Brand] [Product Title] | [Top Benefit Keyword] | India",
      notes: "Max 60 chars. Front-load brand + product, end with locale.",
      active: true,
    },
    {
      productType: "default",
      field: "seoDescription",
      scaffold: "[Product] for [skin type/concern]. [Key actives + concentrations]. [Volume]. Shop online in India.",
      notes: "Max 160 chars. Include local intent ('India', 'shop online').",
      active: true,
    },
    {
      productType: "default",
      field: "altText",
      scaffold: "[Product Title] - [Vendor] [Pack Size]",
      notes: "Max 125 chars. Don't start with 'image of' or 'picture of'.",
      active: true,
    },
  ];

  const now = new Date().toISOString();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO content_templates (id, product_type, field, scaffold, notes, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  for (const t of seed) {
    const id = `tpl_${t.productType.toLowerCase().replace(/[^a-z0-9]+/g, "")}_${t.field}`;
    insert.run(id, t.productType, t.field, t.scaffold, t.notes, t.active ? 1 : 0, now, now);
  }

  initialized = true;
}

type Row = {
  id: string;
  product_type: string;
  field: string;
  scaffold: string;
  notes: string;
  active: number;
  created_at: string;
  updated_at: string;
};

function rowToTemplate(r: Row): ContentTemplate {
  return {
    id: r.id,
    productType: r.product_type,
    field: r.field as ContentField,
    scaffold: r.scaffold,
    notes: r.notes,
    active: r.active === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listTemplates(): ContentTemplate[] {
  ensureTable();
  const db = getDatabase();
  const rows = db.prepare("SELECT * FROM content_templates ORDER BY product_type, field").all() as Row[];
  return rows.map(rowToTemplate);
}

export function getTemplate(id: string): ContentTemplate | null {
  ensureTable();
  const db = getDatabase();
  const row = db.prepare("SELECT * FROM content_templates WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToTemplate(row) : null;
}

/**
 * Lookup priority: (productType + field, active) → (default + field, active) → null.
 * Used by AI generators at run time.
 */
export function resolveTemplate(productType: string | undefined, field: ContentField): ContentTemplate | null {
  ensureTable();
  const db = getDatabase();
  if (productType) {
    const exact = db
      .prepare("SELECT * FROM content_templates WHERE product_type = ? AND field = ? AND active = 1")
      .get(productType, field) as Row | undefined;
    if (exact) return rowToTemplate(exact);
  }
  const fallback = db
    .prepare("SELECT * FROM content_templates WHERE product_type = 'default' AND field = ? AND active = 1")
    .get(field) as Row | undefined;
  return fallback ? rowToTemplate(fallback) : null;
}

function randomId() {
  return `tpl_${Math.random().toString(36).slice(2, 10)}`;
}

export function createTemplate(input: {
  productType: string;
  field: ContentField;
  scaffold: string;
  notes?: string;
  active?: boolean;
}): ContentTemplate {
  ensureTable();
  const db = getDatabase();
  const now = new Date().toISOString();
  const t: ContentTemplate = {
    id: randomId(),
    productType: input.productType.trim(),
    field: input.field,
    scaffold: input.scaffold.trim(),
    notes: (input.notes ?? "").trim(),
    active: input.active ?? true,
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(
    "INSERT INTO content_templates (id, product_type, field, scaffold, notes, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(t.id, t.productType, t.field, t.scaffold, t.notes, t.active ? 1 : 0, t.createdAt, t.updatedAt);
  return t;
}

export function updateTemplate(id: string, patch: Partial<{
  productType: string;
  field: ContentField;
  scaffold: string;
  notes: string;
  active: boolean;
}>): ContentTemplate | null {
  ensureTable();
  const existing = getTemplate(id);
  if (!existing) return null;
  const next: ContentTemplate = {
    ...existing,
    productType: patch.productType !== undefined ? patch.productType.trim() : existing.productType,
    field: patch.field !== undefined ? patch.field : existing.field,
    scaffold: patch.scaffold !== undefined ? patch.scaffold.trim() : existing.scaffold,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    active: patch.active !== undefined ? patch.active : existing.active,
    updatedAt: new Date().toISOString(),
  };
  const db = getDatabase();
  db.prepare(
    "UPDATE content_templates SET product_type = ?, field = ?, scaffold = ?, notes = ?, active = ?, updated_at = ? WHERE id = ?"
  ).run(next.productType, next.field, next.scaffold, next.notes, next.active ? 1 : 0, next.updatedAt, next.id);
  return next;
}

export function deleteTemplate(id: string): boolean {
  ensureTable();
  const db = getDatabase();
  const result = db.prepare("DELETE FROM content_templates WHERE id = ?").run(id);
  return result.changes > 0;
}
