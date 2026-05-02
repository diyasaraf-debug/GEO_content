import { loadState } from "../runtime/state.ts";
import { metafieldRegistry } from "../../config/metafields.ts";
import { listUserMetafields } from "./user-metafields.ts";
import type { FillMethod, MetafieldDefinition, Product } from "../../types.ts";

export type MetafieldRegistryRow = MetafieldDefinition & {
  fillRate: { filled: number; total: number; percent: number };
  usedIn: string[]; // distinct productType values where this key is filled
  stability: "one-time" | "periodic";
};

export type MetafieldRegistryResponse = {
  brand: string;
  rows: MetafieldRegistryRow[];
  generatedAt: string;
};

const PERIODIC_KEYS = new Set([
  "skin_concerns",
  "key_ingredients",
  "suitable-for-skin-type",
  "what_it_does",
  "routine_labels"
]);

function selectProducts(brand?: string): Product[] {
  const all = loadState().products;
  return brand ? all.filter((p) => p.brand === brand) : all;
}

function computeFillRate(def: MetafieldDefinition, products: Product[]) {
  if (def.owner !== "product") {
    // Image / variant / page metafields aren't tracked per-key in product.metafields.
    return { filled: 0, total: 0, percent: 0, types: new Set<string>() };
  }
  const key = `${def.namespace}.${def.key}`;
  const filled: Product[] = [];
  for (const product of products) {
    if (product.metafields[key]?.value !== undefined && product.metafields[key]?.value !== "") {
      filled.push(product);
    }
  }
  const types = new Set<string>();
  for (const p of filled) {
    const t = p.productType?.value ?? "Unknown";
    types.add(t);
  }
  return {
    filled: filled.length,
    total: products.length,
    percent: products.length === 0 ? 0 : Math.round((filled.length / products.length) * 100),
    types
  };
}

export function buildMetafieldRegistryView(brand?: string): MetafieldRegistryResponse {
  const products = selectProducts(brand);

  // Union the canonical hardcoded registry with user-created definitions.
  // De-dupe by (namespace, key, owner) — hardcoded entries win on conflict
  // since they carry the richer in-code metadata.
  const userDefs = listUserMetafields();
  const seen = new Set(metafieldRegistry.map((d) => `${d.namespace}.${d.key}.${d.owner}`));
  const merged: MetafieldDefinition[] = [
    ...metafieldRegistry,
    ...userDefs.filter((d) => !seen.has(`${d.namespace}.${d.key}.${d.owner}`)),
  ];

  const rows: MetafieldRegistryRow[] = merged.map((def) => {
    const fr = computeFillRate(def, products);
    return {
      ...def,
      fillRate: { filled: fr.filled, total: fr.total, percent: fr.percent },
      usedIn: [...fr.types].sort(),
      stability: PERIODIC_KEYS.has(def.key) ? "periodic" : "one-time"
    };
  });

  return {
    brand: brand ?? "all",
    rows,
    generatedAt: new Date().toISOString()
  };
}

export type { FillMethod };
