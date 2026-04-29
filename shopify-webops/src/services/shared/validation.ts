import type { Product, ValidationIssue } from "../../types.ts";

export function validateProducts(products: Product[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const product of products) {
    if (!product.title.value.trim()) {
      issues.push({
        severity: "error",
        entityType: "product",
        entityId: product.id,
        field: "title",
        message: "Title is required."
      });
    }

    if (product.tags.includes("sunscreen") && !product.metafields["custom.clinical_results"]) {
      issues.push({
        severity: "warning",
        entityType: "product",
        entityId: product.id,
        field: "custom.clinical_results",
        message: "Sunscreen product is missing structured clinical draft data."
      });
    }

    for (const variant of product.variants) {
      if (variant.title === "Default Title") {
        issues.push({
          severity: "warning",
          entityType: "variant",
          entityId: variant.id,
          field: "title",
          message: "Variant title should be made descriptive."
        });
      }

      if (!variant.weightGrams) {
        issues.push({
          severity: "warning",
          entityType: "variant",
          entityId: variant.id,
          field: "weightGrams",
          message: "Variant weight is missing."
        });
      }
    }
  }

  return issues;
}
