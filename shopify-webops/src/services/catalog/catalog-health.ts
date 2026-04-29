import type { CatalogHealthSnapshot, Product } from "../../types.ts";

function coverage(filled: number, total: number) {
  return {
    filled,
    total,
    percent: total === 0 ? 0 : Math.round((filled / total) * 100)
  };
}

export function buildCatalogHealth(products: Product[]): CatalogHealthSnapshot {
  const imageCount = products.reduce((sum, product) => sum + product.images.length, 0);
  const variantCount = products.reduce((sum, product) => sum + product.variants.length, 0);

  const titlesFilled = products.filter((product) => product.title.value.trim().length > 0).length;
  const descriptionsFilled = products.filter((product) => product.descriptionHtml?.value).length;
  const categoriesFilled = products.filter((product) => product.sptCategory?.value).length;
  const altFilled = products.flatMap((product) => product.images).filter((image) => image.altText?.value).length;
  const imageDescriptionsFilled = products
    .flatMap((product) => product.images)
    .filter((image) => image.description?.value).length;
  const variantTitlesFixed = products
    .flatMap((product) => product.variants)
    .filter((variant) => variant.title !== "Default Title").length;

  const issues: string[] = [];
  if (altFilled < imageCount) issues.push("Image alt text backlog exists.");
  if (categoriesFilled < products.length) issues.push("SPT category coverage incomplete.");
  if (variantTitlesFixed < variantCount) issues.push("Variant titles still contain Default Title.");

  return {
    totals: {
      products: products.length,
      images: imageCount,
      variants: variantCount
    },
    coverage: {
      titles: coverage(titlesFilled, products.length),
      descriptions: coverage(descriptionsFilled, products.length),
      categories: coverage(categoriesFilled, products.length),
      imageAltText: coverage(altFilled, imageCount),
      imageDescriptions: coverage(imageDescriptionsFilled, imageCount),
      variantTitles: coverage(variantTitlesFixed, variantCount)
    },
    issues
  };
}
