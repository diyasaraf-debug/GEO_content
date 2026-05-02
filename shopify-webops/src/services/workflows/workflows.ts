import {
  CUSTOM_METAFIELD_FILL_KEYS,
  generateComboDescriptionDraft,
  generateCustomMetafieldValue,
  generateDescriptionDraft,
  generateImageAltDraft,
  generateSeoTitleDraft,
  generateSeoDescriptionDraft
} from "../ai/ai.ts";
import { createManagedValue } from "../shared/provenance.ts";
import { suggestCategory, suggestClinicalExtraction, suggestTitleRewrite } from "../approvals/risk.ts";
import type { Product, SuggestedChange, WorkflowResult, WorkflowTrigger } from "../../types.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSuggestion(
  product: Product,
  field: string,
  proposedValue: unknown,
  opts: {
    currentValue?: unknown;
    riskClass: SuggestedChange["riskClass"];
    confidence: number;
    reviewRequirement: SuggestedChange["reviewRequirement"];
    rationale: string;
    sourceType?: SuggestedChange["provenance"]["sourceType"];
    modelVersion?: string;
    promptVersion?: string;
    entityType?: SuggestedChange["entityType"];
  }
): SuggestedChange {
  return {
    entityType: opts.entityType ?? "product",
    entityId: product.id,
    field,
    currentValue: opts.currentValue ?? null,
    proposedValue,
    riskClass: opts.riskClass,
    confidence: opts.confidence,
    reviewRequirement: opts.reviewRequirement,
    rationale: opts.rationale,
    provenance: {
      sourceType: opts.sourceType ?? "ai_inference",
      sourceObjectId: product.id,
      modelVersion: opts.modelVersion,
      promptVersion: opts.promptVersion,
      confidence: opts.confidence,
      generatedAt: new Date().toISOString()
    }
  };
}

// ---------------------------------------------------------------------------
// §4 Standard metafield + variant weight audit
// ---------------------------------------------------------------------------

/**
 * Scans a product for missing standard metadata fields that cannot be AI-guessed
 * and surfaces them as pre-apply approval suggestions. The reviewer fills the
 * value in the UI; the approved suggestion then routes through the existing
 * apply path (metafieldsSet / productVariantsBulkUpdate / inventoryItemUpdate).
 */
type StandardAuditIssue = {
  entityType: "product" | "variant";
  field: string;
  proposed: unknown;
  rationale: string;
  riskClass: SuggestedChange["riskClass"];
  confidence: number;
};

function auditStandardMetafields(product: Product): StandardAuditIssue[] {
  const issues: StandardAuditIssue[] = [];

  // Weight per variant — Shopify stores on InventoryItem.measurement.weight.
  // Domain type maps it in the variant sync, but some products ship without weight.
  for (const variant of product.variants ?? []) {
    const w = (variant as any).weight ?? null;
    const hasWeight = w && typeof w === "object" && typeof w.value === "number" && w.value > 0;
    if (!hasWeight) {
      issues.push({
        entityType: "variant",
        field: `variant:${variant.id}:weight`,
        proposed: null,
        rationale: `Variant "${variant.title}" is missing a weight. Required for accurate shipping calculation. Reviewer fills in grams.`,
        riskClass: "operational",
        confidence: 100
      });
    }
    const hasBarcode = variant.barcode && String(variant.barcode).trim().length > 0;
    if (!hasBarcode) {
      issues.push({
        entityType: "variant",
        field: `variant:${variant.id}:barcode`,
        proposed: null,
        rationale: `Variant "${variant.title}" has no barcode (UPC/EAN/GTIN). Required for marketplace/Catalog integrations.`,
        riskClass: "business",
        confidence: 95
      });
    }
  }

  // Product-level standard metafields that are SHOPIFY-provided and non-AI-guessable.
  const standardProductKeys: Array<{ key: string; label: string; risk: SuggestedChange["riskClass"] }> = [
    { key: "shopify.country-of-origin", label: "country of origin", risk: "operational" },
    { key: "shopify.harmonized-system-code", label: "Harmonized System (HS) code for customs", risk: "operational" },
    { key: "shopify.product-condition", label: "product condition (new/used/refurbished)", risk: "business" }
  ];
  for (const spec of standardProductKeys) {
    const existing = product.metafields?.[spec.key]?.value;
    const hasValue = existing !== undefined && existing !== null && String(existing).trim() !== "";
    if (hasValue) continue;
    issues.push({
      entityType: "product",
      field: spec.key,
      proposed: null,
      rationale: `Missing ${spec.label}. Required by Shopify Standard Product Metafields; not AI-inferable — reviewer fills.`,
      riskClass: spec.risk,
      confidence: 100
    });
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Variant title rewrite (Default Title → descriptive)
// ---------------------------------------------------------------------------

/**
 * Rule-based extraction of size/pack hints from a product title to propose a
 * descriptive replacement for "Default Title" variants. Deterministic — no
 * Gemini call. Falls back to "Standard" with low confidence so the reviewer
 * is forced to override.
 */
function deriveVariantTitleProposal(productTitle: string): {
  proposed: string;
  confidence: number;
  signals: string[];
} {
  const signals: string[] = [];
  // size: "30 ml", "50g", "100 ML", "1 L", "200 oz" — units commonly used by skincare
  const sizeMatch = productTitle.match(/(\d+(?:\.\d+)?)\s*(ml|g|kg|l|oz|fl\s*oz|pcs|count)\b/i);
  // pack: "Pack of 2", "(Pack of 3)"
  const packMatch = productTitle.match(/Pack\s+of\s+(\d+)/i);

  let proposed = "";
  if (sizeMatch) {
    const num = sizeMatch[1];
    const unit = sizeMatch[2].toLowerCase().replace(/\s+/g, " ");
    proposed = `${num} ${unit}`;
    signals.push("size");
  }
  if (packMatch) {
    const piece = `Pack of ${packMatch[1]}`;
    proposed = proposed ? `${proposed} (${piece})` : piece;
    signals.push("pack");
  }

  if (proposed) {
    const confidence = signals.includes("size") && signals.includes("pack") ? 92
                     : signals.includes("size") ? 88
                     : 75;
    return { proposed, confidence, signals };
  }

  return { proposed: "Standard", confidence: 60, signals: [] };
}

function suggestVariantTitleRewrites(product: Product): SuggestedChange[] {
  const productTitle = product.title?.value ?? "";
  const out: SuggestedChange[] = [];
  for (const variant of product.variants ?? []) {
    if (variant.title !== "Default Title") continue;
    const { proposed, confidence, signals } = deriveVariantTitleProposal(productTitle);
    out.push({
      entityType: "variant",
      entityId: product.id,
      field: `variant:${variant.id}:title`,
      currentValue: variant.title,
      proposedValue: proposed,
      riskClass: "business",
      confidence,
      reviewRequirement: "pre_apply_approval",
      rationale: signals.length
        ? `Variant title rewrite from product title (signals: ${signals.join("+")}). "Default Title" hurts agentic discovery.`
        : `Variant title rewrite — no size/pack signal in product title; reviewer should set a descriptive value.`,
      provenance: {
        sourceType: "default_value",
        sourceObjectId: product.id,
        promptVersion: "variant-title-rewrite-v1",
        confidence,
        generatedAt: new Date().toISOString()
      }
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cross-sell / related products (similarity-scored)
// ---------------------------------------------------------------------------

const CROSS_SELL_FIELD = "custom.related_products";
const CROSS_SELL_MAX = 4;

function similarityScore(a: Product, b: Product): number {
  if (a.id === b.id) return -Infinity;
  let s = 0;
  if ((a.productType?.value ?? "") && a.productType?.value === b.productType?.value) s += 5;
  if ((a.sptCategory?.value ?? "") && a.sptCategory?.value === b.sptCategory?.value) s += 3;
  if (a.vendor && a.vendor === b.vendor) s += 2;
  const aTags = new Set((a.tags ?? []).map((t) => t.toLowerCase()));
  for (const t of b.tags ?? []) {
    if (aTags.has(t.toLowerCase())) s += 1;
  }
  return s;
}

function suggestRelatedProducts(
  product: Product,
  allProducts: Product[]
): SuggestedChange | null {
  const existing = product.metafields?.[CROSS_SELL_FIELD]?.value;
  const hasExisting =
    existing !== undefined && existing !== null
    && !(typeof existing === "string" && existing.trim() === "")
    && !(Array.isArray(existing) && (existing as unknown[]).length === 0);
  if (hasExisting) return null;

  const scored = allProducts
    .map((p) => ({ p, score: similarityScore(product, p) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, CROSS_SELL_MAX);

  if (scored.length === 0) return null;

  const proposedValue = scored.map((x) => x.p.id);
  const meanScore = scored.reduce((sum, x) => sum + x.score, 0) / scored.length;
  const confidence = meanScore >= 6 ? 80 : meanScore >= 3 ? 65 : 55;

  return makeSuggestion(product, CROSS_SELL_FIELD, proposedValue, {
    riskClass: "business",
    confidence,
    reviewRequirement: "pre_apply_approval",
    rationale: `Top ${scored.length} related products by attribute similarity (productType +5, sptCategory +3, vendor +2, shared tags +1 each). Reviewer should sanity-check before publishing.`,
    sourceType: "default_value",
    promptVersion: "related-products-v1"
  });
}

// ---------------------------------------------------------------------------
// External PDP URL
// ---------------------------------------------------------------------------

function suggestExternalPdpUrl(product: Product): SuggestedChange | null {
  if (product.metafields["custom.external_pdp_url"]?.value) return null;

  return makeSuggestion(product, "custom.external_pdp_url", `/products/${product.handle}`, {
    riskClass: "low",
    confidence: 95,
    reviewRequirement: "pre_apply_approval",
    rationale:
      "External PDP URL is required for Shopify Agentic Storefronts (Agentic Plan). Derived from the product handle.",
    sourceType: "default_value",
    promptVersion: "external-pdp-url-v1"
  });
}

// ---------------------------------------------------------------------------
// Combined Listings / Size Merge (Item 4)
// ---------------------------------------------------------------------------

function suggestCombinedListing(product: Product): SuggestedChange | null {
  if (!product.tags.includes("combo") && !product.tags.includes("kit")) return null;

  return makeSuggestion(
    product,
    "combined_listing",
    {
      recommendationType: "combined_listing",
      requiredAction:
        "Create a Combined Listing in Shopify admin to group this combo/kit under a single parent listing. Prevents AI agents treating each component as a separate product.",
      shopifyDocRef: "https://help.shopify.com/en/manual/products/combined-listings"
    },
    {
      entityType: "catalog",
      riskClass: "business",
      confidence: 82,
      reviewRequirement: "pre_apply_approval",
      rationale:
        "Combo/kit product detected. Shopify Catalog (Agentic) requires variants consolidated under a single Combined Listing — fragmented combos appear as separate products to AI agents.",
      sourceType: "default_value",
      promptVersion: "combined-listing-v1"
    }
  );
}

function suggestSizeMerge(product: Product): SuggestedChange | null {
  if (!product.tags.includes("size-fragmented")) return null;

  return makeSuggestion(
    product,
    "size_merge",
    {
      recommendationType: "size_merge",
      requiredAction:
        "Merge size-fragmented listings into a single product with size variants. Each standalone size page causes AI agents to present them as separate products.",
      shopifyDocRef: "https://help.shopify.com/en/manual/products/variants"
    },
    {
      entityType: "catalog",
      riskClass: "business",
      confidence: 78,
      reviewRequirement: "pre_apply_approval",
      rationale:
        "Size-fragmented listing detected. AI agents treat each size as a distinct product, diluting relevance scores and creating duplicate results in agentic discovery.",
      sourceType: "default_value",
      promptVersion: "size-merge-v1"
    }
  );
}

// ---------------------------------------------------------------------------
// Main workflow runner
// ---------------------------------------------------------------------------

export async function runWorkflow(
  trigger: WorkflowTrigger,
  product: Product,
  context?: { allProducts?: Product[] },
  options?: { imageId?: string; forceRegenerateAlt?: boolean }
): Promise<WorkflowResult> {
  // Operator-controllable on/off — when a workflow is disabled, it returns
  // an empty result instead of generating changes. UI runs and webhook
  // handlers honor this gate.
  const { isWorkflowEnabled } = await import("./workflow-state.ts");
  if (!isWorkflowEnabled(trigger)) {
    return {
      workflowKey: `${trigger}:disabled`,
      trigger,
      changes: [],
      issues: [`Workflow "${trigger}" is disabled in config.`],
    };
  }

  const changes: SuggestedChange[] = [];
  const issues: string[] = [];

  // -------------------------------------------------------------------------
  // product_created / product_updated
  // -------------------------------------------------------------------------
  if (trigger === "product_created" || trigger === "product_updated") {
    changes.push(await suggestTitleRewrite(product));
    const productBrand = (product as Product & { brand?: string }).brand ?? "";
    const categorySuggestion = await suggestCategory(product, productBrand);
    if (categorySuggestion) changes.push(categorySuggestion);

    if (!product.seoTitle?.value) {
      const seoTitle = await generateSeoTitleDraft(product);
      changes.push(
        makeSuggestion(product, "seoTitle", seoTitle.text, {
          riskClass: "business",
          confidence: seoTitle.confidence,
          reviewRequirement: "pre_apply_approval",
          rationale: "SEO title generated to improve search click-through rate.",
          modelVersion: seoTitle.model,
          promptVersion: "seo-title-v1"
        })
      );
    }

    if (!product.seoDescription?.value) {
      const seoDesc = await generateSeoDescriptionDraft(product);
      changes.push(
        makeSuggestion(product, "seoDescription", seoDesc.text, {
          riskClass: "business",
          confidence: seoDesc.confidence,
          reviewRequirement: "pre_apply_approval",
          rationale: "Meta description generated to improve search snippet quality.",
          modelVersion: seoDesc.model,
          promptVersion: "seo-description-v1"
        })
      );
    }

    if (!product.descriptionHtml?.value) {
      // Combo/kit products use a different prompt template (routine-step
      // format with component list). Detected via tags or title cues.
      const isCombo = (product.tags ?? []).some((t) => /combo|kit|duo|trio|set/i.test(t))
        || /\b(combo|kit|duo|trio|set)\b/i.test(product.title?.value ?? "");
      const descriptionDraft = isCombo
        ? await generateComboDescriptionDraft(product)
        : await generateDescriptionDraft(product);
      changes.push(
        makeSuggestion(product, "descriptionHtml", descriptionDraft.text, {
          riskClass: "business",
          confidence: descriptionDraft.confidence,
          reviewRequirement: "pre_apply_approval",
          rationale: isCombo
            ? "Draft combo/kit description generated for missing PDP copy."
            : "Draft description generated for missing PDP copy.",
          modelVersion: descriptionDraft.model,
          promptVersion: isCombo ? "combo-description-v1" : "product-description-v1"
        })
      );
    }

    // Suggest external PDP URL if missing (required for Agentic Storefronts)
    const pdpUrlSuggestion = suggestExternalPdpUrl(product);
    if (pdpUrlSuggestion) changes.push(pdpUrlSuggestion);

    // Variant title rewrites for any "Default Title" variants on this product.
    changes.push(...suggestVariantTitleRewrites(product));

    // Cross-sell suggestion (similarity-scored related products) — needs the
    // full product list so we pass it via context from the run loop.
    if (context?.allProducts && context.allProducts.length > 1) {
      const cross = suggestRelatedProducts(product, context.allProducts);
      if (cross) changes.push(cross);
    }

    // §4 Standard metafields + variant weight audit. Surfaces data gaps as
    // human-review suggestions (these are factual fields we refuse to AI-guess:
    // weight, barcode, HS code, country of origin, product condition). The
    // review UI presents them with pre-filled defaults the operator confirms
    // or edits.
    const standardAudit = auditStandardMetafields(product);
    for (const issue of standardAudit) {
      changes.push(
        makeSuggestion(product, issue.field, issue.proposed, {
          riskClass: issue.riskClass,
          confidence: issue.confidence,
          reviewRequirement: "pre_apply_approval",
          rationale: issue.rationale,
          promptVersion: "standard-metafield-audit-v1",
          entityType: issue.entityType as SuggestedChange["entityType"]
        })
      );
    }

    // §5 Fill-existing custom metafields: for every known target key, if the
    // product's current value is empty, generate a value suggestion using the
    // key-specific prompt hint. Returns null (no suggestion enqueued) when the
    // model can't confidently infer a value (UNKNOWN) — avoids empty noise.
    for (const key of CUSTOM_METAFIELD_FILL_KEYS) {
      const existing = product.metafields?.[key]?.value;
      const hasValue =
        existing !== undefined && existing !== null &&
        !(typeof existing === "string" && existing.trim() === "") &&
        !(Array.isArray(existing) && (existing as unknown[]).length === 0);
      if (hasValue) continue;

      const draft = await generateCustomMetafieldValue(product, key);
      if (!draft) continue;

      changes.push(
        makeSuggestion(product, key, draft.text, {
          riskClass: "business",
          confidence: draft.confidence,
          reviewRequirement: "pre_apply_approval",
          rationale: `Custom metafield fill: ${key} generated from product context.`,
          modelVersion: draft.model,
          promptVersion: "metafield-fill-v1"
        })
      );
    }
  }

  // -------------------------------------------------------------------------
  // image_uploaded / nightly_audit
  // -------------------------------------------------------------------------
  if (trigger === "image_uploaded" || trigger === "nightly_audit") {
    const images = options?.imageId
      ? product.images.filter((image) => image.id === options.imageId)
      : product.images;

    if (options?.imageId && images.length === 0) {
      issues.push(`Image ${options.imageId} not found on product ${product.id}.`);
    }

    for (const image of images) {
      if (!options?.forceRegenerateAlt && image.altText?.value) continue;

      const altDraft = await generateImageAltDraft(product, image);
      changes.push({
        entityType: "image",
        entityId: image.id,
        field: "altText",
        currentValue: image.altText?.value ?? null,
        proposedValue: altDraft.text,
        riskClass: "low",
        confidence: altDraft.confidence,
        reviewRequirement: "auto_apply",
        rationale: options?.forceRegenerateAlt && image.altText?.value
          ? "Regenerated alt text for image accessibility and SEO."
          : "Generated alt text for image accessibility and SEO.",
        provenance: {
          sourceType: "ai_inference",
          sourceObjectId: image.id,
          modelVersion: altDraft.model,
          promptVersion: "alt-text-v1",
          confidence: altDraft.confidence,
          generatedAt: new Date().toISOString()
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // nightly_audit
  // -------------------------------------------------------------------------
  if (trigger === "nightly_audit") {
    if (product.variants.some((variant) => variant.title === "Default Title")) {
      issues.push(`Product ${product.id} still has Default Title variants.`);
    }

    // OCR clinical extraction runs whenever the product has at least one image
    // and no extracted-claims metafield yet. The reviewer always holds it for
    // compliance gating (riskClass=compliance, pre_apply_approval).
    if (!product.metafields["custom.clinical_results"] && product.images?.length) {
      const ocrSuggestion = await suggestClinicalExtraction(product);
      if (ocrSuggestion) changes.push(ocrSuggestion);
    }

    // External PDP URL — also checked on nightly audit
    const pdpUrlSuggestion = suggestExternalPdpUrl(product);
    if (pdpUrlSuggestion) changes.push(pdpUrlSuggestion);

    // Combined Listings / Size Merge — surfaced as actionable queue items
    const combinedListing = suggestCombinedListing(product);
    if (combinedListing) changes.push(combinedListing);

    const sizeMerge = suggestSizeMerge(product);
    if (sizeMerge) changes.push(sizeMerge);
  }

  return {
    workflowKey: `${trigger}:${product.id}`,
    trigger,
    changes,
    issues
  };
}

// ---------------------------------------------------------------------------
// Auto-apply safe changes (low risk, auto_apply requirement)
// ---------------------------------------------------------------------------

export function applySafeChanges(product: Product, result: WorkflowResult): Product {
  for (const change of result.changes) {
    if (change.reviewRequirement !== "auto_apply") continue;

    if (change.entityType === "image") {
      const image = product.images.find((candidate) => candidate.id === change.entityId);
      if (!image) continue;

      if (change.field === "altText") {
        image.altText = createManagedValue(
          String(change.proposedValue),
          "ai_inference",
          image.id,
          {
            confidence: change.confidence,
            modelVersion: change.provenance.modelVersion,
            promptVersion: change.provenance.promptVersion
          }
        );
      }

    }
  }

  return product;
}
