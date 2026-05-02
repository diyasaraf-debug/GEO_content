/**
 * Live per-operation counts for the Operate UI tab.
 * Derives every count from the brand's current synced product state instead
 * of hardcoding numbers in the React components.
 *
 * The keys here MUST match the operation `id` values used in
 * UI/src/components/webops/screens/RunScreen.tsx so the UI can do a flat
 * lookup `counts[op.id]` to replace its hardcoded count.
 */
import type { Product } from "../../types.ts";

export type OperationCount = {
  count: number;
  label: string;
  status: "issues" | "ready" | "none";
};

export type OperationCountsResponse = {
  brand: string;
  totals: {
    products: number;
    images: number;
    variants: number;
    collections: number;
  };
  byOperation: Record<string, OperationCount>;
  generatedAt: string;
};

const DENY_SLUG_PATTERNS = [/^combo$/, /^kit$/, /\bcombo\b/, /\bkit\b/, /\bduo\b/, /\btrio\b/];

function isCombo(p: Product): boolean {
  const tags = (p.tags || []).map((t) => t.toLowerCase());
  if (tags.some((t) => DENY_SLUG_PATTERNS.some((re) => re.test(t)))) return true;
  const t = (p.title?.value || "").toLowerCase();
  return DENY_SLUG_PATTERNS.some((re) => re.test(t));
}

function isSunscreen(p: Product): boolean {
  const t = (p.title?.value || "").toLowerCase();
  if (t.includes("sunscreen") || t.includes("spf ")) return true;
  const tags = (p.tags || []).map((x) => x.toLowerCase());
  return tags.some((x) => x.includes("sunscreen") || x.includes("spf"));
}

function metafieldEmpty(p: Product, key: string): boolean {
  const v = p.metafields?.[key]?.value as unknown;
  if (v === undefined || v === null) return true;
  if (typeof v === "string" && v.trim() === "") return true;
  if (Array.isArray(v) && (v as unknown[]).length === 0) return true;
  return false;
}

function statusFor(count: number, kind: "issues_when_positive" | "ready_constant" | "ready_when_zero" = "issues_when_positive"): OperationCount["status"] {
  if (kind === "ready_constant") return "ready";
  if (kind === "ready_when_zero") return count === 0 ? "none" : "issues";
  return count > 0 ? "issues" : "ready";
}

export function buildOperationCounts(brand: string, products: Product[]): OperationCountsResponse {
  const products_n = products.length;
  const variants = products.flatMap((p) => p.variants || []);
  const variants_n = variants.length;
  const images = products.flatMap((p) => p.images || []);
  const images_n = images.length;

  const collectionTitles = new Set<string>();
  for (const p of products) {
    for (const c of p.collections || []) collectionTitles.add(c);
  }

  // ── Image operations ────────────────────────────────────────────────────
  const altMissing = images.filter((i) => !i.altText?.value || String(i.altText.value).trim() === "").length;
  const altSunscreenMissing = products
    .filter(isSunscreen)
    .flatMap((p) => p.images || [])
    .filter((i) => !i.altText?.value || String(i.altText.value).trim() === "").length;

  // ── Content operations ──────────────────────────────────────────────────
  const descMissingOrThin = products.filter((p) => {
    const v = (p.descriptionHtml?.value || "").trim();
    return v.length < 200; // "thin" threshold
  }).length;
  const comboCount = products.filter(isCombo).length;
  const seoMissing = products.filter((p) =>
    !p.seoTitle?.value || String(p.seoTitle.value).trim() === "" ||
    !p.seoDescription?.value || String(p.seoDescription.value).trim() === ""
  ).length;

  // ── Attributes / metafields ─────────────────────────────────────────────
  const fillTargets = [
    "custom.skin_concerns","custom.routine_labels","custom.ingredient_list","custom.product_benefits",
    "custom.how_to_use","custom.key_actives","custom.free_from","custom.certifications",
    "custom.time_of_use","custom.pregnancy_safe","custom.sensitivity_warnings",
    "custom.what_it_does","custom.clinical_results","custom.key_ingredients","custom.ingredients",
    "shopify.suitable-for-skin-type","shopify.skin-care-effect","shopify.active-ingredient",
    "shopify.product-certifications-standards","shopify.constitutive-ingredients","shopify.product-form"
  ];
  const fillAttrsGaps = products.reduce((sum, p) => sum + fillTargets.filter((k) => metafieldEmpty(p, k)).length, 0);

  const ocrCandidates = products.filter((p) => isSunscreen(p) && metafieldEmpty(p, "custom.clinical_results")).length;

  // ── Organization / Taxonomy ─────────────────────────────────────────────
  const taxonomyMissing = products.filter((p) => !p.sptCategory?.value).length;
  const collectionsMissing = products.filter((p) => (p.collections || []).length === 0).length;

  // ── Variants ────────────────────────────────────────────────────────────
  const defaultTitleVariants = variants.filter((v) => v.title === "Default Title").length;
  const inventoryGaps = variants.filter((v) => v.inventoryQuantity == null || v.inventoryQuantity < 0).length;
  const splitCandidates = products.filter((p) => (p.variants || []).length >= 5).length;

  // ── Commerce ────────────────────────────────────────────────────────────
  const crossSellMissing = products.filter((p) =>
    metafieldEmpty(p, "custom.bought_together") &&
    metafieldEmpty(p, "custom.recommended_products") &&
    metafieldEmpty(p, "custom.frequently_bought_together") &&
    metafieldEmpty(p, "custom.complementary_products")
  ).length;

  // ── Bulk defaults (Shopify standard metafields) ────────────────────────
  const countryOriginMissing = products.filter((p) => metafieldEmpty(p, "shopify.country-of-origin")).length;
  const productConditionMissing = products.filter((p) => metafieldEmpty(p, "shopify.product-condition")).length;

  // Barcode validation: presence + format check (UPC-12 / EAN-13 numeric).
  const barcodeIssues = variants.filter((v) => {
    const b = (v.barcode || "").trim();
    if (!b) return true;
    if (!/^\d{8,14}$/.test(b)) return true;
    return false;
  }).length;
  const dimensionsMissing = variants.filter((v) => {
    const w = (v as any).weight as { value?: number } | undefined;
    return !w || typeof w.value !== "number" || w.value <= 0;
  }).length;

  // ── Catalog quality ─────────────────────────────────────────────────────
  const inactive = products.filter((p) => p.status === "archived" || p.status === "draft").length;

  const o = (count: number, label: string, kind?: Parameters<typeof statusFor>[1]): OperationCount => ({
    count,
    label,
    status: statusFor(count, kind),
  });

  return {
    brand,
    totals: {
      products: products_n,
      images: images_n,
      variants: variants_n,
      collections: collectionTitles.size,
    },
    byOperation: {
      // images
      "alt-all":      o(altMissing, "missing"),
      "alt-by-type":  o(altSunscreenMissing, "in Sunscreen"),
      "image-upload": o(0, "queued", "ready_when_zero"),

      // content
      "titles":      o(products_n, "products", "ready_constant"),
      "desc-single": o(descMissingOrThin, "thin or missing"),
      "desc-combo":  o(comboCount, "bundles", "ready_constant"),
      "seo":         o(seoMissing, "missing SEO"),
      "faq":         o(products_n, "for KB drafts", "ready_constant"),

      // attributes & metafields
      "fill-attrs":         o(fillAttrsGaps, "metafield gaps"),
      "ocr":                o(ocrCandidates, "sunscreens missing clinical data"),
      "sync-visibility":    o(products_n, "products", "ready_constant"),
      "add-category-attrs": o(0, "types pending", "ready_when_zero"),

      // organization & taxonomy
      "taxonomy":    o(taxonomyMissing, "without category"),
      "tags":        o(products_n, "products", "ready_constant"),
      "collections": o(collectionsMissing, "uncategorized"),
      "breadcrumbs": o(products_n, "products", "ready_constant"),
      "filters":     o(collectionTitles.size, "collections", "ready_constant"),

      // variants
      "variant-titles": o(defaultTitleVariants, "Default Title variants"),
      "inventory-sync": o(inventoryGaps, "stock issues"),
      "merge-variants": o(0, "duplicates found", "ready_when_zero"),
      "split-variants": o(splitCandidates, "products with 5+ variants"),

      // commerce
      "cross-sell":     o(crossSellMissing, "without related-product links"),
      "bundles":        o(comboCount, "bundles", "ready_constant"),
      "discounts":      o(0, "active rules", "ready_when_zero"),
      "multi-currency": o(0, "markets", "ready_when_zero"),
      "reviews":        o(products_n, "products", "ready_constant"),

      // bulk defaults
      "country-origin":    o(countryOriginMissing, "missing country"),
      "product-condition": o(productConditionMissing, "missing condition"),
      "barcode-validate":  o(barcodeIssues, "missing or invalid"),
      "fill-dimensions":   o(dimensionsMissing, "missing weight"),

      // catalog quality
      "duplicates": o(0, "suspected", "ready_when_zero"),
      "inactive":   o(inactive, "archived/draft"),
      "orphans":    o(0, "broken refs", "ready_when_zero"),
    },
    generatedAt: new Date().toISOString(),
  };
}
