import { adminGraphqlFor, getShopifyConnectionStatus } from "./shopify-client.ts";
import { mapShopifyProductToDomain } from "./shopify-mapper.ts";
import { buildRuntimeSnapshot } from "../runtime/runtime.ts";
import { loadState, saveState } from "../runtime/state.ts";
import { replaceProductsForBrand } from "../db/database.ts";
import { clearCacheForProduct } from "../ai/ai-cache.ts";

const PRODUCT_SYNC_QUERY = `#graphql
query SyncProducts($first: Int!, $after: String, $query: String) {
  products(first: $first, after: $after, sortKey: UPDATED_AT, query: $query) {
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
      collections(first: 50) {
        nodes {
          title
        }
      }
      media(first: 100) {
        pageInfo { hasNextPage endCursor }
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
      metafields(first: 250) {
        pageInfo { hasNextPage endCursor }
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

const PRODUCT_METAFIELDS_PAGE_QUERY = `#graphql
query ProductMetafields($id: ID!, $first: Int!, $after: String) {
  product(id: $id) {
    metafields(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { namespace key value type }
    }
  }
}
`;

const PRODUCT_MEDIA_PAGE_QUERY = `#graphql
query ProductMedia($id: ID!, $first: Int!, $after: String) {
  product(id: $id) {
    media(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { ... on MediaImage { id alt image { url } } }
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

type ProductNode = Parameters<typeof mapShopifyProductToDomain>[0] & {
  id: string;
  metafields?: { pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes: unknown[] };
  media?: { pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes: unknown[] };
};

async function fetchRemainingMetafields(
  brand: string,
  productId: string,
  after: string | null
): Promise<unknown[]> {
  const all: unknown[] = [];
  let cursor = after;
  while (cursor !== null) {
    const data = await adminGraphqlFor<{
      product: { metafields: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: unknown[] } };
    }>(brand, PRODUCT_METAFIELDS_PAGE_QUERY, { id: productId, first: 100, after: cursor });
    all.push(...data.product.metafields.nodes);
    cursor = data.product.metafields.pageInfo.hasNextPage ? data.product.metafields.pageInfo.endCursor : null;
  }
  return all;
}

async function fetchRemainingMedia(
  brand: string,
  productId: string,
  after: string | null
): Promise<unknown[]> {
  const all: unknown[] = [];
  let cursor = after;
  while (cursor !== null) {
    const data = await adminGraphqlFor<{
      product: { media: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: unknown[] } };
    }>(brand, PRODUCT_MEDIA_PAGE_QUERY, { id: productId, first: 100, after: cursor });
    all.push(...data.product.media.nodes);
    cursor = data.product.media.pageInfo.hasNextPage ? data.product.media.pageInfo.endCursor : null;
  }
  return all;
}

export async function syncStateFromShopify(
  brand: string,
  pageSize = 50,
  opts?: { statusFilter?: "active" | "draft" | "archived" | "any" }
) {
  type SyncResponse = {
    products: {
      nodes: ProductNode[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };

  const statusFilter = opts?.statusFilter ?? "active";
  const queryParam = statusFilter === "any" ? null : `status:${statusFilter}`;

  const allNodes: ProductNode[] = [];
  let after: string | null = null;
  let pagesfetched = 0;

  do {
    const data: SyncResponse = await adminGraphqlFor<SyncResponse>(
      brand,
      PRODUCT_SYNC_QUERY,
      { first: pageSize, after, query: queryParam }
    );
    allNodes.push(...data.products.nodes);
    after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
    pagesfetched++;
  } while (after !== null);

  for (const node of allNodes) {
    if (node.metafields?.pageInfo?.hasNextPage) {
      const extra = await fetchRemainingMetafields(brand, node.id, node.metafields.pageInfo.endCursor);
      node.metafields.nodes.push(...extra);
    }
    if (node.media?.pageInfo?.hasNextPage) {
      const extra = await fetchRemainingMedia(brand, node.id, node.media.pageInfo.endCursor);
      node.media.nodes.push(...extra);
    }
  }

  const syncedProducts = allNodes
    .map(mapShopifyProductToDomain)
    .map((p) => ({ ...p, brand }));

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
    weightGrams?: number;
  }
) {
  return adminGraphqlFor(brand, INVENTORY_ITEM_UPDATE_MUTATION, {
    id: input.id,
    input: {
      countryCodeOfOrigin: input.countryCodeOfOrigin,
      harmonizedSystemCode: input.harmonizedSystemCode,
      tracked: input.tracked,
      ...(typeof input.weightGrams === "number"
        ? {
            measurement: {
              weight: {
                unit: "GRAMS",
                value: input.weightGrams
              }
            }
          }
        : {})
    }
  });
}

export async function getShopifyStatus(brand: string) {
  return getShopifyConnectionStatus(brand);
}

// ─── Single-product partial re-sync ───────────────────────────────────────

const SINGLE_PRODUCT_QUERY = `#graphql
query SingleProduct($id: ID!) {
  product(id: $id) {
    id handle title descriptionHtml vendor productType status tags
    seo { title description }
    category { id fullName }
    collections(first: 50) { nodes { title } }
    media(first: 100) {
      pageInfo { hasNextPage endCursor }
      nodes { ... on MediaImage { id alt image { url } } }
    }
    variants(first: 100) {
      nodes {
        id title sku barcode price inventoryQuantity
        inventoryItem {
          id tracked countryCodeOfOrigin harmonizedSystemCode
          measurement { weight { value } }
        }
      }
    }
    metafields(first: 250) {
      pageInfo { hasNextPage endCursor }
      nodes { namespace key value type }
    }
  }
}
`;

export async function syncSingleProductFromShopify(brand: string, productId: string) {
  const data = await adminGraphqlFor<{ product: ProductNode | null }>(
    brand,
    SINGLE_PRODUCT_QUERY,
    { id: productId }
  );
  if (!data.product) throw new Error(`Product not found: ${productId}`);

  const node = data.product;
  if (node.metafields?.pageInfo?.hasNextPage) {
    const extra = await fetchRemainingMetafields(brand, node.id, node.metafields.pageInfo.endCursor);
    node.metafields.nodes.push(...extra);
  }
  if (node.media?.pageInfo?.hasNextPage) {
    const extra = await fetchRemainingMedia(brand, node.id, node.media.pageInfo.endCursor);
    node.media.nodes.push(...extra);
  }

  const mapped = { ...mapShopifyProductToDomain(node), brand };
  const state = loadState();
  const existedBefore = (state.products as any[]).some((p) => p.id === mapped.id);
  const nextProducts = existedBefore
    ? (state.products as any[]).map((p) => (p.id === mapped.id ? mapped : p))
    : [...state.products, mapped];
  saveState({ ...state, products: nextProducts as any });

  clearCacheForProduct(productId);

  // Auto-fire the workflow so a freshly-synced product gets its alt text
  // and registry-defined metafields filled without the user having to
  // click Generate / Fill Empty per item. Fire-and-forget — sync returns
  // to its caller immediately while the workflow runs in the background
  // and writes results back into state via runWorkflowForProduct's
  // saveState. Pick trigger based on whether the product existed before.
  // Lazy import avoids a circular module dependency between runtime ↔ shopify.
  const trigger: "product_created" | "product_updated" = existedBefore ? "product_updated" : "product_created";
  void import("../runtime/runtime.ts")
    .then((m) => m.runWorkflowForProduct(trigger, productId))
    .catch((err) => {
      console.warn(`[sync] auto-workflow failed for ${productId}:`, (err as Error)?.message ?? err);
    });

  return {
    brand,
    productId,
    product: mapped
  };
}

// ─── Variants ─────────────────────────────────────────────────────────────

const PRODUCT_VARIANTS_BULK_UPDATE_MUTATION = `#graphql
mutation ProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    product { id }
    productVariants { id title price compareAtPrice barcode sku }
    userErrors { field message }
  }
}
`;

const PRODUCT_VARIANTS_BULK_CREATE_MUTATION = `#graphql
mutation ProductVariantsBulkCreate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkCreate(productId: $productId, variants: $variants) {
    product { id }
    productVariants { id title price sku }
    userErrors { field message }
  }
}
`;

const PRODUCT_VARIANTS_BULK_DELETE_MUTATION = `#graphql
mutation ProductVariantsBulkDelete($productId: ID!, $variantsIds: [ID!]!) {
  productVariantsBulkDelete(productId: $productId, variantsIds: $variantsIds) {
    product { id }
    userErrors { field message }
  }
}
`;

export type VariantBulkInput = {
  id?: string;
  title?: string;
  price?: string;
  compareAtPrice?: string | null;
  barcode?: string;
  inventoryPolicy?: "DENY" | "CONTINUE";
  optionValues?: { optionName: string; name: string }[];
};

export async function bulkUpdateShopifyVariants(
  brand: string,
  input: { productId: string; variants: VariantBulkInput[] }
) {
  return adminGraphqlFor(brand, PRODUCT_VARIANTS_BULK_UPDATE_MUTATION, input);
}

export async function bulkCreateShopifyVariants(
  brand: string,
  input: { productId: string; variants: VariantBulkInput[] }
) {
  return adminGraphqlFor(brand, PRODUCT_VARIANTS_BULK_CREATE_MUTATION, input);
}

export async function bulkDeleteShopifyVariants(
  brand: string,
  input: { productId: string; variantsIds: string[] }
) {
  return adminGraphqlFor(brand, PRODUCT_VARIANTS_BULK_DELETE_MUTATION, input);
}

// ─── Inventory ────────────────────────────────────────────────────────────

const INVENTORY_ADJUST_QUANTITIES_MUTATION = `#graphql
mutation InventoryAdjustQuantities($input: InventoryAdjustQuantitiesInput!) {
  inventoryAdjustQuantities(input: $input) {
    inventoryAdjustmentGroup { createdAt reason referenceDocumentUri changes { name delta } }
    userErrors { field message }
  }
}
`;

export async function adjustShopifyInventory(
  brand: string,
  input: {
    reason: string;
    name: "available" | "on_hand";
    referenceDocumentUri?: string;
    changes: { delta: number; inventoryItemId: string; locationId: string; ledgerDocumentUri?: string }[];
  }
) {
  return adminGraphqlFor(brand, INVENTORY_ADJUST_QUANTITIES_MUTATION, { input });
}

// ─── Collections ──────────────────────────────────────────────────────────

const COLLECTION_CREATE_MUTATION = `#graphql
mutation CollectionCreate($input: CollectionInput!) {
  collectionCreate(input: $input) {
    collection { id handle title descriptionHtml sortOrder }
    userErrors { field message }
  }
}
`;

const COLLECTION_UPDATE_MUTATION = `#graphql
mutation CollectionUpdate($input: CollectionInput!) {
  collectionUpdate(input: $input) {
    collection { id handle title descriptionHtml sortOrder }
    userErrors { field message }
  }
}
`;

const COLLECTION_ADD_PRODUCTS_MUTATION = `#graphql
mutation CollectionAddProducts($id: ID!, $productIds: [ID!]!) {
  collectionAddProducts(id: $id, productIds: $productIds) {
    collection { id productsCount { count } }
    userErrors { field message }
  }
}
`;

const COLLECTION_REMOVE_PRODUCTS_MUTATION = `#graphql
mutation CollectionRemoveProducts($id: ID!, $productIds: [ID!]!) {
  collectionRemoveProducts(id: $id, productIds: $productIds) {
    job { id done }
    userErrors { field message }
  }
}
`;

export type CollectionInput = {
  id?: string;
  title?: string;
  handle?: string;
  descriptionHtml?: string;
  sortOrder?: "MANUAL" | "BEST_SELLING" | "ALPHA_ASC" | "ALPHA_DESC" | "PRICE_ASC" | "PRICE_DESC" | "CREATED" | "CREATED_DESC";
  ruleSet?: {
    appliedDisjunctively: boolean;
    rules: { column: string; relation: string; condition: string }[];
  };
};

export async function createShopifyCollection(brand: string, input: CollectionInput) {
  return adminGraphqlFor(brand, COLLECTION_CREATE_MUTATION, { input });
}

export async function updateShopifyCollection(brand: string, input: CollectionInput) {
  return adminGraphqlFor(brand, COLLECTION_UPDATE_MUTATION, { input });
}

export async function addProductsToCollection(
  brand: string,
  input: { id: string; productIds: string[] }
) {
  return adminGraphqlFor(brand, COLLECTION_ADD_PRODUCTS_MUTATION, input);
}

export async function removeProductsFromCollection(
  brand: string,
  input: { id: string; productIds: string[] }
) {
  return adminGraphqlFor(brand, COLLECTION_REMOVE_PRODUCTS_MUTATION, input);
}

const COLLECTIONS_LIST_QUERY = `#graphql
query ListCollections($first: Int!, $after: String) {
  collections(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      handle
      title
      descriptionHtml
      productsCount { count }
      ruleSet { appliedDisjunctively rules { column relation condition } }
    }
  }
}
`;

export type ShopifyCollection = {
  id: string;
  handle: string;
  title: string;
  descriptionHtml?: string;
  productCount: number;
  type: "smart" | "manual";
  condition?: string;
};

type CollectionsListResponse = {
  collections: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{
      id: string;
      handle: string;
      title: string;
      descriptionHtml?: string;
      productsCount?: { count: number };
      ruleSet?: {
        appliedDisjunctively: boolean;
        rules: Array<{ column: string; relation: string; condition: string }>;
      };
    }>;
  };
};

export async function listShopifyCollections(brand: string): Promise<ShopifyCollection[]> {
  const collected: ShopifyCollection[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const data: CollectionsListResponse = await adminGraphqlFor<CollectionsListResponse>(
      brand,
      COLLECTIONS_LIST_QUERY,
      { first: 100, after: cursor }
    );

    for (const node of data.collections.nodes) {
      const rules = node.ruleSet?.rules ?? [];
      const isSmart = rules.length > 0;
      const conditionText = isSmart
        ? rules
            .map((r: { column: string; relation: string; condition: string }) =>
              `${r.column} ${r.relation} ${r.condition}`
            )
            .join(node.ruleSet!.appliedDisjunctively ? " OR " : " AND ")
        : undefined;
      collected.push({
        id: node.id,
        handle: node.handle,
        title: node.title,
        descriptionHtml: node.descriptionHtml,
        productCount: node.productsCount?.count ?? 0,
        type: isSmart ? "smart" : "manual",
        condition: conditionText
      });
    }

    if (!data.collections.pageInfo.hasNextPage) break;
    cursor = data.collections.pageInfo.endCursor;
  }
  return collected;
}

// ─── Media (upload / update / delete) ─────────────────────────────────────

const STAGED_UPLOADS_CREATE_MUTATION = `#graphql
mutation StagedUploadsCreate($input: [StagedUploadInput!]!) {
  stagedUploadsCreate(input: $input) {
    stagedTargets {
      url
      resourceUrl
      parameters { name value }
    }
    userErrors { field message }
  }
}
`;

const PRODUCT_CREATE_MEDIA_MUTATION = `#graphql
mutation ProductCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
  productCreateMedia(productId: $productId, media: $media) {
    media { alt mediaContentType status ... on MediaImage { id image { url } } }
    mediaUserErrors { field message code }
  }
}
`;

const PRODUCT_UPDATE_MEDIA_MUTATION = `#graphql
mutation ProductUpdateMedia($productId: ID!, $media: [UpdateMediaInput!]!) {
  productUpdateMedia(productId: $productId, media: $media) {
    media { alt ... on MediaImage { id image { url } } }
    mediaUserErrors { field message code }
  }
}
`;

const PRODUCT_DELETE_MEDIA_MUTATION = `#graphql
mutation ProductDeleteMedia($productId: ID!, $mediaIds: [ID!]!) {
  productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
    deletedMediaIds
    product { id }
    mediaUserErrors { field message code }
  }
}
`;

export async function createStagedUploads(
  brand: string,
  input: {
    input: { filename: string; mimeType: string; resource: "IMAGE" | "FILE" | "VIDEO"; httpMethod?: "POST" | "PUT"; fileSize?: string }[];
  }
) {
  return adminGraphqlFor(brand, STAGED_UPLOADS_CREATE_MUTATION, input);
}

export async function createProductMedia(
  brand: string,
  input: {
    productId: string;
    media: { originalSource: string; alt?: string; mediaContentType: "IMAGE" | "VIDEO" | "EXTERNAL_VIDEO" | "MODEL_3D" }[];
  }
) {
  return adminGraphqlFor(brand, PRODUCT_CREATE_MEDIA_MUTATION, input);
}

export async function updateProductMedia(
  brand: string,
  input: { productId: string; media: { id: string; alt?: string; previewImageSource?: string }[] }
) {
  return adminGraphqlFor(brand, PRODUCT_UPDATE_MEDIA_MUTATION, input);
}

export async function deleteProductMedia(
  brand: string,
  input: { productId: string; mediaIds: string[] }
) {
  return adminGraphqlFor(brand, PRODUCT_DELETE_MEDIA_MUTATION, input);
}

// ─── Metafield Definitions ────────────────────────────────────────────────

const METAFIELD_DEFINITION_CREATE_MUTATION = `#graphql
mutation MetafieldDefinitionCreate($definition: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $definition) {
    createdDefinition { id name namespace key type { name } ownerType }
    userErrors { field message code }
  }
}
`;

export type MetafieldDefinitionInput = {
  name: string;
  namespace: string;
  key: string;
  description?: string;
  type: string;
  ownerType: "PRODUCT" | "PRODUCTVARIANT" | "COLLECTION" | "CUSTOMER" | "ORDER";
  pin?: boolean;
  visibleToStorefrontApi?: boolean;
  validations?: { name: string; value: string }[];
};

export async function createMetafieldDefinition(
  brand: string,
  definition: MetafieldDefinitionInput
) {
  return adminGraphqlFor(brand, METAFIELD_DEFINITION_CREATE_MUTATION, { definition });
}

// ─── Metaobjects ──────────────────────────────────────────────────────────

const METAOBJECT_CREATE_MUTATION = `#graphql
mutation MetaobjectCreate($metaobject: MetaobjectCreateInput!) {
  metaobjectCreate(metaobject: $metaobject) {
    metaobject { id handle type fields { key value } }
    userErrors { field message code }
  }
}
`;

const METAOBJECT_UPDATE_MUTATION = `#graphql
mutation MetaobjectUpdate($id: ID!, $metaobject: MetaobjectUpdateInput!) {
  metaobjectUpdate(id: $id, metaobject: $metaobject) {
    metaobject { id handle type fields { key value } }
    userErrors { field message code }
  }
}
`;

export async function createMetaobject(
  brand: string,
  input: {
    type: string;
    handle?: string;
    fields: { key: string; value: string }[];
  }
) {
  return adminGraphqlFor(brand, METAOBJECT_CREATE_MUTATION, { metaobject: input });
}

export async function updateMetaobject(
  brand: string,
  input: {
    id: string;
    fields: { key: string; value: string }[];
  }
) {
  return adminGraphqlFor(brand, METAOBJECT_UPDATE_MUTATION, {
    id: input.id,
    metaobject: { fields: input.fields }
  });
}

// ─── Markets / Currency (§9) ──────────────────────────────────────────────

const PRICE_LIST_CREATE_MUTATION = `#graphql
mutation PriceListCreate($input: PriceListCreateInput!) {
  priceListCreate(input: $input) {
    priceList { id name currency }
    userErrors { field message code }
  }
}
`;

const PRICE_LIST_FIXED_PRICES_ADD_MUTATION = `#graphql
mutation PriceListFixedPricesAdd($priceListId: ID!, $prices: [PriceListPriceInput!]!) {
  priceListFixedPricesAdd(priceListId: $priceListId, prices: $prices) {
    prices { variant { id } price { amount currencyCode } compareAtPrice { amount currencyCode } }
    userErrors { field message code }
  }
}
`;

const PUBLICATION_CREATE_MUTATION = `#graphql
mutation PublicationCreate($input: PublicationCreateInput!) {
  publicationCreate(input: $input) {
    publication { id name }
    userErrors { field message }
  }
}
`;

const PUBLICATION_UPDATE_MUTATION = `#graphql
mutation PublicationUpdate($id: ID!, $input: PublicationUpdateInput!) {
  publicationUpdate(id: $id, input: $input) {
    publication { id name }
    userErrors { field message }
  }
}
`;

/**
 * Verified via introspection against aqua-staging (2025-10):
 *   PriceListCreateInput:
 *     name: String!
 *     currency: CurrencyCode!
 *     parent: PriceListParentCreateInput!   (required — holds the adjustment)
 *     catalogId: ID                         (optional — scopes the price list to a market catalog)
 */
export type PriceListCreateBody = {
  name: string;
  currency: string;
  parent: {
    adjustment: {
      type: "PERCENTAGE_DECREASE" | "PERCENTAGE_INCREASE" | "FIXED_AMOUNT";
      value: number;
    };
  };
  catalogId?: string;
};

export async function createPriceList(brand: string, input: PriceListCreateBody) {
  return adminGraphqlFor(brand, PRICE_LIST_CREATE_MUTATION, { input });
}

export async function addFixedPricesToList(
  brand: string,
  input: { priceListId: string; prices: { variantId: string; price: { amount: string; currencyCode: string }; compareAtPrice?: { amount: string; currencyCode: string } }[] }
) {
  return adminGraphqlFor(brand, PRICE_LIST_FIXED_PRICES_ADD_MUTATION, input);
}

export async function createPublication(
  brand: string,
  input: { catalog?: { id: string }; autoPublish?: boolean; name?: string }
) {
  return adminGraphqlFor(brand, PUBLICATION_CREATE_MUTATION, { input });
}

export async function updatePublication(
  brand: string,
  id: string,
  input: {
    publicationsToAdd?: { publicationId: string }[];
    publicationsToRemove?: string[];
    autoPublish?: boolean;
    name?: string;
  }
) {
  // Strip accidental `id` field — Shopify's PublicationUpdateInput doesn't
  // accept `id`; id is passed as a sibling argument.
  const { ...rest } = input as Record<string, unknown>;
  delete (rest as any).id;
  return adminGraphqlFor(brand, PUBLICATION_UPDATE_MUTATION, { id, input: rest });
}

// ─── Discounts (§10) ──────────────────────────────────────────────────────

const DISCOUNT_AUTOMATIC_BASIC_CREATE_MUTATION = `#graphql
mutation DiscountAutomaticBasicCreate($automaticBasicDiscount: DiscountAutomaticBasicInput!) {
  discountAutomaticBasicCreate(automaticBasicDiscount: $automaticBasicDiscount) {
    automaticDiscountNode {
      id
      automaticDiscount {
        ... on DiscountAutomaticBasic {
          title
          status
          startsAt
          endsAt
        }
      }
    }
    userErrors { field message code }
  }
}
`;

const DISCOUNT_CODE_BASIC_CREATE_MUTATION = `#graphql
mutation DiscountCodeBasicCreate($basicCodeDiscount: DiscountCodeBasicInput!) {
  discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
    codeDiscountNode {
      id
      codeDiscount {
        ... on DiscountCodeBasic {
          title
          status
          startsAt
          endsAt
          codes(first: 1) { nodes { code } }
        }
      }
    }
    userErrors { field message code }
  }
}
`;

/** Shopify's CustomerGets / CustomerSelection / Combines types. */
export type DiscountBasicBody = {
  title: string;
  startsAt: string;
  endsAt?: string | null;
  customerGets: {
    value: { percentage: number } | { discountAmount: { amount: string; appliesOnEachItem: boolean } };
    items: { all: boolean } | { products: { productsToAdd: string[] } } | { collections: { add: string[] } };
  };
  customerSelection?: { all: boolean };
  combinesWith?: { orderDiscounts?: boolean; productDiscounts?: boolean; shippingDiscounts?: boolean };
  minimumRequirement?: {
    quantity?: { greaterThanOrEqualToQuantity: string };
    subtotal?: { greaterThanOrEqualToSubtotal: string };
  } | null;
};

export async function createAutomaticBasicDiscount(
  brand: string,
  body: DiscountBasicBody
) {
  return adminGraphqlFor(brand, DISCOUNT_AUTOMATIC_BASIC_CREATE_MUTATION, {
    automaticBasicDiscount: body
  });
}

export async function createCodeBasicDiscount(
  brand: string,
  body: DiscountBasicBody & { code: string; usageLimit?: number; appliesOncePerCustomer?: boolean }
) {
  return adminGraphqlFor(brand, DISCOUNT_CODE_BASIC_CREATE_MUTATION, {
    basicCodeDiscount: body
  });
}

// ─── Product delete ───────────────────────────────────────────────────────

const PRODUCT_DELETE_MUTATION = `#graphql
mutation ProductDelete($input: ProductDeleteInput!) {
  productDelete(input: $input) {
    deletedProductId
    userErrors { field message }
  }
}
`;

export async function deleteShopifyProduct(
  brand: string,
  input: { id: string }
) {
  return adminGraphqlFor(brand, PRODUCT_DELETE_MUTATION, { input });
}
