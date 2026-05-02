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
  _riskClass: RiskClass,
  _confidence: number
): ReviewRequirement {
  // Initial safety posture: every suggestion across every brand goes through
  // human pre-apply approval. Auto-apply (>=92 confidence) and post-apply-review
  // paths are DISABLED while we validate the system end-to-end. Revisit after
  // the first prod cycle — once failure modes are understood, re-enable
  // auto-apply for low-risk classes with high confidence.
  return "pre_apply_approval";
}

export const immutableApprovalRules = {
  titleRequiresApproval: true,
  sptStartsDraftOnly: true,
  clinicalPublishRequiresComplianceReview: true,
  schemaDerivedFromStructuredTruth: true
};
