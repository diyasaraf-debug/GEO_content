/**
 * Detects metafield gaps from product data and proposes new metafield slots.
 * Two heuristics in v1:
 *   1. **Tag-prefix gap** — products carry tags like `spf:50`, `texture:gel`,
 *      `shade:01` that don't have a corresponding metafield. If a prefix
 *      appears on enough products and isn't already wired up by a tag mapping
 *      or covered by an existing registry entry, suggest creating it.
 *   2. **Type-correlated gap** — within a product type, find tag prefixes
 *      that appear on most products of that type (e.g. ≥40% of Sunscreens
 *      have an `spf:` tag). Suggest the metafield as type-specific.
 *
 * The output is purely advisory; B1 (manual create) accepts a one-click flow.
 */
import { loadState } from "../runtime/state.ts";
import { metafieldRegistry } from "../../config/metafields.ts";
import { listUserMetafields } from "./user-metafields.ts";
import { listTagMappings } from "./tag-mappings.ts";
import type { Product } from "../../types.ts";

export type SuggestedAttribute = {
  id: string;
  reason: "tag_prefix_gap" | "type_correlated_gap";
  proposedNamespace: "custom";
  proposedKey: string;
  proposedLabel: string;
  proposedType: string;
  proposedFillMethod: "ai" | "manual";
  productType?: string;
  evidence: {
    sampleTags: string[];
    productCount: number;
    totalProducts: number;
    coveragePercent: number;
  };
  message: string;
};

const MIN_PRODUCT_COUNT = 5;
const MIN_TYPE_COVERAGE = 0.40; // 40% of products in a type

function selectProducts(brand?: string): Product[] {
  const all = loadState().products;
  return brand ? all.filter((p) => p.brand === brand) : all;
}

function snakeize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
}

function titleCase(s: string): string {
  return s.split(/[_-]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function tagPrefixOf(tag: string): string | null {
  const idx = tag.indexOf(":");
  if (idx <= 0 || idx === tag.length - 1) return null;
  return tag.slice(0, idx + 1); // include the trailing colon for stability
}

function existingPrefixSet(): Set<string> {
  const tagMappings = listTagMappings();
  return new Set(tagMappings.map((m) => m.tagPrefix));
}

function existingMetafieldKeys(): Set<string> {
  const builtin = new Set(metafieldRegistry.map((d) => `${d.namespace}.${d.key}`));
  for (const u of listUserMetafields()) builtin.add(`${u.namespace}.${u.key}`);
  return builtin;
}

/**
 * Heuristic to pick a Shopify field type from sample values:
 *   - all numeric-only digits → number_integer
 *   - all matching simple decimal pattern → number_decimal
 *   - small distinct set (≤8 unique values) → list.single_line_text_field
 *   - otherwise → single_line_text_field
 */
function inferType(values: string[]): string {
  const distinct = new Set(values);
  if (distinct.size === 0) return "single_line_text_field";
  const all = [...distinct];
  if (all.every((v) => /^\d+$/.test(v))) return "number_integer";
  if (all.every((v) => /^\d+(\.\d+)?$/.test(v))) return "number_decimal";
  if (distinct.size <= 8 && all.every((v) => v.length < 30)) return "list.single_line_text_field";
  return "single_line_text_field";
}

export function detectMetafieldSuggestions(brand?: string): SuggestedAttribute[] {
  const products = selectProducts(brand);
  if (products.length === 0) return [];

  const knownPrefixes = existingPrefixSet();
  const knownMetafields = existingMetafieldKeys();

  // 1) Global tag-prefix gap
  const prefixCounts = new Map<string, { count: number; values: string[]; types: Set<string> }>();
  for (const product of products) {
    const seen = new Set<string>();
    for (const tag of product.tags ?? []) {
      const prefix = tagPrefixOf(tag);
      if (!prefix) continue;
      if (knownPrefixes.has(prefix)) continue;
      const candidateKey = `custom.${snakeize(prefix.slice(0, -1))}`;
      if (knownMetafields.has(candidateKey)) continue;
      if (seen.has(prefix)) continue;
      seen.add(prefix);
      const entry = prefixCounts.get(prefix) ?? { count: 0, values: [], types: new Set<string>() };
      entry.count += 1;
      const value = tag.slice(prefix.length).trim();
      if (value && entry.values.length < 8) entry.values.push(value);
      const t = product.productType?.value;
      if (t) entry.types.add(t);
      prefixCounts.set(prefix, entry);
    }
  }

  const suggestions: SuggestedAttribute[] = [];
  const totalProducts = products.length;

  for (const [prefix, info] of prefixCounts.entries()) {
    if (info.count < MIN_PRODUCT_COUNT) continue;
    const cleanKey = snakeize(prefix.slice(0, -1));
    suggestions.push({
      id: `sug_prefix_${cleanKey}`,
      reason: "tag_prefix_gap",
      proposedNamespace: "custom",
      proposedKey: cleanKey,
      proposedLabel: titleCase(cleanKey),
      proposedType: inferType(info.values),
      proposedFillMethod: "ai",
      evidence: {
        sampleTags: info.values.slice(0, 5).map((v) => `${prefix}${v}`),
        productCount: info.count,
        totalProducts,
        coveragePercent: Math.round((info.count / totalProducts) * 100),
      },
      message: `${info.count} products carry "${prefix}" tags but no matching metafield exists.`,
    });
  }

  // 2) Type-correlated gap
  const byType = new Map<string, Product[]>();
  for (const p of products) {
    const t = p.productType?.value;
    if (!t) continue;
    const list = byType.get(t) ?? [];
    list.push(p);
    byType.set(t, list);
  }

  for (const [productType, group] of byType.entries()) {
    if (group.length < MIN_PRODUCT_COUNT) continue;
    const localPrefixes = new Map<string, { count: number; values: string[] }>();
    for (const product of group) {
      const seen = new Set<string>();
      for (const tag of product.tags ?? []) {
        const prefix = tagPrefixOf(tag);
        if (!prefix) continue;
        if (knownPrefixes.has(prefix)) continue;
        const candidateKey = `custom.${snakeize(prefix.slice(0, -1))}`;
        if (knownMetafields.has(candidateKey)) continue;
        if (seen.has(prefix)) continue;
        seen.add(prefix);
        const entry = localPrefixes.get(prefix) ?? { count: 0, values: [] };
        entry.count += 1;
        const value = tag.slice(prefix.length).trim();
        if (value && entry.values.length < 8) entry.values.push(value);
        localPrefixes.set(prefix, entry);
      }
    }
    for (const [prefix, info] of localPrefixes.entries()) {
      const coverage = info.count / group.length;
      if (coverage < MIN_TYPE_COVERAGE) continue;
      const cleanKey = snakeize(prefix.slice(0, -1));
      const id = `sug_type_${snakeize(productType)}_${cleanKey}`;
      // Skip if we already proposed this prefix at the global level.
      if (suggestions.some((s) => s.id === `sug_prefix_${cleanKey}`)) continue;
      suggestions.push({
        id,
        reason: "type_correlated_gap",
        proposedNamespace: "custom",
        proposedKey: cleanKey,
        proposedLabel: titleCase(cleanKey),
        proposedType: inferType(info.values),
        proposedFillMethod: "ai",
        productType,
        evidence: {
          sampleTags: info.values.slice(0, 5).map((v) => `${prefix}${v}`),
          productCount: info.count,
          totalProducts: group.length,
          coveragePercent: Math.round(coverage * 100),
        },
        message: `${info.count}/${group.length} ${productType} products carry "${prefix}" tags — strong signal for a per-type metafield.`,
      });
    }
  }

  // Highest-coverage suggestions first
  suggestions.sort((a, b) => b.evidence.coveragePercent - a.evidence.coveragePercent);
  return suggestions;
}
