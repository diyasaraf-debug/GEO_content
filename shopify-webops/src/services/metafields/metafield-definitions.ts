import { adminGraphqlFor } from "../shopify/shopify-client.ts";

const METAFIELD_DEFINITIONS_LIST = `#graphql
query MetafieldDefinitions($ownerType: MetafieldOwnerType!, $first: Int!, $after: String) {
  metafieldDefinitions(ownerType: $ownerType, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      name
      namespace
      key
      description
      type { name category }
      ownerType
      pinnedPosition
      access { storefront admin }
      validations { name value type }
    }
  }
}
`;

const METAOBJECT_DEFINITIONS_LIST = `#graphql
query MetaobjectDefinitions($first: Int!, $after: String) {
  metaobjectDefinitions(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      name
      type
      fieldDefinitions {
        key
        name
        required
        type { name category }
      }
    }
  }
}
`;

export type LiveMetafieldDefinition = {
  id: string;
  name: string;
  namespace: string;
  key: string;
  description: string | null;
  type: { name: string; category: string };
  ownerType: string;
  pinnedPosition: number | null;
  access: { storefront: string; admin: string };
  validations: { name: string; value: string; type: string }[];
};

export async function listMetafieldDefinitions(
  brand: string,
  ownerType: "PRODUCT" | "PRODUCTVARIANT" | "COLLECTION" | "CUSTOMER" | "ORDER" = "PRODUCT"
): Promise<LiveMetafieldDefinition[]> {
  const all: LiveMetafieldDefinition[] = [];
  let after: string | null = null;
  do {
    const data = await adminGraphqlFor<{
      metafieldDefinitions: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: LiveMetafieldDefinition[];
      };
    }>(brand, METAFIELD_DEFINITIONS_LIST, { ownerType, first: 100, after });
    all.push(...data.metafieldDefinitions.nodes);
    after = data.metafieldDefinitions.pageInfo.hasNextPage
      ? data.metafieldDefinitions.pageInfo.endCursor
      : null;
  } while (after !== null);
  return all;
}

export type LiveMetaobjectDefinition = {
  id: string;
  name: string;
  type: string;
  fieldDefinitions: {
    key: string;
    name: string;
    required: boolean;
    type: { name: string; category: string };
  }[];
};

export async function listMetaobjectDefinitions(
  brand: string
): Promise<LiveMetaobjectDefinition[]> {
  const all: LiveMetaobjectDefinition[] = [];
  let after: string | null = null;
  do {
    const data = await adminGraphqlFor<{
      metaobjectDefinitions: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: LiveMetaobjectDefinition[];
      };
    }>(brand, METAOBJECT_DEFINITIONS_LIST, { first: 100, after });
    all.push(...data.metaobjectDefinitions.nodes);
    after = data.metaobjectDefinitions.pageInfo.hasNextPage
      ? data.metaobjectDefinitions.pageInfo.endCursor
      : null;
  } while (after !== null);
  return all;
}
