// Rule-based content evaluators. Replace the heuristic "fallback + 10"
// confidence with a calibrated 0-100 score derived from format compliance,
// length budgets, required slots, and prohibited language. Used by every
// generator in ai.ts.

import type { Product } from "../../types.ts";

const FLUFF_WORDS = [
  "magical", "luxurious", "luscious", "heavenly", "perfect", "perfection",
  "ultimate", "best ever", "amazing", "incredible", "unmatched", "miracle",
  "world-class", "transformative", "life-changing", "flawless"
];

const PRODUCT_TYPE_WORDS = [
  "moisturizer", "moisturiser", "sunscreen", "face wash", "cleanser",
  "serum", "toner", "mask", "scrub", "exfoliator", "oil", "mist", "foam",
  "gel", "cream", "lotion", "balm", "stick", "shampoo", "conditioner",
  "body wash", "body lotion", "body butter", "night gel", "day cream",
  "eye cream", "lip balm", "primer", "essence"
];

const SECTION_HEADERS = [
  /<h4[^>]*>\s*Suitable for/i,
  /<h4[^>]*>\s*Key actives/i,
  /<h4[^>]*>\s*Free from/i,
  /<h4[^>]*>\s*Certifications/i,
  /<h4[^>]*>\s*How to use/i,
  /<h4[^>]*>\s*Pairs well with/i
];

function countFluff(text: string): number {
  const lower = text.toLowerCase();
  return FLUFF_WORDS.reduce((n, w) => (lower.includes(w) ? n + 1 : n), 0);
}

function hasBrand(text: string, brand: string): boolean {
  if (!brand) return true;
  return text.toLowerCase().includes(brand.toLowerCase());
}

function hasProductType(text: string): boolean {
  const lower = text.toLowerCase();
  return PRODUCT_TYPE_WORDS.some((w) => lower.includes(w));
}

function productHasSize(product: Product): boolean {
  const t = product.title?.value ?? "";
  return /\d+\s*(ml|g|kg|l|oz|fl\s*oz|pcs|count)\b/i.test(t);
}

function productHasAudience(product: Product): boolean {
  return !!(product.metafields?.["custom.suitable-for-skin-type"]?.value
    || product.metafields?.["custom.skin_concerns"]?.value
    || product.metafields?.["shopify.suitable-for-skin-type"]?.value);
}

// ─── Title ──────────────────────────────────────────────────────────────

export function evaluateTitle(text: string, product: Product): number {
  if (!text || !text.trim()) return 0;
  let score = 0;

  // Length budget — strict cap at 150
  if (text.length <= 150) score += 20;
  else if (text.length <= 170) score += 10;

  // Brand
  if (hasBrand(text, product.vendor)) score += 20;

  // Product type word
  if (hasProductType(text)) score += 20;

  // Size — if product has size in title, expect it in the proposed title
  if (productHasSize(product)) {
    if (/\d+\s*(ml|g|kg|l|oz|fl\s*oz|pcs|count)\b/i.test(text)) score += 15;
  } else {
    score += 15; // product has no size signal, free points
  }

  // Audience clause — "for <skin type/concern>"
  if (productHasAudience(product)) {
    if (/\bfor\s+[A-Z][a-z]+(?:\s+\w+)*\s*(skin|concerns?|type)?/i.test(text)) score += 15;
  } else {
    score += 15;
  }

  // Fluff penalty
  const fluff = countFluff(text);
  if (fluff === 0) score += 10;
  else if (fluff === 1) score += 5;

  return Math.min(100, Math.max(0, score));
}

// ─── Description (single product) ───────────────────────────────────────

export function evaluateDescription(text: string): number {
  if (!text || !text.trim()) return 0;
  let score = 0;

  // 7-section coverage — count how many of the 6 optional headers appear
  // (hero is always implicit, not counted)
  const headersFound = SECTION_HEADERS.reduce((n, re) => (re.test(text) ? n + 1 : n), 0);
  score += Math.min(30, headersFound * 6); // 5 of 6 = 30

  // Opens with <p> (hero benefit), not <h4>
  if (/^\s*<p[^>]*>/i.test(text)) score += 10;

  // Length budget — under 1500 chars
  if (text.length <= 1500) score += 15;
  else if (text.length <= 2000) score += 7;

  // Forbidden HTML
  if (!/<h1|<h2|<h3/i.test(text)) score += 15;
  if (!/<script|<iframe|style\s*=/i.test(text)) score += 15;

  // Fluff penalty
  const fluff = countFluff(text);
  if (fluff === 0) score += 15;
  else if (fluff <= 2) score += 8;

  return Math.min(100, Math.max(0, score));
}

// ─── Combo / kit description ────────────────────────────────────────────

export function evaluateComboDescription(text: string): number {
  if (!text || !text.trim()) return 0;
  let score = 0;

  // Component list — <ol> with <li> children, or explicit "includes:"
  if (/<ol[^>]*>[\s\S]*<li/i.test(text)) score += 25;
  else if (/\bincludes\b/i.test(text)) score += 12;

  // Required phrases
  if (/Combined benefit/i.test(text)) score += 20;
  if (/Best for/i.test(text)) score += 20;
  if (/Save\s+\d+\s*%/i.test(text)) score += 15;

  // Length budget
  if (text.length <= 1500) score += 10;
  else if (text.length <= 2000) score += 5;

  // Forbidden HTML
  if (!/<h1|<h2|<h3/i.test(text)) score += 10;

  return Math.min(100, Math.max(0, score));
}

// ─── SEO title (≤60 chars, brand at end) ────────────────────────────────

export function evaluateSeoTitle(text: string, product: Product): number {
  if (!text || !text.trim()) return 0;
  let score = 0;

  if (text.length <= 60 && text.length >= 30) score += 30;
  else if (text.length <= 70) score += 15;

  if (hasBrand(text, product.vendor)) score += 20;
  if (/\|/.test(text) || /,\s*\w+\s*$/.test(text)) score += 10;

  // Concrete query language — concern or concentration
  if (/\b(\d+%|spf\s*\d+|pa\+{1,4}|acne|pigmentation|dry|oily|sensitive|combination|dark spots?)\b/i.test(text)) {
    score += 25;
  }

  const fluff = countFluff(text);
  if (fluff === 0) score += 15;
  else if (fluff === 1) score += 7;

  return Math.min(100, Math.max(0, score));
}

// ─── SEO description (140-160 chars) ────────────────────────────────────

export function evaluateSeoDescription(text: string, product: Product): number {
  if (!text || !text.trim()) return 0;
  let score = 0;

  if (text.length >= 140 && text.length <= 160) score += 35;
  else if (text.length >= 130 && text.length <= 170) score += 20;
  else if (text.length <= 200) score += 10;

  if (hasBrand(text, product.vendor)) score += 20;

  // CTA presence — "shop", "buy", "get", "discover", "try"
  if (/\b(shop|buy|get|discover|try)\b/i.test(text)) score += 20;

  // Concrete benefit
  if (/\b(brighten|hydrat|protect|cleans|smooth|soft|firm|nourish|even tone)/i.test(text)) score += 15;

  const fluff = countFluff(text);
  if (fluff === 0) score += 10;
  else if (fluff === 1) score += 5;

  return Math.min(100, Math.max(0, score));
}
