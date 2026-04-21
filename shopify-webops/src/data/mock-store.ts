import type { BrandStore, Product } from "../types.ts";

const now = "2026-04-16T10:00:00.000Z";

export const brandStore: BrandStore = {
  id: "store_india_01",
  brandName: "SkinOps India",
  country: "India",
  currency: "INR",
  collections: ["Sunscreen", "Serums", "Moisturisers", "Combos"],
  apps: {
    knowledgeBase: "Shopify Knowledge Base",
    chatbot: "Internal AI Assistant",
    reviews: "Judge.me"
  }
};

export const mockProducts: Product[] = [
  {
    id: "prod_001",
    handle: "ceramide-vitamin-c-sunscreen",
    title: {
      value: "Ceramide & Vitamin C Sunscreen",
      reviewed: true,
      provenance: {
        sourceType: "approved_shopify_data",
        sourceObjectId: "prod_001",
        generatedAt: now,
        lastVerifiedAt: now
      }
    },
    descriptionHtml: {
      value: "<p>Daily sunscreen for brightening and barrier support.</p>",
      reviewed: false,
      provenance: {
        sourceType: "approved_shopify_data",
        sourceObjectId: "prod_001",
        generatedAt: now
      }
    },
    vendor: "SkinOps India",
    productType: {
      value: "Sunscreen",
      reviewed: true,
      provenance: {
        sourceType: "approved_shopify_data",
        sourceObjectId: "prod_001",
        generatedAt: now
      }
    },
    sptCategory: {
      value: "Beauty & Personal Care > Skin Care > Sunscreen",
      reviewed: true,
      provenance: {
        sourceType: "manual_verified",
        sourceObjectId: "prod_001",
        generatedAt: now,
        reviewer: "ops@brand"
      }
    },
    tags: ["sunscreen", "vitamin-c", "ceramide"],
    collections: ["Sunscreen"],
    status: "active",
    images: [
      {
        id: "img_001",
        url: "https://example.com/sunscreen-front.jpg"
      }
    ],
    variants: [
      {
        id: "var_001",
        title: "Default Title",
        sku: "SUN-50G",
        priceInr: 499,
        inventoryQuantity: 42
      }
    ],
    metafields: {
      "custom.skin_concerns": {
        value: ["Dullness", "Sun Protection"],
        reviewed: true,
        provenance: {
          sourceType: "approved_shopify_data",
          sourceObjectId: "prod_001",
          generatedAt: now
        }
      }
    }
  },
  {
    id: "prod_002",
    handle: "kojic-niacinamide-serum",
    title: {
      value: "Kojic Acid Niacinamide Serum",
      reviewed: true,
      provenance: {
        sourceType: "approved_shopify_data",
        sourceObjectId: "prod_002",
        generatedAt: now
      }
    },
    vendor: "SkinOps India",
    tags: ["serum", "kojic-acid", "niacinamide"],
    collections: ["Serums"],
    status: "active",
    images: [
      {
        id: "img_002",
        url: "https://example.com/serum-front.jpg"
      }
    ],
    variants: [
      {
        id: "var_002",
        title: "Default Title",
        sku: "SER-30ML",
        priceInr: 699,
        inventoryQuantity: 18
      }
    ],
    metafields: {}
  },
  {
    id: "prod_003",
    handle: "brightening-duo-combo",
    title: {
      value: "Brightening Duo Combo",
      reviewed: true,
      provenance: {
        sourceType: "approved_shopify_data",
        sourceObjectId: "prod_003",
        generatedAt: now
      }
    },
    vendor: "SkinOps India",
    tags: ["combo", "kit", "brightening"],
    collections: ["Combos"],
    status: "draft",
    images: [
      {
        id: "img_003",
        url: "https://example.com/combo-kit.jpg"
      }
    ],
    variants: [
      {
        id: "var_003",
        title: "Default Title",
        sku: "COMBO-01",
        priceInr: 999,
        inventoryQuantity: 6
      }
    ],
    metafields: {}
  }
];
