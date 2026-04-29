import type { WorkflowDefinition } from "../../types.ts";

export const workflowDefinitions: WorkflowDefinition[] = [
  {
    key: "product_created",
    label: "Product Created",
    description: "Draft content, taxonomy, metafields, and approval payload for new products.",
    autoApplyFields: [],
    approvalRequiredFields: ["title", "descriptionHtml", "sptCategory"]
  },
  {
    key: "product_updated",
    label: "Product Updated",
    description: "Refresh dependent drafts, schema, and impacted recommendations.",
    autoApplyFields: ["schema", "breadcrumbs"],
    approvalRequiredFields: ["title", "descriptionHtml", "sptCategory"]
  },
  {
    key: "image_uploaded",
    label: "Image Uploaded",
    description: "Generate alt text, hidden image description, OCR extraction, and QA flags.",
    autoApplyFields: ["altText", "description"],
    approvalRequiredFields: ["clinical_results"]
  },
  {
    key: "discount_created",
    label: "Discount Created",
    description: "Trigger KB sync, approvals, and operational notifications for discounts.",
    autoApplyFields: [],
    approvalRequiredFields: ["discount_configuration", "kb_publication"]
  },
  {
    key: "nightly_audit",
    label: "Nightly Audit",
    description: "Run catalog health checks, backlog scans, and safe autofixes.",
    autoApplyFields: ["altText", "description", "schema", "breadcrumbs"],
    approvalRequiredFields: ["title", "descriptionHtml", "sptCategory", "clinical_results"]
  }
];
