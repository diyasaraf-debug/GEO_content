import { adminGraphqlFor, getShopifyConnectionStatus } from "./shopify-client.ts";
import { mapShopifyProductToDomain } from "./shopify-mapper.ts";
import { buildRuntimeSnapshot } from "../runtime/runtime.ts";
import { loadState } from "../runtime/state.ts";
import { replaceProductsForBrand } from "../db/database.ts";

const PRODUCT_SYNC_QUERY = `#graphql
query SyncProducts($first: Int!, $after: String) {
  products(first: $first, after: $after, sortKey: UPDATED_AT) {
    pageInfo {
      hasNextPage
      endCursor
    }
    nodes {
      id
      handle
      title
      descriptionHtml
      vendor
      productType
      status
      tags
      seo {
        title
        description
      }
      category {
        id
        fullName
      }
      collections(first: 20) {
        nodes {
          title
        }
      }
      media(first: 50) {
        nodes {
          ... on MediaImage {
            id
            alt
            image {
              url
            }
          }
        }
      }
      variants(first: 100) {
        nodes {
          id
          title
          sku
          barcode
          price
          inventoryQuantity
          inventoryItem {
            id
            tracked
            countryCodeOfOrigin
            harmonizedSystemCode
            measurement {
              weight {
                value
              }
            }
          }
        }
      }
      metafields(first: 50) {
        nodes {
          namespace
          key
          value
          type
        }
      }
    }
  }
}
`;

const PRODUCT_UPDATE_MUTATION = `#graphql
mutation UpdateProduct($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product {
      id
      title
      descriptionHtml
      productType
      vendor
      tags
      seo {
        title
        description
      }
    }
    userErrors {
      field
      message
    }
  }
}
`;

const METAFIELDS_SET_MUTATION = `#graphql
mutation SetMetafields($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields {
      id
      namespace
      key
      value
      type
    }
    userErrors {
      field
      message
    }
  }
}
`;

const FILE_UPDATE_MUTATION = `#graphql
mutation UpdateFiles($files: [FileUpdateInput!]!) {
  fileUpdate(files: $files) {
    files {
      id
      alt
      fileStatus
    }
    userErrors {
      field
      message
      code
    }
  }
}
`;

const METAFIELDS_DELETE_MUTATION = `#graphql
mutation DeleteMetafields($metafields: [MetafieldIdentifierInput!]!) {
  metafieldsDelete(metafields: $metafields) {
    deletedMetafields {
      ownerId
      namespace
      key
    }
    userErrors {
      field
      message
    }
  }
}
`;

const INVENTORY_ITEM_UPDATE_MUTATION = `#graphql
mutation UpdateInventoryItem($id: ID!, $input: InventoryItemInput!) {
  inventoryItemUpdate(id: $id, input: $input) {
    inventoryItem {
      id
      countryCodeOfOrigin
      tracked
      harmonizedSystemCode
    }
    userErrors {
      field
      message
    }
  }
}
`;

export async function syncStateFromShopify(brand: string, pageSize = 50) {
  type SyncResponse = {
    products: {
      nodes: Parameters<typeof mapShopifyProductToDomain>[0][];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };

  const allNodes: Parameters<typeof mapShopifyProductToDomain>[0][] = [];
  let after: string | null = null;
  let pagesfetched = 0;

  do {
    const data: SyncResponse = await adminGraphqlFor<SyncResponse>(
      brand,
      PRODUCT_SYNC_QUERY,
      { first: pageSize, after }
    );
    allNodes.push(...data.products.nodes);
    after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
    pagesfetched++;
  } while (after !== null);

  const syncedProducts = allNodes
    .map(mapShopifyProductToDomain)
    .map((p) => ({ ...p, brand }));

  // Replace only this brand's products; leave other brands untouched.
  replaceProductsForBrand(brand, syncedProducts);

  const freshState = loadState();
  return {
    brand,
    syncedCount: syncedProducts.length,
    pagesFetched: pagesfetched,
    snapshot: await buildRuntimeSnapshot(freshState, { brand })
  };
}

export async function updateShopifyProduct(
  brand: string,
  input: {
    id: string;
    title?: string;
    descriptionHtml?: string;
    productType?: string;
    vendor?: string;
    tags?: string[];
    categoryId?: string;
    seoTitle?: string;
    seoDescription?: string;
  }
) {
  return adminGraphqlFor(brand, PRODUCT_UPDATE_MUTATION, {
    product: {
      id: input.id,
      title: input.title,
      descriptionHtml: input.descriptionHtml,
      productType: input.productType,
      vendor: input.vendor,
      tags: input.tags,
      category: input.categoryId,
      seo:
        input.seoTitle !== undefined || input.seoDescription !== undefined
          ? { title: input.seoTitle, description: input.seoDescription }
          : undefined
    }
  });
}

export async function setShopifyMetafield(
  brand: string,
  input: {
    ownerId: string;
    namespace: string;
    key: string;
    type: string;
    value: string;
  }
) {
  return adminGraphqlFor(brand, METAFIELDS_SET_MUTATION, {
    metafields: [input]
  });
}

export async function updateShopifyFileAlt(
  brand: string,
  input: { id: string; alt: string }
) {
  return adminGraphqlFor(brand, FILE_UPDATE_MUTATION, {
    files: [input]
  });
}

export async function deleteShopifyMetafield(
  brand: string,
  input: {
    ownerId: string;
    namespace: string;
    key: string;
  }
) {
  return adminGraphqlFor(brand, METAFIELDS_DELETE_MUTATION, {
    metafields: [input]
  });
}

export async function updateShopifyInventoryItem(
  brand: string,
  input: {
    id: string;
    countryCodeOfOrigin?: string;
    harmonizedSystemCode?: string;
    tracked?: boolean;
  }
) {
  return adminGraphqlFor(brand, INVENTORY_ITEM_UPDATE_MUTATION, {
    id: input.id,
    input: {
      countryCodeOfOrigin: input.countryCodeOfOrigin,
      harmonizedSystemCode: input.harmonizedSystemCode,
      tracked: input.tracked
    }
  });
}

export async function getShopifyStatus(brand: string) {
  return getShopifyConnectionStatus(brand);
}
