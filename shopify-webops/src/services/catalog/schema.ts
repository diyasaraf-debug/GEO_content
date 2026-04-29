import type { Product } from "../../types.ts";

function additionalProperty(name: string, value: unknown) {
  return {
    "@type": "PropertyValue",
    name,
    value
  };
}

export function buildProductSchema(product: Product) {
  const firstVariant = product.variants[0];
  const firstImage = product.images[0];

  const additionalProperties = Object.entries(product.metafields)
    .filter(([, managed]) => managed?.reviewed)
    .map(([key, managed]) => additionalProperty(key, managed?.value));

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title.value,
    description: product.descriptionHtml?.value?.replace(/<[^>]+>/g, "") ?? "",
    image: firstImage ? [firstImage.url] : [],
    brand: {
      "@type": "Brand",
      name: product.vendor
    },
    category: product.sptCategory?.value,
    offers: firstVariant
      ? {
          "@type": "Offer",
          priceCurrency: "INR",
          price: firstVariant.priceInr,
          availability:
            (firstVariant.inventoryQuantity ?? 0) > 0
              ? "https://schema.org/InStock"
              : "https://schema.org/OutOfStock",
          sku: firstVariant.sku,
          gtin: firstVariant.barcode
        }
      : undefined,
    additionalProperty: additionalProperties
  };
}

export function buildOrganizationSchema(brandName: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: brandName,
    url: "https://example.com",
    logo: "https://example.com/logo.png",
    address: {
      "@type": "PostalAddress",
      addressCountry: "IN"
    }
  };
}
