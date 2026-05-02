import { adminGraphqlFor } from "../shopify/shopify-client.ts";

const TAXONOMY_CATEGORIES_SEARCH = `#graphql
query TaxonomyCategoriesSearch($search: String!, $first: Int!) {
  taxonomy {
    categories(search: $search, first: $first) {
      nodes {
        id
        name
        fullName
        level
        isLeaf
        isArchived
      }
    }
  }
}
`;

const TAXONOMY_CATEGORY_CHILDREN = `#graphql
query TaxonomyCategoryChildren($childrenOf: ID, $first: Int!) {
  taxonomy {
    categories(childrenOf: $childrenOf, first: $first) {
      nodes {
        id
        name
        fullName
        level
        isLeaf
      }
    }
  }
}
`;

export type TaxonomyCategory = {
  id: string;
  name: string;
  fullName: string;
  level: number;
  isLeaf: boolean;
  isArchived?: boolean;
};

export async function searchTaxonomyCategories(
  brand: string,
  search: string,
  first = 20
): Promise<TaxonomyCategory[]> {
  const data = await adminGraphqlFor<{
    taxonomy: { categories: { nodes: TaxonomyCategory[] } };
  }>(brand, TAXONOMY_CATEGORIES_SEARCH, { search, first });
  return data.taxonomy.categories.nodes;
}

export async function listTaxonomyChildren(
  brand: string,
  childrenOf: string | null,
  first = 50
): Promise<TaxonomyCategory[]> {
  const data = await adminGraphqlFor<{
    taxonomy: { categories: { nodes: TaxonomyCategory[] } };
  }>(brand, TAXONOMY_CATEGORY_CHILDREN, { childrenOf, first });
  return data.taxonomy.categories.nodes;
}

const SPT_HINTS: Array<{ match: RegExp; seed: string }> = [
  { match: /sunscreen|spf|uv/i, seed: "Sunscreen" },
  { match: /moisturi[sz]er|cream|lotion/i, seed: "Moisturizer" },
  { match: /serum/i, seed: "Serum" },
  { match: /toner|mist/i, seed: "Toner" },
  { match: /cleanser|face\s*wash|wash/i, seed: "Facial Cleanser" },
  { match: /mask|sheet mask/i, seed: "Mask" },
  { match: /shampoo/i, seed: "Shampoo" },
  { match: /conditioner/i, seed: "Conditioner" },
  { match: /hair\s*(serum|oil)/i, seed: "Hair Oil" },
  { match: /lip\s*(balm|gloss|tint|stick)/i, seed: "Lip Care" },
  { match: /body\s*(lotion|butter|oil|wash)/i, seed: "Body Care" }
];

export async function suggestTaxonomyForProduct(
  brand: string,
  product: { title: string; productType?: string | null; tags: string[] }
): Promise<TaxonomyCategory[]> {
  const haystack = [product.title, product.productType ?? "", product.tags.join(" ")].join(" ").toLowerCase();
  for (const hint of SPT_HINTS) {
    if (hint.match.test(haystack)) {
      const hits = await searchTaxonomyCategories(brand, hint.seed, 10);
      if (hits.length) return hits;
    }
  }
  const fallback = product.productType || product.title.split(" ").slice(0, 3).join(" ");
  return searchTaxonomyCategories(brand, fallback, 10);
}
