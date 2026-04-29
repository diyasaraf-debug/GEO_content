import type {
  CombinedListingRecommendation,
  Product,
  VariantAuditFinding
} from "../../types.ts";

export function auditVariants(products: Product[]): VariantAuditFinding[] {
  const findings: VariantAuditFinding[] = [];

  for (const product of products) {
    for (const variant of product.variants) {
      if (variant.title === "Default Title") {
        findings.push({
          productId: product.id,
          variantId: variant.id,
          type: "default_title",
          message: "Variant title is still Default Title and needs rewrite."
        });
      }

      if (!variant.barcode) {
        findings.push({
          productId: product.id,
          variantId: variant.id,
          type: "missing_barcode",
          message: "Variant barcode missing; track but do not invent."
        });
      }

      if (!variant.weightGrams) {
        findings.push({
          productId: product.id,
          variantId: variant.id,
          type: "missing_weight",
          message: "Variant weight is missing and should be populated per variant."
        });
      }

      if ((variant.inventoryQuantity ?? 0) < 10) {
        findings.push({
          productId: product.id,
          variantId: variant.id,
          type: "low_inventory",
          message: "Variant inventory is below threshold."
        });
      }
    }
  }

  return findings;
}

export function recommendCatalogStructure(
  products: Product[]
): CombinedListingRecommendation[] {
  return products.flatMap((product) => {
    if (product.tags.includes("combo") || product.tags.includes("kit")) {
      return [
        {
          productId: product.id,
          recommendationType: "combined_listing",
          rationale: "Combo product should be reviewed for Shopify Combined Listings.",
          reviewRequirement: "pre_apply_approval"
        }
      ];
    }

    if (product.tags.includes("size-fragmented")) {
      return [
        {
          productId: product.id,
          recommendationType: "size_merge",
          rationale: "Fragmented size-based listings should be reviewed for merge into variants.",
          reviewRequirement: "pre_apply_approval"
        }
      ];
    }

    return [];
  });
}
