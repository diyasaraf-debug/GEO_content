import type { ProductQueueGroup, QueueItem, RiskClass } from './webops-api';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

let _seq = 0;
function qi(
  productId: string,
  field: string,
  current: string,
  proposed: string,
  confidence: number,
  rationale: string,
  daysOld = 1,
): QueueItem {
  _seq++;
  const risk: RiskClass = confidence >= 85 ? 'low' : 'business';
  return {
    id: `mock-${productId}-${field.replace(/[^a-z]/gi, '')}-${_seq}`,
    status: 'pending',
    createdAt: daysAgo(daysOld),
    suggestion: {
      entityId: productId,
      entityType: 'product',
      field,
      currentValue: current,
      proposedValue: proposed,
      riskClass: risk,
      confidence,
      reviewRequirement: confidence >= 85 ? 'optional' : 'required',
      rationale,
    },
  };
}

// ─── Product specs ─────────────────────────────────────────────────────────────

interface MockSpec {
  id: string;
  vendor: string;
  title: string;
  productType: string;
  items: QueueItem[];
}

const SPECS: MockSpec[] = [
  // ── Mamaearth ───────────────────────────────────────────────────────────────
  {
    id: 'mae-p001', vendor: 'Mamaearth',
    title: 'Vitamin C Face Wash with Turmeric', productType: 'Face Wash',
    items: [
      qi('mae-p001', 'seoTitle',
        'Mamaearth Vitamin C Face Wash',
        'Mamaearth Vitamin C Face Wash with Turmeric – Brightening & Purifying | 100ml',
        91, 'Title restructured to include hero ingredient, benefit, and size for better CTR.', 1),
      qi('mae-p001', 'meta_description', '',
        'Shop Mamaearth Vitamin C Face Wash with Turmeric. Brightens skin, reduces dark spots, controls excess oil. Paraben-free & SLS-free. 100ml.',
        88, 'Generated from ingredient profile and product claims. Covers key SEO terms naturally.', 1),
    ],
  },
  {
    id: 'mae-p002', vendor: 'Mamaearth',
    title: 'Onion Hair Oil for Hair Regrowth & Hair Fall Control', productType: 'Hair Oil',
    items: [
      qi('mae-p002', 'image_alt_text', '',
        'Mamaearth Onion Hair Oil with Redensyl for hair regrowth and hair fall control — 250ml bottle on white background',
        93, 'Alt text includes brand, hero ingredient, benefit, and pack details for accessibility + SEO.', 2),
      qi('mae-p002', 'meta_description', 'Mamaearth Onion Hair Oil...',
        'Mamaearth Onion Hair Oil with Redensyl reduces hair fall and promotes regrowth. Dermatologically tested. Free from mineral oils & silicones. 250ml.',
        72, 'Hair fall claim wording needs precise regulatory review before publishing.', 2),
    ],
  },
  {
    id: 'mae-p003', vendor: 'Mamaearth',
    title: 'Ubtan Face Wash with Turmeric & Saffron', productType: 'Face Wash',
    items: [
      qi('mae-p003', 'seoTitle', 'Mamaearth Ubtan Face Wash',
        'Mamaearth Ubtan Face Wash with Turmeric & Saffron – Natural Glow | 100ml',
        89, 'Added hero ingredients and primary benefit to differentiate from other face washes.', 1),
      qi('mae-p003', 'skin_concerns', '',
        'Dull skin, Uneven skin tone, Dark spots, Pigmentation',
        95, 'Skin concerns derived from ingredient functions with high certainty.', 1),
    ],
  },
  {
    id: 'mae-p004', vendor: 'Mamaearth',
    title: 'Skin Illuminate Vitamin C Face Serum', productType: 'Serum',
    items: [
      qi('mae-p004', 'descriptionHtml', '',
        '<p>Mamaearth Skin Illuminate Vitamin C Serum brightens skin tone and reduces dark spots with 20% Vitamin C and Turmeric Extract. Lightweight, fast-absorbing formula suitable for all skin types.</p>',
        68, 'Vitamin C % claim requires verification against packaging before publication.', 3),
      qi('mae-p004', 'seoTitle', '',
        'Mamaearth Skin Illuminate Vitamin C Face Serum – Brightening & Anti-Dark Spot | 30ml',
        90, 'Title follows brand-product-benefit-size format for catalog consistency.', 3),
    ],
  },
  {
    id: 'mae-p005', vendor: 'Mamaearth',
    title: 'Bye Bye Blemishes Face Cream', productType: 'Face Cream',
    items: [
      qi('mae-p005', 'meta_description', '',
        'Mamaearth Bye Bye Blemishes Cream with Vitamin C & Mulberry Extract. Reduces blemishes, dark spots, and pigmentation. Paraben-free. 30g.',
        91, 'Standard meta description following product page SEO template.', 1),
      qi('mae-p005', 'key_ingredients', '',
        'Vitamin C, Mulberry Extract, Peach Extract',
        86, 'Ingredients extracted from product label via OCR with high confidence.', 1),
    ],
  },
  {
    id: 'mae-p006', vendor: 'Mamaearth',
    title: 'Onion Black Seed Shampoo', productType: 'Shampoo',
    items: [
      qi('mae-p006', 'seoTitle', 'Mamaearth Onion Shampoo',
        'Mamaearth Onion Black Seed Shampoo – Anti Hair Fall with Kalonji | 250ml',
        87, 'Differentiates from Onion Hair Oil by format and Kalonji callout.', 2),
      qi('mae-p006', 'image_alt_text', '',
        'Mamaearth Onion Black Seed Shampoo 250ml bottle for hair fall control',
        92, 'Generated from product image and title. Packaging verified.', 2),
    ],
  },
  {
    id: 'mae-p007', vendor: 'Mamaearth',
    title: 'Aloe Vera Gel for Face & Hair', productType: 'Gel',
    items: [
      qi('mae-p007', 'meta_description', '',
        'Mamaearth Aloe Vera Gel – 100% pure aloe for moisturising face, hair, and body. Soothes sunburn, reduces acne. No parabens, no artificial fragrance. 150ml.',
        94, 'High-confidence multi-use product description based on positioning and ingredients.', 1),
      qi('mae-p007', 'skin_concerns', '',
        'Dryness, Sunburn, Acne, Irritation',
        91, 'Skin concerns matched to Aloe Vera clinical benefits.', 1),
    ],
  },
  {
    id: 'mae-p008', vendor: 'Mamaearth',
    title: 'Daily Moisturising Lotion SPF 20', productType: 'Moisturiser',
    items: [
      qi('mae-p008', 'seoTitle', 'Mamaearth Moisturising Lotion',
        'Mamaearth Daily Moisturising Lotion with SPF 20 – Lightweight Sun Protection | 100ml',
        85, 'Title enhanced with SPF claim. SPF value verified from packaging.', 2),
      qi('mae-p008', 'skin_concerns', '',
        'Dry skin, Dullness, Sun damage',
        76, 'Lower confidence on "Sun damage" — needs clinical validation before publishing.', 2),
    ],
  },

  // ── The Derma Co. ──────────────────────────────────────────────────────────
  {
    id: 'tdc-p001', vendor: 'The Derma Co.',
    title: '1% Salicylic Acid Face Wash', productType: 'Face Wash',
    items: [
      qi('tdc-p001', 'seoTitle', 'The Derma Co. Salicylic Acid Face Wash',
        'The Derma Co. 1% Salicylic Acid Face Wash – Acne Control & Pore Cleansing | 100ml',
        92, 'Percentage in title improves search precision for ingredient-aware buyers.', 1),
      qi('tdc-p001', 'meta_description', '',
        'The Derma Co. 1% Salicylic Acid Face Wash deeply cleanses pores, controls acne and blackheads. Dermatologist-tested. Suitable for oily & acne-prone skin. 100ml.',
        90, 'Follows brand template: ingredient first, claims, skin type, size.', 1),
    ],
  },
  {
    id: 'tdc-p002', vendor: 'The Derma Co.',
    title: '10% Niacinamide Face Serum', productType: 'Serum',
    items: [
      qi('tdc-p002', 'descriptionHtml', '',
        '<p>The Derma Co. 10% Niacinamide Face Serum minimises pores, controls excess sebum, and fades post-acne marks. Formulated with Zinc PCA for enhanced efficacy on oily skin.</p>',
        88, 'Description derived from brand positioning and clinical ingredient data.', 1),
      qi('tdc-p002', 'skin_concerns', 'Pores, Acne',
        'Large pores, Excess sebum, Post-acne marks, Uneven texture',
        93, 'Skin concerns aligned with Niacinamide mechanism of action.', 1),
      qi('tdc-p002', 'image_alt_text', '',
        'The Derma Co. 10% Niacinamide Face Serum 30ml dropper bottle – pore-minimising and oil control',
        91, 'Alt text generated from product image and title for SEO and accessibility.', 1),
    ],
  },
  {
    id: 'tdc-p003', vendor: 'The Derma Co.',
    title: 'Hyaluronic + PGA 2% Moisturizer', productType: 'Moisturiser',
    items: [
      qi('tdc-p003', 'seoTitle', 'The Derma Co. Hyaluronic Moisturizer',
        'The Derma Co. Hyaluronic Acid + PGA 2% Face Moisturizer – Deep Hydration | 50g',
        86, 'Both actives in title. PGA differentiates from generic HA moisturisers.', 2),
      qi('tdc-p003', 'meta_description', '',
        'The Derma Co. Hyaluronic Acid + PGA 2% Moisturizer provides 72-hour hydration, strengthens skin barrier, and plumps fine lines. For all skin types.',
        74, '"72-hour hydration" claim needs verification from clinical study data before approval.', 2),
    ],
  },
  {
    id: 'tdc-p004', vendor: 'The Derma Co.',
    title: '2% Kojic Acid & Alpha Arbutin Face Serum', productType: 'Serum',
    items: [
      qi('tdc-p004', 'seoTitle', '',
        'The Derma Co. 2% Kojic Acid & Alpha Arbutin Serum – Targeted Hyperpigmentation | 30ml',
        89, 'Both actives included for ingredient-aware buyers searching pigmentation serums.', 1),
      qi('tdc-p004', 'key_ingredients', 'Kojic Acid',
        'Kojic Acid 2%, Alpha Arbutin, Niacinamide, Vitamin C Derivative',
        95, 'Ingredient list verified from product formulation spec sheet.', 1),
    ],
  },
  {
    id: 'tdc-p005', vendor: 'The Derma Co.',
    title: 'Ceramide & Hyaluronic Barrier Moisturizer', productType: 'Moisturiser',
    items: [
      qi('tdc-p005', 'meta_description', '',
        'The Derma Co. Ceramide & Hyaluronic Acid Barrier Repair Moisturizer strengthens compromised skin barriers, locks in moisture, and soothes irritation. Fragrance-free. 50g.',
        91, 'Covers barrier-repair category claims with fragrance-free callout.', 2),
    ],
  },
  {
    id: 'tdc-p006', vendor: 'The Derma Co.',
    title: '5% Vitamin C Face Serum', productType: 'Serum',
    items: [
      qi('tdc-p006', 'seoTitle', 'The Derma Co. Vitamin C Serum',
        'The Derma Co. 5% Vitamin C + E & Ferulic Acid Face Serum – Brightening & Anti-Ageing | 30ml',
        90, 'Co-actives (Vit E + Ferulic) added for ingredient-aware search. Common high-intent query.', 1),
      qi('tdc-p006', 'image_alt_text', '',
        'The Derma Co. 5% Vitamin C Face Serum 30ml in amber glass dropper bottle on white background',
        93, 'Alt text describes product packaging accurately from image analysis.', 1),
    ],
  },
  {
    id: 'tdc-p007', vendor: 'The Derma Co.',
    title: 'SPF 60 PA++++ Broad Spectrum Sunscreen', productType: 'Sunscreen',
    items: [
      qi('tdc-p007', 'meta_description', '',
        'The Derma Co. SPF 60 PA++++ Sunscreen offers broad-spectrum UVA/UVB protection. Lightweight, non-greasy. Water resistant. Suitable for all skin types. 50g.',
        88, 'PA++++ and SPF values verified from product label. Sunscreen template applied.', 2),
      qi('tdc-p007', 'skin_concerns', 'Sun protection',
        'Sun damage, Photoageing, UV-induced hyperpigmentation, Tanning',
        80, '"Photoageing" claim may require dermatologist endorsement — flagged for review.', 2),
    ],
  },
  {
    id: 'tdc-p008', vendor: 'The Derma Co.',
    title: '1% Retinol Face Serum', productType: 'Serum',
    items: [
      qi('tdc-p008', 'descriptionHtml', '',
        '<p>The Derma Co. 1% Retinol Face Serum accelerates cell turnover, reduces fine lines, and improves skin texture. Buffered with Bakuchiol for reduced irritation. Start every third night.</p>',
        63, 'Retinol % claim and usage instructions need pharmacist/dermat validation. Do not approve without sign-off.', 3),
      qi('tdc-p008', 'seoTitle', '',
        'The Derma Co. 1% Retinol Face Serum – Anti-Ageing & Texture Refinement | 30ml',
        91, 'Title format consistent with serum range. Retinol % is factual from formulation.', 3),
    ],
  },

  // ── Aqualogica ────────────────────────────────────────────────────────────
  {
    id: 'aql-p001', vendor: 'Aqualogica',
    title: 'Glow+ Facewash with Papaya & Niacinamide', productType: 'Face Wash',
    items: [
      qi('aql-p001', 'seoTitle', 'Aqualogica Glow Facewash',
        'Aqualogica Glow+ Facewash with Papaya & 2% Niacinamide – Brightening | 150ml',
        87, 'Niacinamide percentage added for ingredient transparency, key to brand positioning.', 1),
      qi('aql-p001', 'meta_description', '',
        'Aqualogica Glow+ Facewash with Papaya Enzymes and 2% Niacinamide gently exfoliates, brightens skin tone, and reduces dark spots. Paraben-free. pH-balanced. 150ml.',
        90, 'Meta description covers key claims, ingredients, and product attributes concisely.', 1),
    ],
  },
  {
    id: 'aql-p002', vendor: 'Aqualogica',
    title: 'Hydrate+ Moisturiser with Hyaluronic Acid & Ceramides', productType: 'Moisturiser',
    items: [
      qi('aql-p002', 'descriptionHtml', '',
        '<p>Aqualogica Hydrate+ Moisturiser delivers intense hydration with Hyaluronic Acid and Ceramides. Lightweight, non-comedogenic formula absorbed in seconds. Suitable for all skin types including sensitive skin.</p>',
        92, 'Non-comedogenic claim verified from formulation. Aligns with hydration positioning.', 1),
      qi('aql-p002', 'skin_concerns', '',
        'Dehydration, Dry patches, Compromised skin barrier, Sensitivity',
        88, 'Concerns matched to Hyaluronic Acid and Ceramide clinical benefits.', 1),
    ],
  },
  {
    id: 'aql-p003', vendor: 'Aqualogica',
    title: 'Radiance+ Sunscreen SPF 50 PA+++', productType: 'Sunscreen',
    items: [
      qi('aql-p003', 'seoTitle', 'Aqualogica Sunscreen SPF50',
        'Aqualogica Radiance+ Sunscreen SPF 50 PA+++ with Papaya & Niacinamide – Brightening Sun Protection | 50g',
        86, 'Dual-purpose positioning (protection + glow) key for acquisition queries.', 2),
      qi('aql-p003', 'meta_description', '',
        'Aqualogica Radiance+ Sunscreen SPF 50 PA+++ with Papaya Extract and Niacinamide. Protects from UVA/UVB, brightens skin, controls shine. Lightweight. 50g.',
        88, 'SPF/PA ratings, ingredients, and unique benefit point all covered.', 2),
    ],
  },
  {
    id: 'aql-p004', vendor: 'Aqualogica',
    title: 'Glow+ Dewy Sunscreen SPF 50 PA+++', productType: 'Sunscreen',
    items: [
      qi('aql-p004', 'image_alt_text', '',
        'Aqualogica Glow+ Dewy Sunscreen SPF 50 PA+++ 50g tube in mint green packaging',
        94, 'Generated from product image. Colour and format verified.', 1),
      qi('aql-p004', 'meta_description', '',
        'Aqualogica Glow+ Dewy Sunscreen SPF 50 PA+++ gives a natural dewy finish while protecting from UVA/UVB. Infused with Papaya for a healthy glow. Non-greasy. 50g.',
        91, 'Dewy finish benefit confirmed from brand product page.', 1),
    ],
  },
  {
    id: 'aql-p005', vendor: 'Aqualogica',
    title: 'Clarity+ Exfoliating Toner with AHA & BHA', productType: 'Toner',
    items: [
      qi('aql-p005', 'seoTitle', 'Aqualogica Clarity Toner',
        'Aqualogica Clarity+ Exfoliating Toner with AHA 5% & BHA 1% – Pore Refining | 100ml',
        88, 'AHA/BHA percentages added to attract ingredient-aware buyers.', 2),
      qi('aql-p005', 'descriptionHtml', '',
        '<p>Aqualogica Clarity+ Toner with AHA 5% and BHA 1% exfoliates dead skin cells, unclogs pores, and improves texture. Use 2-3 times a week. Not recommended for sensitive skin.</p>',
        66, 'AHA% claim requires lab sheet verification. Sensitive skin warning needs clinical sign-off.', 2),
    ],
  },
  {
    id: 'aql-p006', vendor: 'Aqualogica',
    title: 'Glow+ Foaming Cleanser with Papaya', productType: 'Face Wash',
    items: [
      qi('aql-p006', 'meta_description', '',
        'Aqualogica Glow+ Foaming Cleanser with Papaya Enzymes gently removes impurities and brightens dull skin. Sulphate-free, dermatologically tested. For all skin types. 150ml.',
        93, 'Description template applied consistently across Glow+ range.', 1),
      qi('aql-p006', 'skin_concerns', '',
        'Dull skin, Clogged pores, Uneven texture',
        90, 'Skin concerns matched to Papaya enzyme exfoliation benefits.', 1),
    ],
  },

  // ── Dr. Sheth's ──────────────────────────────────────────────────────────
  {
    id: 'drs-p001', vendor: "Dr. Sheth's",
    title: "Dr. Sheth's Cica & Ceramide Calming Toner", productType: 'Toner',
    items: [
      qi('drs-p001', 'seoTitle', "Dr. Sheth's Cica Toner",
        "Dr. Sheth's Cica & Ceramide Calming Toner – Barrier Repair & Redness Relief | 200ml",
        90, '"Barrier Repair & Redness Relief" added as primary search intents for Cica products.', 1),
      qi('drs-p001', 'meta_description', '',
        "Dr. Sheth's Cica & Ceramide Calming Toner soothes redness, repairs skin barrier, and hydrates sensitive skin. Alcohol-free. Suitable for reactive skin. 200ml.",
        87, 'Covers calming positioning and key claims with alcohol-free callout.', 1),
    ],
  },
  {
    id: 'drs-p002', vendor: "Dr. Sheth's",
    title: "Dr. Sheth's Basic Sunscreen SPF 30 PA+++", productType: 'Sunscreen',
    items: [
      qi('drs-p002', 'seoTitle', "Dr. Sheth's Sunscreen",
        "Dr. Sheth's Basic Sunscreen SPF 30 PA+++ – Everyday Matte Sun Protection | 50g",
        88, 'Matte finish and SPF/PA values added to title for sunscreen query matching.', 2),
      qi('drs-p002', 'image_alt_text', '',
        "Dr. Sheth's Basic Sunscreen SPF 30 PA+++ 50g white tube against neutral background",
        91, 'Alt text from product image with verified packaging colour and size.', 2),
    ],
  },
  {
    id: 'drs-p003', vendor: "Dr. Sheth's",
    title: "Dr. Sheth's Daily Moisturiser with Hyaluronic Acid", productType: 'Moisturiser',
    items: [
      qi('drs-p003', 'meta_description', '',
        "Dr. Sheth's Daily Moisturiser with Hyaluronic Acid provides lasting hydration for normal to dry skin. Lightweight, absorbs quickly. No alcohol or parabens. 50g.",
        85, 'Skin type claim verified from product specification. Template applied.', 2),
      qi('drs-p003', 'skin_concerns', '',
        'Dry skin, Dehydration, Rough texture',
        89, 'Skin concerns matched to Hyaluronic Acid moisturiser benefits.', 2),
    ],
  },
  {
    id: 'drs-p004', vendor: "Dr. Sheth's",
    title: "Dr. Sheth's Vitamin C & Niacinamide Brightening Serum", productType: 'Serum',
    items: [
      qi('drs-p004', 'descriptionHtml', '',
        "<p>Dr. Sheth's Vitamin C & Niacinamide Brightening Serum brightens skin tone, fades dark spots, and minimises pores. A powerhouse dual-active formula for visible luminosity in 4 weeks.</p>",
        77, '"Visible luminosity in 4 weeks" is a time-bound claim requiring clinical trial reference before approval.', 1),
      qi('drs-p004', 'seoTitle', '',
        "Dr. Sheth's Vitamin C & Niacinamide Brightening Serum – Dark Spot Reduction | 30ml",
        92, "Consistent format across Dr. Sheth's serum range. Benefit specific to dual-active.", 1),
    ],
  },
  {
    id: 'drs-p005', vendor: "Dr. Sheth's",
    title: "Dr. Sheth's Papaya & Turmeric Glow Drops", productType: 'Toner',
    items: [
      qi('drs-p005', 'seoTitle', "Dr. Sheth's Glow Drops",
        "Dr. Sheth's Papaya & Turmeric Glow Drops Facial Toner – Radiance Boosting | 100ml",
        86, 'Full product name in title helps differentiate from other glow-range SKUs.', 3),
      qi('drs-p005', 'meta_description', '',
        "Dr. Sheth's Papaya & Turmeric Glow Drops brighten dull skin with natural brightening actives. Lightweight, layerable facial toner for a fresh, dewy complexion. 100ml.",
        89, 'Dewy complexion benefit aligned with product category and brand tone.', 3),
    ],
  },
  {
    id: 'drs-p006', vendor: "Dr. Sheth's",
    title: "Dr. Sheth's Ceramide & Vitamin C Moisturizer", productType: 'Moisturiser',
    items: [
      qi('drs-p006', 'meta_description', '',
        "Dr. Sheth's Ceramide & Vitamin C Moisturizer repairs skin barrier and brightens complexion simultaneously. Rich texture for dry skin. No fragrance. 50g.",
        94, 'Dual-function claim well-supported by ingredient combination. High confidence.', 1),
      qi('drs-p006', 'key_ingredients', '',
        'Ceramide NP, Vitamin C (Ascorbic Acid), Niacinamide, Hyaluronic Acid',
        90, 'Ingredients extracted from INCI list with high accuracy.', 1),
    ],
  },
];

// ─── Public API ───────────────────────────────────────────────────────────────

// Only return items that passed backend eval (confidence >= 85).
// Lower-confidence items are automatically rerun by the backend and won't appear in the queue.
export function getMockQueue(brand?: string): ProductQueueGroup[] {
  const specs = brand ? SPECS.filter(s => s.vendor === brand) : SPECS;
  return specs
    .map(s => {
      const items = s.items.filter(i => i.suggestion.confidence >= 85);
      if (!items.length) return null;
      return {
        productId:     s.id,
        productTitle:  s.title,
        productType:   s.productType,
        itemCount:     items.length,
        avgConfidence: Math.round(items.reduce((sum, i) => sum + i.suggestion.confidence, 0) / items.length),
        items,
      };
    })
    .filter((g): g is ProductQueueGroup => g !== null);
}
