import type { KnowledgeBaseDraft, Product } from "../../types.ts";

// ---------------------------------------------------------------------------
// Per-product drafts
// ---------------------------------------------------------------------------

function productRecommendationDraft(product: Product): KnowledgeBaseDraft {
  const concernList = Array.isArray(product.metafields["custom.skin_concerns"]?.value)
    ? (product.metafields["custom.skin_concerns"]?.value as string[])
    : [];

  return {
    id: `kb-${product.id}-recommendation`,
    section: "product_recommendations",
    title: `${product.title.value} recommendation FAQ`,
    question: `Who should use ${product.title.value}?`,
    answer: `${product.title.value} is suited for shoppers looking for support with ${concernList.join(", ") || "their routine goals"}.`,
    linkedProductIds: [product.id],
    reviewRequirement: "pre_apply_approval"
  };
}

function routineGuideDraft(product: Product): KnowledgeBaseDraft {
  const timeOfUse = product.metafields["custom.time_of_use"]?.value as string | undefined;
  const routineLabels = Array.isArray(product.metafields["custom.routine_labels"]?.value)
    ? (product.metafields["custom.routine_labels"]?.value as string[])
    : [];

  const timingNote = timeOfUse
    ? `Best used ${timeOfUse.toLowerCase()}.`
    : "Consult the product page for recommended timing.";
  const stepNote =
    routineLabels.length > 0
      ? ` It fits into the ${routineLabels.join(" and ")} steps of a routine.`
      : "";

  return {
    id: `kb-${product.id}-routine`,
    section: "routine_guides",
    title: `${product.title.value} routine guide`,
    question: `How should ${product.title.value} fit into a skincare routine?`,
    answer: `${timingNote}${stepNote} Position ${product.title.value} based on its product type and approved usage rules.`,
    linkedProductIds: [product.id],
    reviewRequirement: "pre_apply_approval"
  };
}

function ingredientDraft(product: Product): KnowledgeBaseDraft | null {
  const freeFrom = Array.isArray(product.metafields["custom.free_from"]?.value)
    ? (product.metafields["custom.free_from"]?.value as string[])
    : [];
  const skinConcerns = Array.isArray(product.metafields["custom.skin_concerns"]?.value)
    ? (product.metafields["custom.skin_concerns"]?.value as string[])
    : [];

  if (skinConcerns.length === 0 && freeFrom.length === 0) return null;

  const concernPart =
    skinConcerns.length > 0
      ? `formulated to address ${skinConcerns.join(", ")}`
      : "formulated for skin support";
  const freeFromPart =
    freeFrom.length > 0
      ? ` It is free from ${freeFrom.join(", ")}.`
      : "";

  return {
    id: `kb-${product.id}-ingredients`,
    section: "ingredients",
    title: `${product.title.value} ingredients FAQ`,
    question: `What are the key ingredients in ${product.title.value} and what are they free from?`,
    answer: `${product.title.value} is ${concernPart}.${freeFromPart} Review the full ingredient list on the product page before publishing this answer.`,
    linkedProductIds: [product.id],
    reviewRequirement: "pre_apply_approval"
  };
}

// ---------------------------------------------------------------------------
// Shared / brand-level drafts
// ---------------------------------------------------------------------------

function brandStoryDraft(): KnowledgeBaseDraft {
  return {
    id: "kb-brand-story",
    section: "brand_story",
    title: "Brand story FAQ",
    question: "What does the brand stand for?",
    answer:
      "Draft brand story content should align with the approved Our Story page and verified certifications.",
    linkedProductIds: [],
    reviewRequirement: "pre_apply_approval"
  };
}

function offersDraft(): KnowledgeBaseDraft {
  return {
    id: "kb-offers",
    section: "offers_discounts",
    title: "Current offers and discounts",
    question: "What offers are currently active?",
    answer:
      "Discount content should be synced from active discount workflows after review.",
    linkedProductIds: [],
    reviewRequirement: "pre_apply_approval"
  };
}

function certificationsDraft(): KnowledgeBaseDraft {
  return {
    id: "kb-certifications",
    section: "certifications",
    title: "Brand certifications and claims FAQ",
    question: "Is the brand cruelty-free, dermatologically tested, and toxin-safe?",
    answer:
      "Certification and claims content must be sourced from approved brand documentation and reviewed by the compliance team before publishing. Do not auto-apply this draft.",
    linkedProductIds: [],
    reviewRequirement: "manual_only"
  };
}

function shippingPolicyDraft(): KnowledgeBaseDraft {
  return {
    id: "kb-shipping",
    section: "shipping_policies",
    title: "Shipping and delivery FAQ",
    question: "How long does delivery take and what are the shipping charges?",
    answer:
      "Shipping policy content should be sourced from the brand's official policy page and reviewed before publishing. Include delivery timelines, free shipping thresholds, and COD availability.",
    linkedProductIds: [],
    reviewRequirement: "pre_apply_approval"
  };
}

function returnsPolicyDraft(): KnowledgeBaseDraft {
  return {
    id: "kb-returns",
    section: "shipping_policies",
    title: "Returns and refunds FAQ",
    question: "How do I return a product and get a refund?",
    answer:
      "Return and refund information must be sourced from the brand's approved returns documentation. Include eligible return window, condition requirements, and refund method.",
    linkedProductIds: [],
    reviewRequirement: "pre_apply_approval"
  };
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export function buildKnowledgeBaseDrafts(products: Product[]): KnowledgeBaseDraft[] {
  const sharedDrafts: KnowledgeBaseDraft[] = [
    brandStoryDraft(),
    offersDraft(),
    certificationsDraft(),
    shippingPolicyDraft(),
    returnsPolicyDraft()
  ];

  const productDrafts = products.flatMap((product) => {
    const drafts: KnowledgeBaseDraft[] = [
      productRecommendationDraft(product),
      routineGuideDraft(product)
    ];
    const ingredient = ingredientDraft(product);
    if (ingredient) drafts.push(ingredient);
    return drafts;
  });

  return [...sharedDrafts, ...productDrafts];
}
