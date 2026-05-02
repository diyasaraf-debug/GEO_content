import { createManagedValue } from "../shared/provenance.ts";
import type { Product, ProductImage, Variant } from "../../types.ts";

type ShopifyMetafieldNode = {
  namespace: string;
  key: string;
  value: string;
  type: string;
};

type ShopifyProductNode = {
  id: string;
  handle: string;
  title: string;
  descriptionHtml: string;
  vendor: string;
  productType: string;
  status: "ACTIVE" | "DRAFT" | "ARCHIVED";
  tags: string[];
  seo?: { title?: string | null; description?: string | null } | null;
  category?: { id: string; fullName: string } | null;
  collections?: { nodes: Array<{ title: string }> };
  media?: {
    nodes: Array<{
      id: string;
      alt?: string | null;
      image?: { url: string } | null;
    }>;
  };
  variants?: {
    nodes: Array<{
      id: string;
      title: string;
      sku?: string | null;
      barcode?: string | null;
      price?: string | null;
      inventoryQuantity?: number | null;
      inventoryItem?: {
        id: string;
        countryCodeOfOrigin?: string | null;
        harmonizedSystemCode?: string | null;
        tracked?: boolean | null;
        measurement?: {
          weight?: {
            value?: number | null;
          } | null;
        } | null;
      } | null;
    }>;
  };
  metafields?: {
    nodes: ShopifyMetafieldNode[];
  };
};

function parseMetafieldValue(node: ShopifyMetafieldNode) {
  if (node.type.startsWith("list.")) {
    try {
      return JSON.parse(node.value) as string[];
    } catch {
      return [node.value];
    }
  }

  if (node.type === "boolean") {
    return node.value === "true";
  }

  if (node.type === "json") {
    try {
      return JSON.parse(node.value) as object;
    } catch {
      return node.value;
    }
  }

  return node.value;
}

function mapImages(product: ShopifyProductNode): ProductImage[] {
  return (product.media?.nodes ?? [])
    .filter((node) => node.image?.url)
    .map((node) => ({
      id: node.id,
      url: node.image?.url ?? "",
      altText: node.alt
        ? createManagedValue(node.alt, "approved_shopify_data", node.id, {
            reviewed: true
          })
        : undefined
    }));
}

function mapVariants(product: ShopifyProductNode): Variant[] {
  return (product.variants?.nodes ?? []).map((variant) => ({
    id: variant.id,
    title: variant.title,
    sku: variant.sku ?? undefined,
    barcode: variant.barcode ?? undefined,
    priceInr: variant.price ? Number(variant.price) : undefined,
    inventoryQuantity: variant.inventoryQuantity ?? undefined,
    inventoryItemId: variant.inventoryItem?.id,
    weightGrams:
      variant.inventoryItem?.measurement?.weight?.value != null
        ? createManagedValue(
            Number(variant.inventoryItem.measurement.weight.value),
            "approved_shopify_data",
            variant.inventoryItem.id,
            { reviewed: true }
          )
        : undefined
  }));
}

export function mapShopifyProductToDomain(product: ShopifyProductNode): Product {
  const metafields = Object.fromEntries(
    (product.metafields?.nodes ?? []).map((node) => [
      `${node.namespace}.${node.key}`,
      createManagedValue(parseMetafieldValue(node), "approved_shopify_data", product.id, {
        reviewed: true
      })
    ])
  );

  return {
    id: product.id,
    handle: product.handle,
    title: createManagedValue(product.title, "approved_shopify_data", product.id, {
      reviewed: true
    }),
    descriptionHtml: product.descriptionHtml
      ? createManagedValue(product.descriptionHtml, "approved_shopify_data", product.id, {
          reviewed: true
        })
      : undefined,
    vendor: product.vendor,
    seoTitle: product.seo?.title
      ? createManagedValue(product.seo.title, "approved_shopify_data", product.id, {
          reviewed: true
        })
      : undefined,
    seoDescription: product.seo?.description
      ? createManagedValue(product.seo.description, "approved_shopify_data", product.id, {
          reviewed: true
        })
      : undefined,
    productType: product.productType
      ? createManagedValue(product.productType, "approved_shopify_data", product.id, {
          reviewed: true
        })
      : undefined,
    sptCategory: product.category?.fullName
      ? createManagedValue(product.category.fullName, "approved_shopify_data", product.id, {
          reviewed: true
        })
      : undefined,
    tags: product.tags,
    collections: product.collections?.nodes.map((collection) => collection.title) ?? [],
    status: product.status.toLowerCase() as Product["status"],
    images: mapImages(product),
    variants: mapVariants(product),
    metafields
  };
}
