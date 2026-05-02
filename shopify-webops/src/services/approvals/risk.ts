import { classifyReviewRequirement, immutableApprovalRules } from "../../config/policies.ts";
import { generateClinicalExtractionDraft, generateTitleDraft } from "../ai/ai.ts";
import { suggestTaxonomyForProduct } from "../catalog/taxonomy.ts";
import type { Product, RiskClass, SuggestedChange } from "../../types.ts";

function proposal<T>(
  entityType: SuggestedChange["entityType"],
  entityId: string,
  field: string,
  currentValue: T,
  proposedValue: T,
  riskClass: RiskClass,
  confidence: number,
  rationale: string
): SuggestedChange {
  return {
    entityType,
    entityId,
    field,
    currentValue,
    proposedValue,
    riskClass,
    confidence,
    reviewRequirement: classifyReviewRequirement(riskClass, confidence),
    rationale,
    provenance: {
      sourceType: "ai_inference",
      sourceObjectId: entityId,
      modelVersion: "mock-ops-v1",
      promptVersion: "phase1",
      confidence,
      generatedAt: new Date().toISOString()
    }
  };
}

export async function suggestTitleRewrite(product: Product): Promise<SuggestedChange> {
  const current = product.title.value;
  const draft = await generateTitleDraft(product);
  const proposed = draft.text;
  const suggestion = proposal(
    "product",
    product.id,
    "title",
    current,
    proposed,
    "business",
    draft.confidence,
    "Title draft generated for AI readability and attribute clarity."
  );

  suggestion.provenance.modelVersion = draft.model;
  suggestion.provenance.promptVersion = "title-draft-v1";

  if (immutableApprovalRules.titleRequiresApproval) {
    suggestion.reviewRequirement = "pre_apply_approval";
  }

  return suggestion;
}

export async function suggestCategory(product: Product, brand: string): Promise<SuggestedChange | null> {
  const current = product.sptCategory?.value ?? null;

  let picked: { id: string; fullName: string } | null = null;
  try {
    const candidates = await suggestTaxonomyForProduct(brand, {
      title: product.title.value,
      productType: product.productType?.value ?? null,
      tags: product.tags ?? []
    });
    // Prefer leaf categories (isLeaf: true) since only leaf nodes are assignable.
    const leaf = candidates.find((c) => c.isLeaf && !c.isArchived);
    const fallback = candidates.find((c) => !c.isArchived);
    const pick = leaf ?? fallback ?? null;
    if (pick) picked = { id: pick.id, fullName: pick.fullName };
  } catch {
    // Fall through to heuristic fallback below.
  }

  // Fallback: keep shipping a suggestion even if Shopify Taxonomy is unreachable.
  // Without a GID the apply path will skip the Shopify push, but the draft still
  // surfaces in the queue for human review.
  if (!picked) {
    const proposedName = product.tags.includes("sunscreen")
      ? "Health & Beauty > Personal Care > Cosmetics > Skin Care > Sunscreen"
      : "Health & Beauty > Personal Care > Cosmetics > Skin Care > Serums";
    picked = { id: "", fullName: proposedName };
  }

  // Skip noise — don't produce a suggestion if the current value matches.
  if (current && current.trim().toLowerCase() === picked.fullName.trim().toLowerCase()) {
    return null;
  }

  const suggestion = proposal(
    "product",
    product.id,
    "sptCategory",
    current,
    picked.fullName,
    "business",
    picked.id ? 90 : 78,
    picked.id
      ? `Category suggestion from Shopify Taxonomy API (GID ${picked.id.slice(-30)}). Leaf-node assignable; auto-provisions shopify.* category metafields on apply.`
      : "Fallback category suggestion from product tags (Shopify Taxonomy unreachable; Shopify push will be skipped)."
  );

  // Carry the GID via the typed metadata side-channel. Apply path reads this
  // to call productUpdate { category: GID } which triggers Shopify's
  // auto-provisioning of category-specific shopify.* metafields.
  suggestion.metadata = { categoryId: picked.id || undefined };

  if (immutableApprovalRules.sptStartsDraftOnly) {
    suggestion.reviewRequirement = "pre_apply_approval";
  }

  return suggestion;
}

export async function suggestClinicalExtraction(product: Product): Promise<SuggestedChange | null> {
  const draft = await generateClinicalExtractionDraft(product);
  if (!draft) return null;

  const suggestion = proposal(
    "product",
    product.id,
    "custom.clinical_results",
    product.metafields["custom.clinical_results"]?.value ?? null,
    draft.data,
    "compliance",
    draft.confidence,
    `Front-of-pack OCR via ${draft.provider} (${draft.model}). Held for compliance review before publishing.`
  );

  suggestion.reviewRequirement = "pre_apply_approval";
  suggestion.provenance.sourceType = "ocr_extraction";
  suggestion.provenance.modelVersion = draft.model;
  suggestion.provenance.promptVersion = "clinical-ocr-v1";
  suggestion.metadata = { ...(suggestion.metadata ?? {}), imageId: draft.imageId };

  return suggestion;
}
