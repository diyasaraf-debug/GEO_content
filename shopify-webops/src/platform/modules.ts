export type DashboardModule = {
  key: string;
  label: string;
  breadcrumb: string[];
  capabilities: string[];
};

export const dashboardModules: DashboardModule[] = [
  {
    key: "overview",
    label: "Overview",
    breadcrumb: ["Dashboard", "Overview"],
    capabilities: [
      "catalog health snapshot",
      "completion coverage",
      "workflow health",
      "pending approvals"
    ]
  },
  {
    key: "catalog",
    label: "Catalog",
    breadcrumb: ["Catalog", "Products"],
    capabilities: [
      "product audit",
      "inactive listing detection",
      "orphaned variant detection",
      "catalog mapping audit",
      "agentic signal coverage report",
      "combined listing and size merge suggestions"
    ]
  },
  {
    key: "taxonomy",
    label: "Taxonomy & SPT",
    breadcrumb: ["Catalog", "Taxonomy & SPT"],
    capabilities: [
      "SPT recommendation",
      "misassignment detection",
      "native Shopify metafield unlock handling"
    ]
  },
  {
    key: "content",
    label: "Titles & Descriptions",
    breadcrumb: ["Content", "Titles & Descriptions"],
    capabilities: [
      "title draft generation",
      "description draft generation",
      "combo and kit template support"
    ]
  },
  {
    key: "images",
    label: "Images & Alt Text",
    breadcrumb: ["Content", "Images & Alt Text"],
    capabilities: [
      "bulk alt text generation",
      "image description generation",
      "OCR extraction",
      "image QA flags"
    ]
  },
  {
    key: "standard_metafields",
    label: "Standard Metafields",
    breadcrumb: ["Metafields", "Standard"],
    capabilities: [
      "native metafield management",
      "variant weight and dimensions",
      "origin and condition defaults"
    ]
  },
  {
    key: "custom_metafields",
    label: "Custom Metafields",
    breadcrumb: ["Metafields", "Custom"],
    capabilities: [
      "custom field registry",
      "visibility and schema control",
      "provenance and lock state"
    ]
  },
  {
    key: "variants",
    label: "Variants & Listings",
    breadcrumb: ["Catalog", "Variants & Listings"],
    capabilities: [
      "default title cleanup",
      "combined listings recommendations",
      "size fragmentation recommendations"
    ]
  },
  {
    key: "schema",
    label: "Schema",
    breadcrumb: ["Schema", "Product JSON-LD"],
    capabilities: [
      "product schema derivation",
      "organization schema derivation",
      "review schema verification"
    ]
  },
  {
    key: "breadcrumbs",
    label: "Breadcrumbs",
    breadcrumb: ["Schema", "Organization & Breadcrumbs"],
    capabilities: [
      "breadcrumb hierarchy generation",
      "breadcrumb schema generation",
      "collection precedence rules"
    ]
  },
  {
    key: "knowledge_base",
    label: "Knowledge Base",
    breadcrumb: ["Knowledge Base", "FAQs"],
    capabilities: [
      "faq draft generation",
      "ingredient and free-from drafts",
      "certification drafts (manual-only gate)",
      "shipping and returns policy drafts",
      "discount sync support",
      "product and ingredient knowledge mapping"
    ]
  },
  {
    key: "discounts",
    label: "Discounts",
    breadcrumb: ["Discounts", "Offers Sync"],
    capabilities: [
      "discount workflow visibility",
      "B2G1 migration support",
      "kb notification hooks"
    ]
  },
  {
    key: "approvals",
    label: "Approvals",
    breadcrumb: ["Approvals", "Review Queue"],
    capabilities: [
      "business review",
      "compliance review",
      "operational review"
    ]
  },
  {
    key: "automation",
    label: "Automation",
    breadcrumb: ["Automation", "Workflows"],
    capabilities: [
      "workflow registry",
      "activation toggles",
      "retry and error inspection"
    ]
  },
  {
    key: "settings",
    label: "Settings",
    breadcrumb: ["Settings", "Brand Config"],
    capabilities: [
      "source-of-truth rules",
      "risk policies",
      "app dependency mapping"
    ]
  },
  {
    key: "audit",
    label: "Audit",
    breadcrumb: ["Audit", "Logs & Rollback"],
    capabilities: [
      "before and after snapshots",
      "rollback support",
      "change history"
    ]
  }
];
