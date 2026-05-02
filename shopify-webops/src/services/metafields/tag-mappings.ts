/**
 * Tag Mappings — server-side store of tag-prefix → metafield rules.
 * Used during attribute sync to translate Shopify tags into structured
 * metafield values (e.g., `skin_type:oily` → `custom.skin_concerns: Oily Skin`).
 */
import { getDatabase } from "../db/database.ts";

export type TagMapping = {
  id: string;
  tagPrefix: string;
  targetField: string;
  example: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

let initialized = false;
function ensureTable() {
  if (initialized) return;
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_mappings (
      id           TEXT PRIMARY KEY,
      tag_prefix   TEXT NOT NULL,
      target_field TEXT NOT NULL,
      example      TEXT NOT NULL,
      active       INTEGER NOT NULL DEFAULT 1,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tag_mappings_active ON tag_mappings(active);
  `);

  // Seed with the 8 reference mappings on first init so existing UI muscle-
  // memory still works. Insert-or-ignore so we don't overwrite user edits.
  const seed: Array<Omit<TagMapping, "createdAt" | "updatedAt">> = [
    { id: "m1", tagPrefix: "skin_type:",   targetField: "custom.skin_concerns",   example: "skin_type:oily → Oily Skin",         active: true  },
    { id: "m2", tagPrefix: "spf:",         targetField: "custom.spf_value",        example: "spf:50 → SPF 50",                    active: true  },
    { id: "m3", tagPrefix: "ingredient:",  targetField: "custom.key_ingredients",  example: "ingredient:niacinamide → Niacinamide", active: true },
    { id: "m4", tagPrefix: "concern:",     targetField: "custom.skin_concerns",    example: "concern:acne → Acne",                active: true  },
    { id: "m5", tagPrefix: "free_from:",   targetField: "custom.free_from",        example: "free_from:paraben → Paraben-free",   active: true  },
    { id: "m6", tagPrefix: "size:",        targetField: "variants.option",         example: "size:50ml → 50 ml",                  active: false },
    { id: "m7", tagPrefix: "pack_of:",     targetField: "custom.bundle_components",example: "pack_of:3 → Bundle of 3",            active: false },
    { id: "m8", tagPrefix: "collection:",  targetField: "shopify.collection",      example: "collection:sunscreen → Sunscreen",   active: true  },
  ];

  const now = new Date().toISOString();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO tag_mappings (id, tag_prefix, target_field, example, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  for (const m of seed) {
    insert.run(m.id, m.tagPrefix, m.targetField, m.example, m.active ? 1 : 0, now, now);
  }

  initialized = true;
}

type Row = {
  id: string;
  tag_prefix: string;
  target_field: string;
  example: string;
  active: number;
  created_at: string;
  updated_at: string;
};

function rowToMapping(r: Row): TagMapping {
  return {
    id: r.id,
    tagPrefix: r.tag_prefix,
    targetField: r.target_field,
    example: r.example,
    active: r.active === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listTagMappings(filter?: { activeOnly?: boolean }): TagMapping[] {
  ensureTable();
  const db = getDatabase();
  const where = filter?.activeOnly ? "WHERE active = 1" : "";
  const rows = db.prepare(`SELECT * FROM tag_mappings ${where} ORDER BY tag_prefix`).all() as Row[];
  return rows.map(rowToMapping);
}

export function getTagMapping(id: string): TagMapping | null {
  ensureTable();
  const db = getDatabase();
  const row = db.prepare("SELECT * FROM tag_mappings WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToMapping(row) : null;
}

function randomId() {
  return `tm_${Math.random().toString(36).slice(2, 10)}`;
}

export function createTagMapping(input: {
  tagPrefix: string;
  targetField: string;
  example?: string;
  active?: boolean;
}): TagMapping {
  ensureTable();
  const db = getDatabase();
  const now = new Date().toISOString();
  const mapping: TagMapping = {
    id: randomId(),
    tagPrefix: input.tagPrefix.trim(),
    targetField: input.targetField.trim(),
    example: (input.example ?? "").trim(),
    active: input.active ?? true,
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(
    "INSERT INTO tag_mappings (id, tag_prefix, target_field, example, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(
    mapping.id, mapping.tagPrefix, mapping.targetField, mapping.example,
    mapping.active ? 1 : 0, mapping.createdAt, mapping.updatedAt
  );
  return mapping;
}

export function updateTagMapping(id: string, patch: Partial<{
  tagPrefix: string;
  targetField: string;
  example: string;
  active: boolean;
}>): TagMapping | null {
  ensureTable();
  const existing = getTagMapping(id);
  if (!existing) return null;
  const next: TagMapping = {
    ...existing,
    tagPrefix: patch.tagPrefix !== undefined ? patch.tagPrefix.trim() : existing.tagPrefix,
    targetField: patch.targetField !== undefined ? patch.targetField.trim() : existing.targetField,
    example: patch.example !== undefined ? patch.example.trim() : existing.example,
    active: patch.active !== undefined ? patch.active : existing.active,
    updatedAt: new Date().toISOString(),
  };
  const db = getDatabase();
  db.prepare(
    "UPDATE tag_mappings SET tag_prefix = ?, target_field = ?, example = ?, active = ?, updated_at = ? WHERE id = ?"
  ).run(
    next.tagPrefix, next.targetField, next.example,
    next.active ? 1 : 0, next.updatedAt, next.id
  );
  return next;
}

export function deleteTagMapping(id: string): boolean {
  ensureTable();
  const db = getDatabase();
  const result = db.prepare("DELETE FROM tag_mappings WHERE id = ?").run(id);
  return result.changes > 0;
}

/**
 * Apply active mappings to a list of tags. Returns the metafield assignments
 * each tag implies. Used by attribute-sync workflows.
 */
export function applyTagMappings(tags: string[]): Array<{
  tag: string;
  mappingId: string;
  targetField: string;
  value: string;
}> {
  const mappings = listTagMappings({ activeOnly: true });
  const out: Array<{ tag: string; mappingId: string; targetField: string; value: string }> = [];
  for (const tag of tags) {
    for (const m of mappings) {
      if (tag.startsWith(m.tagPrefix)) {
        out.push({
          tag,
          mappingId: m.id,
          targetField: m.targetField,
          value: tag.slice(m.tagPrefix.length).trim(),
        });
      }
    }
  }
  return out;
}
