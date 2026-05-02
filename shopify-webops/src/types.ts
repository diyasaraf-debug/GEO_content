export type RiskClass =
  | "low"
  | "business"
  | "compliance"
  | "operational";

export type ReviewRequirement =
  | "auto_apply"
  | "post_apply_review"
  | "pre_apply_approval"
  | "manual_only";

export type LockState =
  | "auto_managed"
  | "manual_lock"
  | "compliance_lock";

export type SourceType =
  | "manual_verified"
  | "approved_shopify_data"
  | "supporting_document"
  | "ocr_extraction"
  | "ai_inference"
  | "default_value";

export type FieldOwner = "product" | "variant" | "image" | "page";

export type VisibilityFlags = {
  visibleOnStorefront: boolean;
  visibleInInternalUi: boolean;
  schemaEligible: boolean;
  kbEligible: boolean;
  agenticCatalogEligible: boolean;
};

export type Provenance = {
  sourceType: SourceType;
  sourceObjectId: string;
  modelVersion?: string;
  promptVersion?: string;
  confidence?: number;
  generatedAt: string;
  reviewer?: string;
  approvedAt?: string;
  lastVerifiedAt?: string;
};

export type ManagedValue<T = string | boolean | number | string[]> = {
  value: T;
  provenance: Provenance;
  reviewed: boolean;
};

export type FillMethod = "ai" | "ocr" | "manual";

export type MetafieldDefinition = {
  namespace: string;
  key: string;
  owner: FieldOwner;
  type: string;
  label: string;
  description: string;
  allowedValues?: string[];
  overwritePolicy: "never_overwrite_manual" | "allow_if_empty" | "allow_if_auto";
  visibility: VisibilityFlags;
  lockState: LockState;
  fillMethod: FillMethod;
};

export type ProductImage = {
  id: string;
  url: string;
  altText?: ManagedValue<string>;
  imageType?: string;
};

export type Variant = {
  id: string;
  title: string;
  sku?: string;
  weightGrams?: ManagedValue<number>;
  dimensionsCm?: ManagedValue<{ height: number; width: number; depth: number }>;
  priceInr?: number;
  inventoryQuantity?: number;
  barcode?: string;
  inventoryItemId?: string;
};

export type Product = {
  id: string;
  handle: string;
  brand?: string;
  title: ManagedValue<string>;
  descriptionHtml?: ManagedValue<string>;
  seoTitle?: ManagedValue<string>;
  seoDescription?: ManagedValue<string>;
  vendor: string;
  productType?: ManagedValue<string>;
  sptCategory?: ManagedValue<string>;
  tags: string[];
  collections: string[];
  status: "active" | "draft" | "archived";
  images: ProductImage[];
  variants: Variant[];
  metafields: Record<string, ManagedValue | undefined>;
};

export type BrandStore = {
  id: string;
  brandName: string;
  country: "India";
  currency: "INR";
  collections: string[];
  apps: {
    knowledgeBase?: string;
    chatbot?: string;
    reviews?: string;
  };
};

export type SuggestedChange = {
  entityType: FieldOwner | "workflow" | "catalog";
  entityId: string;
  field: string;
  currentValue: unknown;
  proposedValue: unknown;
  riskClass: RiskClass;
  confidence: number;
  reviewRequirement: ReviewRequirement;
  rationale: string;
  provenance: Provenance;
  /**
   * Optional side-channel payload needed at apply-time but not for display.
   * Example: sptCategory suggestion keeps the human-readable fullName in
   * proposedValue (for UI) and the Shopify GID in metadata.categoryId.
   */
  metadata?: Record<string, unknown>;
};

export type WorkflowTrigger =
  | "product_created"
  | "product_updated"
  | "image_uploaded"
  | "discount_created"
  | "nightly_audit";

export type WorkflowResult = {
  workflowKey: string;
  trigger: WorkflowTrigger;
  changes: SuggestedChange[];
  issues: string[];
};

export type CatalogHealthSnapshot = {
  totals: {
    products: number;
    images: number;
    variants: number;
  };
  coverage: Record<string, { filled: number; total: number; percent: number }>;
  issues: string[];
};

export type ValidationIssue = {
  severity: "error" | "warning";
  entityType: FieldOwner | "product" | "variant" | "workflow";
  entityId: string;
  field: string;
  message: string;
};

export type BenchmarkRecord = {
  id: string;
  productId: string;
  scenario:
    | "title_generation"
    | "description_generation"
    | "alt_text_generation"
    | "category_assignment"
    | "clinical_extraction";
  approvedReference: unknown;
  notes: string;
};

export type BenchmarkSummary = {
  totalRecords: number;
  scenarios: Record<string, number>;
  notes: string[];
};

export type AppDependency = {
  appName: string;
  domain: "knowledge_base" | "chatbot" | "reviews" | "bundles" | "unknown";
  suspectedFields: string[];
  status: "active" | "needs_review";
};

export type KnowledgeBaseDraft = {
  id: string;
  section:
    | "brand_story"
    | "product_recommendations"
    | "ingredients"
    | "certifications"
    | "shipping_policies"
    | "routine_guides"
    | "offers_discounts";
  title: string;
  question: string;
  answer: string;
  linkedProductIds: string[];
  reviewRequirement: ReviewRequirement;
};

export type VariantAuditFinding = {
  productId: string;
  variantId: string;
  type:
    | "default_title"
    | "missing_barcode"
    | "missing_weight"
    | "low_inventory"
    | "inactive_candidate";
  message: string;
};

export type CombinedListingRecommendation = {
  productId: string;
  recommendationType: "combined_listing" | "size_merge";
  rationale: string;
  reviewRequirement: ReviewRequirement;
};

export type WorkflowDefinition = {
  key: WorkflowTrigger;
  label: string;
  description: string;
  autoApplyFields: string[];
  approvalRequiredFields: string[];
};

export type AuditAction =
  | "workflow_run"
  | "approval_applied"
  | "approval_rejected"
  | "suggestion_replaced"
  | "shopify_sync"
  | "manual_update"
  | "webhook_received"
  | "app_uninstalled";

export type AuditLogEntry = {
  id: string;
  action: AuditAction;
  entityType: FieldOwner | "product" | "variant" | "workflow" | "catalog";
  entityId: string;
  field?: string;
  status: "success" | "skipped" | "failed";
  message: string;
  timestamp: string;
  actor: string;
  suggestion?: SuggestedChange;
  shopifyApplied?: boolean;
};

export type ApprovalQueueStatus = "pending" | "applied" | "rejected";

export type QueuedSuggestion = {
  id: string;
  status: ApprovalQueueStatus;
  createdAt: string;
  updatedAt: string;
  workflowKey?: string;
  suggestion: SuggestedChange;
};

export type ApprovalQueueFilters = {
  status?: ApprovalQueueStatus;
  entityId?: string;
  field?: string;
  workflowKey?: string;
  riskClass?: RiskClass;
  reviewRequirement?: ReviewRequirement;
};

export type WorkflowRunRecord = {
  id: string;
  workflowKey: string;
  trigger: WorkflowTrigger;
  productId?: string;
  createdAt: string;
  changeCount: number;
  issueCount: number;
  queuedCount: number;
};

export type RollbackSnapshot = {
  id: string;
  createdAt: string;
  actor: string;
  entityType: FieldOwner | "product" | "variant" | "workflow" | "catalog";
  entityId: string;
  field?: string;
  previousValue: unknown;
  queueId?: string;
  auditEntryId?: string;
};

export type RollbackFilters = {
  entityId?: string;
  entityType?: RollbackSnapshot["entityType"];
  field?: string;
  actor?: string;
  queueId?: string;
};

export type RunCategory = "content" | "structure" | "data" | "advanced" | "breadcrumbs";

type RunScopeBase = {
  brand?: string;
  maxProducts?: number;
};

export type RunScope =
  | (RunScopeBase & { type: "all" })
  | (RunScopeBase & { type: "byType"; productType: string })
  | (RunScopeBase & { type: "byProduct"; productIds: string[] });

export type RunSession = {
  id: string;
  createdAt: string;
  scope: RunScope;
  categories: RunCategory[];
  dryRun: boolean;
  minConfidenceForAutoApply: number;
  status: "complete" | "failed";
  summary: {
    productsEvaluated: number;
    changesGenerated: number;
    autoApplied: number;
    queued: number;
    ocrBlocked: number;
    errors: number;
  };
  errors?: Array<{ productId: string; error: string }>;
};
