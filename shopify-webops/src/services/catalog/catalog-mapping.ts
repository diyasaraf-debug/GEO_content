import type { Product } from "../../types.ts";

// ---------------------------------------------------------------------------
// Catalog Mapping Registry
// ---------------------------------------------------------------------------
// Maps internal custom metafield keys to the standard attribute names that
// Shopify Catalog exposes to AI channels (ChatGPT, Copilot, Gemini, Perplexity).
// Without this mapping, filled metafields are invisible to agentic discovery.
// ---------------------------------------------------------------------------

export type CatalogMappingEntry = {
  sourceKey: string;          // e.g. "custom.skin_concerns"
  targetAttribute: string;    // Shopify standard or descriptor attribute name
  targetNamespace: "shopify" | "descriptor";
  transform: "passthrough" | "join" | "first";
  agenticSignal: "primary" | "secondary" | "filtering";
  notes: string;
};

export const catalogMappings: CatalogMappingEntry[] = [
  {
    sourceKey: "custom.skin_concerns",
    targetAttribute: "suitable_for_skin_concern",
    targetNamespace: "shopify",
    transform: "passthrough",
    agenticSignal: "primary",
    notes: "Maps to Shopify standard 'suitable for skin concern'. Core signal for AI matching queries like 'serum for oily skin'."
  },
  {
    sourceKey: "shopify.suitable-for-skin-type",
    targetAttribute: "suitable_for_skin_type",
    targetNamespace: "shopify",
    transform: "passthrough",
    agenticSignal: "primary",
    notes: "Native Shopify attribute — already in standard namespace. No remapping needed, verified here for coverage."
  },
  {
    sourceKey: "custom.free_from",
    targetAttribute: "ingredient_free_from",
    targetNamespace: "descriptor",
    transform: "passthrough",
    agenticSignal: "filtering",
    notes: "Ingredient exclusion list. Powers AI filtering for queries like 'paraben-free sunscreen' or 'sulphate-free shampoo'."
  },
  {
    sourceKey: "custom.clinical_results",
    targetAttribute: "clinical_claim",
    targetNamespace: "descriptor",
    transform: "passthrough",
    agenticSignal: "secondary",
    notes: "Structured clinical extraction. Mapped to claim descriptor for evidence-based AI queries."
  },
  {
    sourceKey: "custom.pregnancy_safe",
    targetAttribute: "suitable_for_pregnancy",
    targetNamespace: "descriptor",
    transform: "passthrough",
    agenticSignal: "filtering",
    notes: "Boolean safety flag. Critical filtering signal for queries like 'safe skincare during pregnancy'."
  },
  {
    sourceKey: "custom.time_of_use",
    targetAttribute: "recommended_use_time",
    targetNamespace: "descriptor",
    transform: "passthrough",
    agenticSignal: "secondary",
    notes: "AM/PM/AM+PM usage timing. Powers routine-step queries like 'what should I use at night'."
  },
  {
    sourceKey: "custom.sensitivity_warnings",
    targetAttribute: "sensitivity_warning",
    targetNamespace: "descriptor",
    transform: "passthrough",
    agenticSignal: "filtering",
    notes: "Sensitivity flags. Used by agents to exclude products for sensitive skin shoppers."
  },
  {
    sourceKey: "custom.routine_labels",
    targetAttribute: "routine_step",
    targetNamespace: "descriptor",
    transform: "passthrough",
    agenticSignal: "secondary",
    notes: "Routine step labels (AM/PM/Treatment/Cleanser). Powers 'build me a routine' agentic queries."
  },
  {
    sourceKey: "custom.external_pdp_url",
    targetAttribute: "product_url",
    targetNamespace: "shopify",
    transform: "passthrough",
    agenticSignal: "primary",
    notes: "Required for Agentic Plan. The direct link AI channels use to route shoppers to the PDP or in-chat checkout."
  }
];

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type CatalogMappingIssue = {
  productId: string;
  sourceKey: string;
  agenticSignal: "primary" | "secondary" | "filtering";
  issue: "missing_source_value" | "value_not_structured";
  message: string;
};

export function auditProductCatalogMapping(product: Product): CatalogMappingIssue[] {
  const issues: CatalogMappingIssue[] = [];

  for (const mapping of catalogMappings) {
    const managed = product.metafields[mapping.sourceKey];
    const hasValue =
      managed?.value != null &&
      managed.value !== "" &&
      !(Array.isArray(managed.value) && (managed.value as unknown[]).length === 0);

    if (!hasValue) {
      issues.push({
        productId: product.id,
        sourceKey: mapping.sourceKey,
        agenticSignal: mapping.agenticSignal,
        issue: "missing_source_value",
        message: `${mapping.sourceKey} is empty — cannot map to ${mapping.targetNamespace}.${mapping.targetAttribute} for AI channels.`
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

export type CatalogMappingSummary = {
  totalMappings: number;
  primarySignalsCovered: number;
  primarySignalsTotal: number;
  productsCovered: number;
  productsWithGaps: number;
  coveragePercent: number;
  issues: CatalogMappingIssue[];
};

export function buildCatalogMappingSummary(products: Product[]): CatalogMappingSummary {
  const allIssues = products.flatMap(auditProductCatalogMapping);
  const productsCovered = products.filter((p) => auditProductCatalogMapping(p).length === 0).length;

  const primaryMappings = catalogMappings.filter((m) => m.agenticSignal === "primary");
  const primaryCoveredCount = products.reduce((sum, product) => {
    const missingPrimary = primaryMappings.filter((m) => {
      const managed = product.metafields[m.sourceKey];
      return !managed?.value;
    });
    return missingPrimary.length === 0 ? sum + 1 : sum;
  }, 0);

  return {
    totalMappings: catalogMappings.length,
    primarySignalsCovered: primaryCoveredCount,
    primarySignalsTotal: products.length,
    productsCovered,
    productsWithGaps: products.length - productsCovered,
    coveragePercent:
      products.length > 0 ? Math.round((productsCovered / products.length) * 100) : 0,
    issues: allIssues
  };
}
