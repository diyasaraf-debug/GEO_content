import {
  generateDescriptionDraft,
  generateImageAltDraft,
  generateImageDescriptionDraft,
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
  product: Product
): Promise<WorkflowResult> {
  const changes: SuggestedChange[] = [];
  const issues: string[] = [];

  // -------------------------------------------------------------------------
  // product_created / product_updated
  // -------------------------------------------------------------------------
  if (trigger === "product_created" || trigger === "product_updated") {
    changes.push(await suggestTitleRewrite(product));
    changes.push(suggestCategory(product));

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
      const descriptionDraft = await generateDescriptionDraft(product);
      changes.push(
        makeSuggestion(product, "descriptionHtml", descriptionDraft.text, {
          riskClass: "business",
          confidence: descriptionDraft.confidence,
          reviewRequirement: "pre_apply_approval",
          rationale: "Draft description generated for missing PDP copy.",
          modelVersion: descriptionDraft.model,
          promptVersion: "product-description-v1"
        })
      );
    }

    // Suggest external PDP URL if missing (required for Agentic Storefronts)
    const pdpUrlSuggestion = suggestExternalPdpUrl(product);
    if (pdpUrlSuggestion) changes.push(pdpUrlSuggestion);
  }

  // -------------------------------------------------------------------------
  // image_uploaded / nightly_audit
  // -------------------------------------------------------------------------
  if (trigger === "image_uploaded" || trigger === "nightly_audit") {
    for (const image of product.images) {
      if (!image.altText?.value) {
        const altDraft = await generateImageAltDraft(product, image);
        changes.push({
          entityType: "image",
          entityId: image.id,
          field: "altText",
          currentValue: null,
          proposedValue: altDraft.text,
          riskClass: "low",
          confidence: altDraft.confidence,
          reviewRequirement: "auto_apply",
          rationale: "Generated alt text for image accessibility and SEO.",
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

      if (!image.description?.value) {
        const imageDescriptionDraft = await generateImageDescriptionDraft(product, image);
        changes.push({
          entityType: "image",
          entityId: image.id,
          field: "description",
          currentValue: null,
          proposedValue: imageDescriptionDraft.text,
          riskClass: "low",
          confidence: imageDescriptionDraft.confidence,
          reviewRequirement: "auto_apply",
          rationale: "Generated hidden image description for schema and QA support.",
          provenance: {
            sourceType: "ai_inference",
            sourceObjectId: image.id,
            modelVersion: imageDescriptionDraft.model,
            promptVersion: "image-description-v1",
            confidence: imageDescriptionDraft.confidence,
            generatedAt: new Date().toISOString()
          }
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // nightly_audit
  // -------------------------------------------------------------------------
  if (trigger === "nightly_audit") {
    if (product.variants.some((variant) => variant.title === "Default Title")) {
      issues.push(`Product ${product.id} still has Default Title variants.`);
    }

    if (!product.metafields["custom.clinical_results"] && product.tags.includes("sunscreen")) {
      changes.push(suggestClinicalExtraction(product));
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

      if (change.field === "description") {
        image.description = createManagedValue(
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
