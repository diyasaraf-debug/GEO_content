import { classifyReviewRequirement, immutableApprovalRules } from "../../config/policies.ts";
import { generateTitleDraft } from "../ai/ai.ts";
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

export function suggestCategory(product: Product): SuggestedChange {
  const current = product.sptCategory?.value ?? null;
  const proposed = product.tags.includes("sunscreen")
    ? "Beauty & Personal Care > Skin Care > Sunscreen"
    : "Beauty & Personal Care > Skin Care > Serums";

  const suggestion = proposal(
    "product",
    product.id,
    "sptCategory",
    current,
    proposed,
    "business",
    88,
    "Category suggestion derived from product tags and product type."
  );

  if (immutableApprovalRules.sptStartsDraftOnly) {
    suggestion.reviewRequirement = "pre_apply_approval";
  }

  return suggestion;
}

export function suggestClinicalExtraction(product: Product): SuggestedChange {
  const suggestion = proposal(
    "product",
    product.id,
    "custom.clinical_results",
    product.metafields["custom.clinical_results"]?.value ?? null,
    {
      spfValue: "50+",
      paRating: "PA++++",
      source: "Detected from image banner"
    },
    "compliance",
    78,
    "Clinical draft extracted from image OCR and held for compliance review."
  );

  suggestion.reviewRequirement = "pre_apply_approval";
  suggestion.provenance.sourceType = "ocr_extraction";

  return suggestion;
}
