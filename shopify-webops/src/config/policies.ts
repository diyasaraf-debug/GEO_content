import type { ReviewRequirement, RiskClass, SourceType } from "../types.ts";

export const sourcePriority: Record<SourceType, number> = {
  manual_verified: 1,
  approved_shopify_data: 2,
  supporting_document: 3,
  ocr_extraction: 4,
  ai_inference: 5,
  default_value: 6
};

export function classifyReviewRequirement(
  riskClass: RiskClass,
  confidence: number
): ReviewRequirement {
  if (riskClass === "compliance") return "pre_apply_approval";
  if (riskClass === "operational") return "pre_apply_approval";
  if (riskClass === "business") return "pre_apply_approval";
  if (confidence >= 92) return "auto_apply";
  if (confidence >= 85) return "post_apply_review";
  return "pre_apply_approval";
}

export const immutableApprovalRules = {
  titleRequiresApproval: true,
  sptStartsDraftOnly: true,
  clinicalPublishRequiresComplianceReview: true,
  schemaDerivedFromStructuredTruth: true
};
