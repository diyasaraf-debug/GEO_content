import type { Product, ProductImage } from "../../types.ts";
import { resolveBrandVoice, type BrandVoice } from "../../config/brand-voice.ts";
import {
  runComplianceChecks,
  runIngredientConflictCheck,
  type ComplianceWarning
} from "../../config/compliance.ts";
import { generateWithGemini, type GeminiPayload } from "./gemini-node.ts";
import { computeCacheKey, getCachedDraft, putCachedDraft } from "./ai-cache.ts";
import { resolveTemplate, type ContentField } from "./content-templates.ts";
import {
  evaluateComboDescription,
  evaluateDescription,
  evaluateSeoDescription,
  evaluateSeoTitle,
  evaluateTitle
} from "./evaluators.ts";

type GeminiWorkerResponse = {
  ok: boolean;
  text?: string;
  model?: string;
  error?: string;
};

type AiDraft = {
  text: string;
  provider: "gemini" | "fallback";
  model: string;
  confidence: number;
  complianceWarnings?: ComplianceWarning[];
};

type ValidatorResult = { ok: true } | { ok: false; retryHint: string };
type Validator = (text: string) => ValidatorResult;

export async function geminiHealth(): Promise<{ ok: boolean; model?: string; error?: string }> {
  const result = await runGeminiWorker({
    prefer_flash: true,
    system: "You are a health-check responder.",
    prompt: "Reply with exactly the word 'ok'."
  });
  if (result.ok && result.text?.trim()) {
    return { ok: true, model: result.model };
  }
  return { ok: false, error: result.error ?? "Empty response" };
}

async function runGeminiWorker(payload: Record<string, unknown>): Promise<GeminiWorkerResponse> {
  const timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS ?? 45000);
  const timeoutPromise = new Promise<GeminiWorkerResponse>((resolve) =>
    setTimeout(() => resolve({ ok: false, error: `Gemini timed out after ${timeoutMs}ms.` }), timeoutMs)
  );
  const work = (async () => {
    const res = await generateWithGemini(payload as GeminiPayload);
    if (res.ok) return { ok: true, text: res.text, model: res.model };
    return { ok: false, error: res.error };
  })();
  return Promise.race([work, timeoutPromise]);
}

function fallbackTitle(product: Product): AiDraft {
  const base = product.title.value;
  const suffix = product.tags.includes("sunscreen")
    ? " - Daily UV Defense"
    : product.tags.includes("combo")
      ? " - Routine Combo"
      : " - Targeted Care";

  return {
    text: `${base}${suffix}`,
    provider: "fallback",
    model: "heuristic-title-v1",
    confidence: 74
  };
}

function fallbackDescription(product: Product): AiDraft {
  return {
    text: `<p>${product.title.value} is designed for shoppers looking for structured skincare support with clear usage guidance and a cleaner catalog presentation.</p>`,
    provider: "fallback",
    model: "heuristic-description-v1",
    confidence: 72
  };
}

function fallbackAlt(product: Product): AiDraft {
  return {
    text: `${product.title.value} product image for ${product.vendor}`,
    provider: "fallback",
    model: "heuristic-alt-v1",
    confidence: 90
  };
}

async function tryGemini(
  payload: Record<string, unknown>,
  fallback: AiDraft
): Promise<AiDraft> {
  try {
    const result = await runGeminiWorker(payload);
    if (!result.ok || !result.text?.trim()) {
      return fallback;
    }

    return {
      text: result.text.trim(),
      provider: "gemini",
      model: result.model ?? "gemini",
      confidence: fallback.confidence + 10
    };
  } catch {
    return fallback;
  }
}

async function tryGeminiWithValidator(
  payload: Record<string, unknown>,
  fallback: AiDraft,
  validator: Validator
): Promise<AiDraft> {
  const first = await tryGemini(payload, fallback);
  if (first.provider === "fallback") return first;

  const firstCheck = validator(first.text);
  if (firstCheck.ok) return first;

  const retryPayload = {
    ...payload,
    prompt: `${(payload.prompt as string) ?? ""}\n\nRETRY CONSTRAINT: ${firstCheck.retryHint} Return only the corrected output, no explanation.`
  };
  const retry = await tryGemini(retryPayload, fallback);
  if (validator(retry.text).ok) return retry;

  return { ...retry, text: hardTrimToRange(retry.text, validator) };
}

function hardTrimToRange(text: string, validator: Validator): string {
  let s = text.trim();
  if (s.length > 160) {
    s = s.slice(0, 160).replace(/\s+\S*$/, "").trim();
  }
  if (validator(s).ok) return s;
  if (s.length > 60) {
    const trimmed = s.slice(0, 60).replace(/\s+\S*$/, "").trim();
    if (validator(trimmed).ok) return trimmed;
  }
  return s;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function metafieldToString(product: Product, key: string): string | null {
  const managed = product.metafields[key];
  if (!managed) return null;
  const v = managed.value as unknown;
  if (v === null || v === undefined || v === "") return null;
  if (Array.isArray(v)) {
    const joined = (v as unknown[]).map((x) => String(x)).filter(Boolean).join(", ");
    return joined || null;
  }
  if (typeof v === "string") return stripHtml(v).slice(0, 400) || null;
  try {
    return JSON.stringify(v).slice(0, 400);
  } catch {
    return null;
  }
}

function buildProductContext(product: Product): string {
  const lines: string[] = [
    `Product title: ${product.title.value}`,
    `Vendor: ${product.vendor}`
  ];
  if (product.productType?.value) lines.push(`Product type: ${product.productType.value}`);
  if (product.tags?.length) lines.push(`Tags: ${product.tags.join(", ")}`);
  if (Array.isArray(product.collections) && product.collections.length) {
    lines.push(`Collections: ${product.collections.join(", ")}`);
  }

  const desc = product.descriptionHtml?.value;
  if (desc) {
    const plain = stripHtml(desc);
    if (plain) lines.push(`Current description: ${plain.slice(0, 400)}`);
  }

  const ingredients = metafieldToString(product, "custom.ingredient_list");
  if (ingredients) lines.push(`Ingredients: ${ingredients}`);

  const benefits = metafieldToString(product, "custom.product_benefits");
  if (benefits) lines.push(`Benefits: ${benefits}`);

  const concerns = metafieldToString(product, "custom.skin_concerns");
  if (concerns) lines.push(`Targets concerns: ${concerns}`);

  const howToUse = metafieldToString(product, "custom.how_to_use");
  if (howToUse) lines.push(`How to use: ${howToUse}`);

  const frequency = metafieldToString(product, "custom.usage_frequency");
  if (frequency) lines.push(`Usage frequency: ${frequency}`);

  return lines.join("\n");
}

/**
 * Prepend the active editable template scaffold (if any) to the hardcoded
 * task instructions. The store-driven scaffold is the operator-visible
 * format spec; the hardcoded instructions stay in code as full guard rails.
 */
function withTemplate(
  product: Product,
  field: ContentField,
  baseInstructions: string
): string {
  const tpl = resolveTemplate(product.productType?.value, field);
  if (!tpl) return baseInstructions;
  const notesLine = tpl.notes ? `\nNotes: ${tpl.notes}` : "";
  return `Active template (productType="${tpl.productType}", field="${tpl.field}"):
SCAFFOLD: ${tpl.scaffold}${notesLine}

${baseInstructions}`;
}

function buildSystemPrompt(vendor: string, taskInstructions: string): string {
  const voice = resolveBrandVoice(vendor);
  if (!voice) {
    return [
      `You write Shopify content for Indian skincare and haircare brands.`,
      ``,
      taskInstructions,
      ``,
      `Hard rules:`,
      `- Do not invent claims, certifications, percentages, award names, or study results.`,
      `- Do not reference competitor brands or products from other companies.`
    ].join("\n");
  }
  return [
    `You write Shopify content for ${voice.canonical}, an Indian ${voice.category} brand.`,
    ``,
    `Brand voice: ${voice.tone}`,
    `Must do: ${voice.mustDo}`,
    `Avoid: ${voice.avoid}`,
    `Brand hero ingredients: ${voice.heroIngredients.join(", ")}`,
    ``,
    taskInstructions,
    ``,
    `Hard rules:`,
    `- Do not invent claims, certifications, percentages, award names, or study results.`,
    `- Do not reference competitor brands or products from other companies.`,
    `- Stay in the brand voice above even when the copy is short.`
  ].join("\n");
}

function brandExamplesBlock(vendor: string, field: BrandVoice["copyExamples"][number]["field"]): string {
  const voice = resolveBrandVoice(vendor);
  if (!voice) return "";
  const relevant = voice.copyExamples.filter((e) => e.field === field);
  if (!relevant.length) return "";
  const lines = [`Good examples for ${voice.canonical} (${field}):`];
  relevant.forEach((e, i) => lines.push(`${i + 1}. ${e.text}`));
  return lines.join("\n") + "\n\n";
}

function charLen(s: string): number {
  return s.trim().length;
}

function attachCompliance(draft: AiDraft, product: Product, checkIngredients: boolean): AiDraft {
  const warnings = runComplianceChecks(draft.text, product);
  if (checkIngredients) {
    warnings.push(...runIngredientConflictCheck(draft.text, product));
  }
  if (!warnings.length) return draft;
  const hardCount = warnings.filter((w) => w.severity === "hard").length;
  const penalty = Math.min(25, hardCount * 8 + (warnings.length - hardCount) * 3);
  return {
    ...draft,
    confidence: Math.max(10, draft.confidence - penalty),
    complianceWarnings: warnings
  };
}

async function withCache(
  product: Product,
  field: string,
  system: string,
  prompt: string,
  imageUrls: string[] | undefined,
  miss: () => Promise<AiDraft>
): Promise<AiDraft> {
  const cacheKey = computeCacheKey({
    productId: product.id,
    field,
    system,
    prompt,
    imageUrls
  });
  const hit = getCachedDraft(cacheKey) as AiDraft | null;
  if (hit && hit.provider === "gemini") {
    return { ...hit, model: `${hit.model} (cached)` };
  }
  const fresh = await miss();
  const hardWarn = fresh.complianceWarnings?.some((w) => w.severity === "hard");
  if (fresh.provider === "gemini" && !hardWarn) {
    const { brand } = product as Product & { brand?: string };
    putCachedDraft(cacheKey, fresh, {
      brand: brand ?? null,
      productId: product.id,
      field
    });
  }
  return fresh;
}

export async function generateTitleDraft(product: Product): Promise<AiDraft> {
  // Strict slot format. Skip slots that have no real signal — never
  // placeholder. Brand-agnostic: vendor pulled from product.vendor.
  const taskInstructions = `Write a Shopify product title using this STRICT SLOT FORMAT:

[Brand] [Key Actives] [Product Type] - [Size/Volume], [SPF if applicable], for [Skin Type/Concern]

RULES:
- ≤ 150 characters total.
- Include only slots that have a real signal in the product context. If a slot is unknown, skip it (don't placeholder, don't invent).
- PRESERVE THE CANONICAL PRODUCT DESCRIPTOR. The named hero ingredient(s)
  and product format from the existing title are the search anchor — keep
  them verbatim. If the existing title says "Hyaluronic Acid Cleanser &
  Sunscreen Duo", the new title MUST still contain "Hyaluronic Acid",
  "Cleanser", and "Sunscreen". Don't drop or replace named ingredients
  with marketing language. A product line / bundle name (e.g. "Ban the
  Tan Duo:") MAY prefix the canonical descriptor — never replace it.
- "Key Actives" come from custom.key_actives or custom.key_ingredients metafields, or from named actives in the existing title.
- "Product Type" comes from product.productType or, if missing, the format word in the existing title (Moisturizer, Face Wash, Serum, Sunscreen, Toner, Cleanser, Mask, Body Wash, Oil, Mist, Foam).
- "Size/Volume" comes from the existing title's size suffix (e.g., "- 50ml", "(50g)", "Pack of 2") or from variant title. If multi-pack, append " (Pack of N)".
- "SPF if applicable" — include only when the product context (tags, title, metafields) confirms it's a sunscreen with SPF. Use the exact "SPF 50+" / "PA++++" notation from context if available.
- "Skin Type/Concern" comes from custom.suitable-for-skin-type or custom.skin_concerns. Phrase as "for Dry Skin", "for Acne-Prone Skin", "for Pigmentation".

GOOD: "Aqualogica Vitamin C & Papaya Mousse Night Gel - 50g, for Dull Skin"
GOOD: "Dr. Sheth's Ceramide & Vitamin C Daily Face Moisturizer - 50ml, for Dry Skin"
GOOD: "Aqualogica Niacinamide Sunscreen - 50ml, SPF 50+ PA++++, for Oily Skin"
BAD:  "Ceramide & Vitamin C Moisturizer"  (missing brand, format, size, audience)
BAD:  "Best Glowing Skin Moisturizer For Everyone Always"  (marketing fluff, no slots)

Return one title line only, no quotes, no preamble.`;
  const validator: Validator = (text) => {
    const len = charLen(text);
    if (len > 150) return { ok: false, retryHint: `Your previous attempt was ${len} chars. Drop the lowest-priority slot and stay ≤150.` };
    return { ok: true };
  };
  const system = buildSystemPrompt(product.vendor, withTemplate(product, "title", taskInstructions));
  const prompt = `${buildProductContext(product)}\n\n${brandExamplesBlock(product.vendor, "title")}Return one title only, no quotes.`;
  const draft = await withCache(product, "title", system, prompt, undefined, () =>
    tryGeminiWithValidator({ prefer_flash: false, system, prompt }, fallbackTitle(product), validator)
  );
  draft.confidence = evaluateTitle(draft.text, product);
  return attachCompliance(draft, product, true);
}

export async function generateDescriptionDraft(product: Product): Promise<AiDraft> {
  // Structured 7-block template per canonical BUILD_PLAN §2. Each block is
  // conditional on real data presence — LLM must omit a block entirely when
  // the product context has no signal for it, rather than fabricating content.
  const taskInstructions = `Write a Shopify product description in STRUCTURED HTML using this exact block order. Omit any block where the product context has no real signal — do NOT invent content for missing fields.

BLOCK ORDER (each conditional):

1. **Hero benefit** — opening <p> (2-3 sentences). Name the product, state its single strongest user-facing benefit, ground in visible ingredient/format cues from the context. No fabricated claims.

2. **Suitable for** — <h4>Suitable for</h4> + <ul> of 2-4 <li> items. ONLY if tags or metafields indicate skin type / concern / age. Otherwise omit the block entirely.

3. **Key actives** — <h4>Key actives</h4> + <ul>. ONLY if the product context includes an ingredient list OR the title names a specific active. Include concentration ONLY if explicit in context (e.g., "5% niacinamide"). Never guess %.

4. **Free from** — <h4>Free from</h4> + <ul>. ONLY if the 'custom.free_from' metafield is present in context. Omit otherwise.

5. **Certifications** — <h4>Certifications</h4> + <ul>. ONLY if 'custom.certifications' or 'custom.dermat_tested' / 'custom.clinical_sources' are present. Omit if unverified.

6. **How to use** — <h4>How to use</h4> + <ul>. ONLY if 'custom.how_to_use' is present in context. Otherwise omit.

7. **Pairs well with** — <h4>Pairs well with</h4> + <ul> of 2-3 complementary categories ("a lightweight moisturiser", "a dewy SPF 50+"). Generic category descriptions only — do not invent specific product names.

HTML RULES:
- Use <p>, <h4>, <ul>, <li>, <strong>, <em> only.
- No <h1>, <h2>, <h3> (theme renders product title as H1).
- No <script>, <iframe>, no inline styles.
- Keep total output under 1500 characters. Dense, scannable.
- Write in the brand voice above.
- Legal-sensitive claims (SPF, pregnancy-safe, clinical) must match compliance gates — never invent.`;

  const system = buildSystemPrompt(product.vendor, withTemplate(product, "descriptionHtml", taskInstructions));
  const prompt = `${buildProductContext(product)}\n\n${brandExamplesBlock(product.vendor, "description")}Return the structured HTML description only. No preamble, no commentary.`;
  const draft = await withCache(product, "descriptionHtml", system, prompt, undefined, () =>
    tryGemini({ prefer_flash: false, system, prompt }, fallbackDescription(product))
  );
  draft.confidence = evaluateDescription(draft.text);
  return attachCompliance(draft, product, true);
}

export async function generateComboDescriptionDraft(product: Product): Promise<AiDraft> {
  // Combo/kit products use a routine-step format that names component
  // products and the combined benefit. Caller is responsible for routing
  // (tag includes "combo"/"kit" or title contains Duo/Combo/Kit).
  const taskInstructions = `Write a Shopify combo/kit product description in STRUCTURED HTML following this exact shape. Combo products bundle multiple skincare items into one purchase — describe each component, its role, and the combined routine outcome.

REQUIRED SHAPE:

<p><strong>{Kit Name}</strong> includes:</p>
<ol>
  <li><strong>{Component A}</strong> — {one-line: what it does} → {routine step, e.g. "morning cleanse"}</li>
  <li><strong>{Component B}</strong> — {one-line: what it does} → {routine step}</li>
  <!-- one li per component, infer components from the kit title or metafield 'custom.bundle_components' if present -->
</ol>
<p><strong>Combined benefit:</strong> {one sentence describing the routine outcome, e.g. "complete morning glow + sun protection routine"}.</p>
<p><strong>Best for:</strong> {skin type or concern, from product context}.</p>
<p><strong>Save {X}%</strong> vs buying separately.</p>

RULES:
- Component list must come from real signals in product context (title, tags, metafield 'custom.bundle_components'). Do NOT invent component names.
- If component list is unknown, omit the <ol> block and lead with the kit name + combined benefit only — never fabricate.
- Use <p>, <ol>, <li>, <strong>, <em> only. No <h1-h3>, no inline styles, no <script>.
- Keep total output under 1500 characters.
- Legal/SPF claims (if any component is a sunscreen) must appear in the Combined benefit or Best-for line — first 6,000 chars are the AI-agent readable window.
- Match the brand voice above. No marketing fluff ("magical", "luxurious", "perfect").
- Return HTML only, no preamble or commentary.`;

  const system = buildSystemPrompt(product.vendor, withTemplate(product, "descriptionHtml", taskInstructions));
  const prompt = `${buildProductContext(product)}\n\n${brandExamplesBlock(product.vendor, "description")}Return the combo HTML description only.`;
  const draft = await withCache(product, "descriptionHtml:combo", system, prompt, undefined, () =>
    tryGemini({ prefer_flash: false, system, prompt }, fallbackDescription(product))
  );
  draft.confidence = evaluateComboDescription(draft.text);
  return attachCompliance(draft, product, true);
}

export async function generateSeoTitleDraft(product: Product): Promise<AiDraft> {
  const fallback: AiDraft = {
    text: `${product.title.value} | ${product.vendor}`,
    provider: "fallback",
    model: "heuristic-seo-title-v1",
    confidence: 72
  };
  const taskInstructions = `Write a Shopify product SEO title optimized for the real search queries an Indian consumer types into Google / Amazon / Nykaa. Max 60 characters.

ANCHOR in searched-keyword language:
- Skin type / concern (oily skin, acne-prone skin, dry skin, pigmentation, dark spots, sensitive skin)
- Hero ingredient at its usable concentration ("5% niacinamide", "2% salicylic acid")
- Specific format a shopper searches for (gel sunscreen, foam cleanser, vitamin C serum)
- SPF / PA values if a sunscreen
- Brand name at the end (after a pipe or comma)

AVOID internal brand marketing-speak that users don't actually search for:
- "radiance", "illuminate+", "glow+" as SEO keywords (fine as product names — bad as query targets)
- "fresh", "dewy" as primary keywords unless paired with a concrete concern
- Vague sensorial words: "luscious", "magical", "heavenly", "perfect"
- Duplicate brand name (avoid saying the brand twice)

FORMAT SHAPE: [Real concern/query term] [concentration or format] [SPF if any] | [Brand]
GOOD: "2% Salicylic Acid Face Wash for Acne-Prone Skin | Aqualogica"
GOOD: "Hyaluronic Acid Gel Moisturiser for Humid Weather | Aqualogica"
BAD: "Fresh Radiance Illuminate+ Glow"

Length: strictly under 60 characters.`;
  const validator: Validator = (text) => {
    const len = charLen(text);
    if (len > 60) return { ok: false, retryHint: `Your previous attempt was ${len} chars. Stay strictly under 58 characters.` };
    if (len < 30) return { ok: false, retryHint: `Your previous attempt was only ${len} chars. Expand to 45–58 characters with product name, benefit, and brand.` };
    return { ok: true };
  };
  const system = buildSystemPrompt(product.vendor, withTemplate(product, "seoTitle", taskInstructions));
  const prompt = `${buildProductContext(product)}\n\n${brandExamplesBlock(product.vendor, "seo_title")}Return one SEO title only, under 60 characters.`;
  const draft = await withCache(product, "seoTitle", system, prompt, undefined, () =>
    tryGeminiWithValidator({ prefer_flash: true, system, prompt }, fallback, validator)
  );
  draft.confidence = evaluateSeoTitle(draft.text, product);
  return attachCompliance(draft, product, true);
}

export async function generateSeoDescriptionDraft(product: Product): Promise<AiDraft> {
  const fallback: AiDraft = {
    text: `Shop ${product.title.value} by ${product.vendor}. ${product.tags.slice(0, 3).join(", ")}. Free shipping on orders above ₹299.`,
    provider: "fallback",
    model: "heuristic-seo-description-v1",
    confidence: 70
  };
  const taskInstructions = `Write a Shopify product meta description.

Yoast-aligned rules (mirror what we use for FAQ Yoast meta):
- LENGTH: 120-160 characters (Yoast green band starts at ~120; 145-158 is sweet spot).
- KEYPHRASE: include the product's primary search keyphrase (the same
  hero ingredient + concern combination used in the SEO Title) within the
  FIRST 100 characters. The keyphrase is the canonical thing a shopper
  searches for, not marketing fluff.
- INDIAN ENGLISH: British spellings (moisturiser, colour, fibre).
- INFORMATIONAL, not transactional. Describe what the product does and
  who it's for. Avoid "buy now / shop the best price / lowest price /
  hurry" promo language.
- ONE concrete benefit + ONE concrete differentiator. No vague sensorial
  adjectives ("luscious", "magical", "perfect").
- NO trailing ellipsis. End with a full sentence period.
- Include the brand name once. Don't duplicate it.
- Plain text only — no HTML, no quotes around the answer.`;
  const validator: Validator = (text) => {
    const len = charLen(text);
    if (len > 160) return { ok: false, retryHint: `Your previous attempt was ${len} chars. Tighten to 145–158.` };
    if (len < 120) return { ok: false, retryHint: `Your previous attempt was only ${len} chars. Expand to 145–158 chars with the keyphrase in the first 100 chars + concrete benefit.` };
    if (text.trimEnd().endsWith("…") || text.trimEnd().endsWith("...")) {
      return { ok: false, retryHint: `Remove the trailing ellipsis — end with a full sentence period.` };
    }
    return { ok: true };
  };
  const system = buildSystemPrompt(product.vendor, withTemplate(product, "seoDescription", taskInstructions));
  const prompt = `${buildProductContext(product)}\n\n${brandExamplesBlock(product.vendor, "meta_description")}Return one meta description only, 140–160 characters.`;
  const draft = await withCache(product, "seoDescription", system, prompt, undefined, () =>
    tryGeminiWithValidator({ prefer_flash: true, system, prompt }, fallback, validator)
  );
  draft.confidence = evaluateSeoDescription(draft.text, product);
  return attachCompliance(draft, product, true);
}

export async function generateImageAltDraft(
  product: Product,
  image: ProductImage
): Promise<AiDraft> {
  const taskInstructions = `Write alt text that a large language model (Shop AI, ChatGPT search, Google SGE) can use to understand what this product IS. Optimize for machine parseability and search-query matching, NOT for decorative scene description.

INCLUDE in this order (as much as fits under 125 chars):
1. Brand name
2. Product name / line
3. Key hero ingredient(s) from the title or packaging text
4. SPF / PA / concentration values if visible on pack
5. Format (gel, cream, serum, foam, stick, oil, mist)
6. Size / pack-count if clearly shown (e.g. "50g", "Pack of 2")
7. The shot type ONLY if it signals something content-useful — "back-of-pack" (ingredient list visible), "textured demo" (consistency demo), "before/after", or "lifestyle in use". Otherwise skip.

EXCLUDE entirely:
- Styling props (papaya slices, flower petals, towels, water drops) unless the prop IS the product (e.g., sunstick being held)
- Background colours and aesthetic descriptors
- Generic phrases like "product image", "on a clean background", "with soft lighting"
- Sensory / marketing adjectives ("dewy", "fresh", "glowing") unless they appear as pack copy

Length: under 125 characters. One line, no line breaks, no period at the end is fine.`;
  const validator: Validator = (text) => {
    const len = charLen(text);
    if (len > 125) return { ok: false, retryHint: `Your previous attempt was ${len} chars. Keep it under 120.` };
    return { ok: true };
  };
  const hasImageUrl = !!image?.url;
  const system = buildSystemPrompt(product.vendor, withTemplate(product, "altText", taskInstructions));
  const prompt = `${buildProductContext(product)}\n\n${hasImageUrl ? "Describe the actual image provided." : "No image provided; describe from context."} Return one alt text line only, under 125 characters.`;
  const imageUrls = hasImageUrl ? [image.url] : undefined;
  const draft = await withCache(product, `altText:${image?.id ?? "none"}`, system, prompt, imageUrls, () =>
    tryGeminiWithValidator(
      { prefer_flash: true, system, prompt, image_urls: imageUrls },
      fallbackAlt(product),
      validator
    )
  );
  return attachCompliance(draft, product, false);
}

// ─── §6 OCR clinical extraction (front-of-pack vision) ────────────────────

export type ClinicalExtraction = {
  spf?: string;
  pa?: string;
  activeIngredients?: Array<{ name: string; percent?: string }>;
  claims?: string[];
  certifications?: string[];
  warnings?: string[];
  rawText?: string;
};

export type ClinicalExtractionDraft = {
  data: ClinicalExtraction;
  provider: "gemini" | "fallback";
  model: string;
  confidence: number;
  imageId: string | null;
};

function pickFrontOfPackImage(product: Product): ProductImage | null {
  if (!product.images?.length) return null;
  const labelled = product.images.find((i) => {
    const t = (i.imageType || "").toLowerCase();
    return t === "front" || t === "primary" || t === "front-of-pack";
  });
  return labelled ?? product.images[0];
}

function safeJsonExtract(text: string): unknown | null {
  if (!text) return null;
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  try { return JSON.parse(trimmed); } catch { /* fallthrough */ }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { return null; }
  }
  return null;
}

export async function generateClinicalExtractionDraft(
  product: Product
): Promise<ClinicalExtractionDraft | null> {
  const image = pickFrontOfPackImage(product);
  if (!image?.url) return null;

  const taskInstructions = `You are reading the FRONT-OF-PACK of a skincare product. Extract structured factual claims that appear as printed text on the package. Do NOT infer or invent — only return what is visibly printed.

Return STRICT JSON of shape:
{
  "spf": "SPF value if printed, e.g. \\"50+\\" or \\"30\\"",
  "pa": "PA rating if printed, e.g. \\"PA++++\\"",
  "activeIngredients": [ { "name": "Niacinamide", "percent": "10%" }, ... ],
  "claims": [ "dermatologist tested", "non-comedogenic", "no white cast", ... ],
  "certifications": [ "FDA-approved", "PETA cruelty-free", ... ],
  "warnings": [ "for external use only", ... ],
  "rawText": "all the readable label text in reading order, single string"
}

Rules:
- Omit any field for which nothing is printed (do not return empty strings or [\\"unknown\\"]).
- Ingredient % only if explicitly printed beside the ingredient.
- Use the EXACT casing from the pack for SPF/PA/%/claims.
- "rawText" should capture every readable line, including small print, in reading order.
- Output JSON only, no markdown fences, no commentary.`;

  const system = buildSystemPrompt(product.vendor, taskInstructions);
  const prompt = `${buildProductContext(product)}\n\nExtract front-of-pack claims from the provided product image. Return JSON only.`;

  const fallback: AiDraft = {
    text: "{}",
    provider: "fallback",
    model: "no-vision-fallback-v1",
    confidence: 30
  };
  const draft = await tryGemini(
    { prefer_flash: false, system, prompt, image_urls: [image.url] },
    fallback
  );

  const parsed = safeJsonExtract(draft.text) as ClinicalExtraction | null;
  if (!parsed || typeof parsed !== "object") {
    return {
      data: { rawText: draft.text.slice(0, 600) },
      provider: draft.provider,
      model: draft.model,
      confidence: Math.max(40, draft.confidence - 20),
      imageId: image.id
    };
  }

  const populated =
    !!(parsed.spf || parsed.pa
      || (parsed.activeIngredients && parsed.activeIngredients.length)
      || (parsed.claims && parsed.claims.length)
      || (parsed.certifications && parsed.certifications.length));
  return {
    data: parsed,
    provider: draft.provider,
    model: draft.model,
    confidence: populated ? draft.confidence : Math.max(35, draft.confidence - 15),
    imageId: image.id
  };
}

// ─── §11 Knowledge Base generation (per-product / per-category / overall) ─

// ─── Generic metafield value generator ───────────────────────────────────
// Generates a value for ANY registry-defined metafield using the
// definition's `description` + `type` + `allowedValues` as the LLM brief.
// Used by the workflow's "data" category for AI-driven attribute fill on
// metafields like custom.skin_concerns, custom.key_ingredients,
// custom.routine_labels, etc. — fields where the value is judgment-based
// and can't be deterministically extracted from title/tags.
export async function generateMetafieldValueDraft(
  product: Product,
  def: import("../../types.ts").MetafieldDefinition
): Promise<AiDraft> {
  const isList = def.type.startsWith("list.");
  const allowed = def.allowedValues && def.allowedValues.length
    ? `\n- Pick ONLY from this allow-list (case-sensitive): ${JSON.stringify(def.allowedValues)}.`
    : "";
  const taskInstructions = `Generate a value for the metafield ${def.namespace}.${def.key}
("${def.label}") on this product.

What this metafield should contain:
${def.description}

OUTPUT FORMAT:
- Return JSON only: { "value": <value> } — no preamble, no markdown.
- Type: ${def.type}.
${
  isList
    ? '- "value" must be a JSON array of strings.'
    : '- "value" must be a single string.'
}${allowed}

GROUNDING RULES:
- Use ONLY the product context (title, productType, tags, existing
  metafields, vendor) to derive the value. Do NOT invent attributes
  that aren't supported by the context.
- If the product context doesn't support a confident value, return
  ${isList ? '{ "value": [] }' : '{ "value": "" }'} so the field stays empty rather than guessing.
- Indian English (en-IN) — moisturiser / colour / fibre — for any
  free-text values.

Return JSON only.`;
  const validator: Validator = (text) => {
    try {
      const obj = JSON.parse(text.trim());
      if (!("value" in obj)) return { ok: false, retryHint: 'Output must be { "value": ... }.' };
      if (isList && !Array.isArray(obj.value)) return { ok: false, retryHint: 'value must be a JSON array.' };
      if (!isList && typeof obj.value !== "string") return { ok: false, retryHint: 'value must be a string.' };
      if (def.allowedValues && def.allowedValues.length) {
        const vs = isList ? (obj.value as unknown[]) : [obj.value];
        for (const v of vs) {
          if (typeof v !== "string" || !def.allowedValues.includes(v)) {
            return { ok: false, retryHint: `Value "${v}" is not in the allow-list ${JSON.stringify(def.allowedValues)}.` };
          }
        }
      }
      return { ok: true };
    } catch {
      return { ok: false, retryHint: "Output was not valid JSON. Return strict JSON only." };
    }
  };
  const fallback: AiDraft = {
    text: JSON.stringify({ value: isList ? [] : "" }),
    provider: "fallback",
    model: "heuristic-empty-v1",
    confidence: 30,
  };
  const system = buildSystemPrompt(product.vendor, taskInstructions);
  const prompt = `${buildProductContext(product)}\n\nReturn one JSON object only.`;
  const draft = await tryGeminiWithValidator(
    { prefer_flash: true, system, prompt },
    fallback,
    validator
  );
  // Confidence: 80 if the answer is non-empty + grounded; 40 if empty
  // (the model declined to guess, which is the right behaviour but
  // shouldn't auto-apply). Empty includes:
  //   - empty array (list.* types)
  //   - empty / whitespace-only string
  //   - empty object {} or null  — JSON-typed fields like
  //     custom.clinical_results sometimes get a `{}` from the model
  //     when no real data exists; treat as empty so it gets filtered.
  try {
    const obj = JSON.parse(draft.text);
    const v = obj.value;
    const isEmpty =
      v === null || v === undefined
      || (Array.isArray(v) && v.length === 0)
      || (typeof v === "string" && v.trim() === "")
      || (typeof v === "object" && !Array.isArray(v) && Object.keys(v as Record<string, unknown>).length === 0);
    draft.confidence = isEmpty ? 40 : 80;
  } catch {
    draft.confidence = 30;
  }
  return draft;
}

export type KbQa = { question: string; answer: string };

const KB_JSON_RULES = `
- Return STRICT JSON only: an array of objects shaped { "question": "...", "answer": "..." }.
- No markdown fences, no commentary, no preamble.
- Every answer must be 2–4 sentences, factual, and grounded ONLY in the product/brand context below.
- If the context does not support an answer, omit that question from the list. Never invent facts.
- Tone: matches the brand voice above — natural, readable, India-context-aware.`;

export async function generateProductKbDraft(product: Product): Promise<KbQa[]> {
  const taskInstructions = `Generate a product-specific Knowledge Base FAQ set that agentic AI agents (Shop AI, ChatGPT commerce, Google SGE) can use to answer shopper questions about THIS product.

COVERAGE — try to produce one Q&A for each, but OMIT if the context doesn't support a grounded answer:
- Who is this product for (skin type / hair type / concern)?
- When should it be used (AM / PM / both)?
- What is the hero ingredient or technology, and what does it do?
- How long until visible results?
- Can it be layered with other actives (retinol / vitamin C / salicylic acid)?
- What skin/hair concern does it primarily target?
- Is it safe during pregnancy / for sensitive skin?
- What is the recommended application amount and frequency?

${KB_JSON_RULES}`;

  const system = buildSystemPrompt(product.vendor, taskInstructions);
  const prompt = `${buildProductContext(product)}\n\nReturn the JSON array only.`;

  const fallback: AiDraft = { text: "[]", provider: "fallback", model: "heuristic-kb-product-v1", confidence: 40 };
  const draft = await withCache(product, "kb:product", system, prompt, undefined, () =>
    tryGemini({ prefer_flash: false, system, prompt, response_mime_type: "application/json" }, fallback)
  );
  return parseKbArray(draft.text);
}

export async function generateCategoryKbDraft(
  categoryKey: string,
  productsInCategory: Product[]
): Promise<KbQa[]> {
  if (!productsInCategory.length) return [];
  const vendor = productsInCategory[0].vendor;
  const sample = productsInCategory.slice(0, 8).map((p) => {
    return [
      `- ${p.title.value}`,
      p.tags?.length ? `  tags: ${p.tags.slice(0, 6).join(", ")}` : "",
      p.metafields?.["custom.ingredient_list"]?.value
        ? `  ingredients: ${String(p.metafields["custom.ingredient_list"].value).slice(0, 120)}`
        : ""
    ].filter(Boolean).join("\n");
  }).join("\n");

  const taskInstructions = `Generate a category-level Knowledge Base FAQ set about "${categoryKey}" using the product range listed below as the grounded context. Agents will use these to answer shopper questions about the CATEGORY (not a specific SKU).

COVERAGE — one Q&A for each applicable, omit if not supported by the range:
- How do I choose the right ${categoryKey} for my skin/hair type?
- What is the difference between formats in this category (e.g., gel vs cream, foam vs lotion)?
- What are the key actives shoppers should look for in this category?
- How often should I use a product in this category?
- Can I layer products from this category with other routines?
- What are common concerns this category addresses?
- What's the recommended routine step where this category fits (AM/PM)?

${KB_JSON_RULES}`;

  const system = buildSystemPrompt(vendor, taskInstructions);
  const prompt = `Category: ${categoryKey}\nBrand: ${vendor}\n\nRepresentative products:\n${sample}\n\nReturn the JSON array only.`;

  const fallback: AiDraft = { text: "[]", provider: "fallback", model: "heuristic-kb-category-v1", confidence: 40 };
  // Category KB cache key uses a synthetic product (first in category) + unique field tag.
  const cacheSeed = productsInCategory[0];
  const draft = await withCache(cacheSeed, `kb:category:${categoryKey}`, system, prompt, undefined, () =>
    tryGemini({ prefer_flash: false, system, prompt, response_mime_type: "application/json" }, fallback)
  );
  return parseKbArray(draft.text);
}

export async function generateOverallKbDraft(
  vendor: string,
  sampleProducts: Product[]
): Promise<KbQa[]> {
  const productSnapshot = sampleProducts.slice(0, 10).map((p) =>
    `- ${p.title.value}${p.tags?.length ? ` [${p.tags.slice(0, 3).join(", ")}]` : ""}`
  ).join("\n");

  const taskInstructions = `Generate a brand-level Knowledge Base FAQ set for ${vendor}. These are the overarching FAQs an AI agent should use to answer questions about the brand as a whole (identity, approach, shipping, returns, routine guides).

COVERAGE — 6 sections, 1-2 questions each:
1. Brand identity — what the brand stands for, who it's for, key differentiators.
2. Product recommendations — how shoppers should pick the right product for their concern (reference specific product lines from the snapshot below).
3. Ingredient education — the brand's approach to hero actives, concentrations, and layering.
4. Certifications & testing — general claims the brand stands behind.
5. Routine guides — AM and PM routine scaffolds using the brand's product lines.
6. Shipping & policy — generic placeholders only (use "[VERIFY]" for any factual claim about timelines / returns / COD availability so the team can verify).

${KB_JSON_RULES}
- For any claim about shipping, returns, pricing, certifications, or founder / founding date, use "[VERIFY]" inline rather than invent.`;

  const system = buildSystemPrompt(vendor, taskInstructions);
  const prompt = `Brand: ${vendor}\nProduct lines snapshot:\n${productSnapshot}\n\nReturn the JSON array only.`;

  const fallback: AiDraft = { text: "[]", provider: "fallback", model: "heuristic-kb-overall-v1", confidence: 40 };
  // Overall KB cache key keyed off brand via a synthetic product id.
  const syntheticProduct = sampleProducts[0] ?? ({ id: `kb-overall-${vendor}`, vendor } as unknown as Product);
  const draft = await withCache(syntheticProduct, `kb:overall:${vendor}`, system, prompt, undefined, () =>
    tryGemini({ prefer_flash: false, system, prompt, response_mime_type: "application/json" }, fallback)
  );
  return parseKbArray(draft.text);
}

function parseKbArray(text: string): KbQa[] {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return [];
  // Strip potential markdown fences just in case.
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x === "object" && typeof x.question === "string" && typeof x.answer === "string")
      .map((x) => ({ question: x.question.trim(), answer: x.answer.trim() }))
      .filter((x) => x.question && x.answer);
  } catch {
    return [];
  }
}

// ─── §5 Custom metafield value generation ─────────────────────────────────

/**
 * Per-key prompt hints for custom metafield fill suggestions. Each entry
 * describes the metafield's purpose + the expected value shape so the LLM
 * produces a valid, type-appropriate value grounded in product context.
 */
const CUSTOM_METAFIELD_HINTS: Record<string, { description: string; format: string; example: string }> = {
  "custom.skin_concerns": {
    description: "The skin concerns this product targets. INFER primarily from the product's ingredient list (custom.ingredient_list / Ingredients field in context) — actives like niacinamide/vitamin C target pigmentation + dullness; salicylic acid targets acne; hyaluronic acid targets dryness; retinol targets anti-aging; ceramides target barrier/sensitivity.",
    format: "comma-separated lowercase list, 2-5 items, snake_case where relevant.",
    example: "hyperpigmentation, dullness, uneven skin tone"
  },
  "custom.routine_labels": {
    description: "Where this product fits in a daily skincare routine (cleanse, tone, treat, moisturise, protect).",
    format: "comma-separated list, 1-3 items.",
    example: "moisturise, protect"
  },
  "custom.ingredient_list": {
    description: "Key ingredients the product is formulated with, as shown on the pack.",
    format: "comma-separated INCI-style list of 4-8 key actives and hero ingredients. Do NOT list every preservative.",
    example: "Niacinamide, Hyaluronic Acid, Centella Asiatica, Vitamin C"
  },
  "custom.product_benefits": {
    description: "The concrete, visible benefits a user can expect from this product.",
    format: "bullet-style list separated by ' | ', 3-5 items, each starting with a verb (hydrates, brightens, protects, reduces).",
    example: "hydrates skin for 72 hours | brightens dull skin | protects against UV damage"
  },
  "custom.how_to_use": {
    description: "Application instructions for this product.",
    format: "a short paragraph (2-3 sentences) with step-by-step guidance, including AM/PM timing and skin prep.",
    example: "After cleansing and toning in the morning, apply 2-3 drops to fingertips and pat gently onto face and neck. Follow with sunscreen."
  },
  "custom.key_actives": {
    description: "The main active ingredients with concentrations if visible on the pack.",
    format: "comma-separated list; include % only if explicitly stated in the product context.",
    example: "5% Niacinamide, 2% Hyaluronic Acid"
  },
  "custom.free_from": {
    description: "Common ingredient exclusions the product is formulated without.",
    format: "comma-separated list pulled ONLY from this fixed vocabulary: Parabens, Sulphates, Phthalates, Mineral Oil, Fragrance, Silicones, Alcohol, Artificial Colourants. Include ONLY items explicitly stated in the product context or its ingredient list. Never add an exclusion without explicit support. If the pack/context doesn't state any, respond UNKNOWN.",
    example: "Parabens, Sulphates, Mineral Oil"
  },
  "custom.certifications": {
    description: "Third-party certifications / testing standards the product carries.",
    format: "comma-separated list. ONLY include what is explicitly stated — never invent.",
    example: "dermatologist-tested, cruelty-free, Made Safe"
  },
  "custom.time_of_use": {
    description: "When during the day the product should be used. INFER from actives: sunscreen / SPF → AM Only; retinol / exfoliating acids / retinoid → PM Only; cleansers / moisturisers / hyaluronic / niacinamide / vitamin C serum → AM + PM. Use the ingredient list as primary signal.",
    format: "exactly one of: 'AM Only', 'PM Only', 'AM + PM'.",
    example: "AM + PM"
  },
  "custom.pregnancy_safe": {
    description: "Whether the product is pregnancy-safe. INFER from the ingredient list: the product is NOT pregnancy-safe if it contains retinol/retinoids, salicylic acid at >2%, hydroquinone, high-dose benzoyl peroxide, or oral-isotretinoin-related actives. It is likely pregnancy-safe if actives are limited to hyaluronic acid, niacinamide, vitamin C, ceramides, peptides, bakuchiol, centella asiatica, glycerin, panthenol, with NO retinoid/BHA. If the pack explicitly claims pregnancy-safety, answer true. If context doesn't provide the ingredient list, answer UNKNOWN rather than guess.",
    format: "exactly one of: 'true', 'false', or 'UNKNOWN'.",
    example: "false"
  },
  "custom.sensitivity_warnings": {
    description: "Warnings for sensitive skin, allergen contact, or use-with-actives considerations. INFER from the ingredient list: products with AHA/BHA/retinoids need patch-test + avoid-eye-area warnings; strong acids need broken-skin warnings; vitamin C/retinol warrant 'discontinue if irritation occurs'.",
    format: "pipe-delimited list of 1-3 short warnings, pulled from this seed vocabulary (adapt wording to match the product's specific actives, keep each warning under 10 words): 'Contains AHA - do a patch test', 'Contains BHA - do a patch test', 'Avoid eye area', 'Avoid broken or irritated skin', 'Not for broken skin', 'Discontinue if irritation occurs', 'Use SPF daily when using this product'. If the product has no actives that warrant any of these, answer UNKNOWN rather than invent.",
    example: "Contains AHA - do a patch test | Avoid eye area | Use SPF daily when using this product"
  },
  "custom.clinical_results": {
    description: "Structured in-vivo / in-vitro clinical test data if the product has published results (typically shown as banner images on the PDP: SPF in-vivo tested, PA rating, Critical Wavelength, Boots Star, Testing Lab name, CTRI registration number, date of issue).",
    format: "pipe-delimited key=value pairs, ONLY including fields explicitly visible in the product context. Never fabricate lab names or registration numbers.",
    example: "SPF: 50 | PA rating: PA++++ | Critical Wavelength: 375nm | Boots Star Rating: 5 | Testing Lab: [name if stated] | CTRI: [number if stated] | Date: [YYYY-MM-DD if stated]"
  },
  "custom.key_ingredients": {
    description: "3-5 key actives with concentrations where available on the pack. Targets the `custom.key_ingredients` field which is a metaobject-reference in Shopify — we generate a text draft here; the apply path converts to metaobject refs.",
    format: "comma-separated list of 3-5 actives. Include % concentration only when explicitly stated. Format: 'Ingredient X%'.",
    example: "Kojic Acid 1%, Niacinamide 5%, Vitamin C 10%"
  },
  "custom.ingredients": {
    description: "Full INCI ingredient list as declared on the product pack. Targets the `custom.ingredients` field which is a metaobject-reference in Shopify — we generate a text draft here; the apply path converts to metaobject refs.",
    format: "comma-separated INCI list in declaration order.",
    example: "Aqua, Glycerin, Niacinamide, Centella Asiatica Extract, Sodium Hyaluronate, Phenoxyethanol"
  },
  "custom.what_it_does": {
    description: "A concrete 1-sentence statement of what the product does for the user, grounded in actives and claims visible on the pack.",
    format: "single sentence, 15-30 words, verb-led, no marketing fluff.",
    example: "Delivers daily SPF 50+ broad-spectrum protection with hyaluronic acid hydration for a non-sticky, dewy finish in humid Indian weather."
  },

  // ─── Native shopify.* metafields (auto-provisioned by SPT category) ─────
  // Shopify's reserved `shopify` namespace. These are populated after a
  // product's `category` is set — Shopify server-side creates the definitions
  // and our fill workflow queues value suggestions.

  "shopify.suitable-for-skin-type": {
    description: "Skin types this product is suitable for.",
    format: "comma-separated list from this fixed vocabulary: oily, dry, combination, normal, sensitive, acne-prone. Use only those terms.",
    example: "oily, combination, normal"
  },
  "shopify.skin-care-effect": {
    description: "The visible skincare outcomes this product delivers.",
    format: "comma-separated list from this fixed vocabulary: hydrating, brightening, anti-aging, exfoliating, soothing, mattifying, oil-controlling, anti-pollution, tan-removal, pigmentation-reducing, firming. Pick only those terms.",
    example: "hydrating, brightening, tan-removal"
  },
  "shopify.active-ingredient": {
    description: "The single primary active ingredient in this product.",
    format: "one ingredient name with concentration if visible on pack; otherwise just the name. Examples: 'Niacinamide 5%', 'Salicylic Acid 2%', 'Hyaluronic Acid'.",
    example: "Niacinamide 5%"
  },
  "shopify.product-certifications-standards": {
    description: "Third-party certifications or testing standards the product carries.",
    format: "comma-separated list. ONLY include what is explicitly stated in product context — never invent.",
    example: "in-vivo tested, dermatologist-tested, cruelty-free"
  },
  "shopify.constitutive-ingredients": {
    description: "Full INCI ingredient list as shown on the pack.",
    format: "comma-separated INCI list in declaration order. Standard formulary notation.",
    example: "Aqua, Glycerin, Niacinamide, Centella Asiatica Extract, Hyaluronic Acid, Phenoxyethanol"
  },
  "shopify.product-form": {
    description: "The physical form of the product.",
    format: "exactly one of: gel, cream, lotion, serum, foam, oil, mist, stick, balm, mask, powder, liquid. Lowercase.",
    example: "gel"
  },

  // Sunscreen-specific shopify.* metafields (auto-provisioned only for the
  // Sunscreen category hb-3-2-9-15). If product isn't a sunscreen, the
  // generator returns UNKNOWN and no suggestion is queued.

  "shopify.spf-rating": {
    description: "The numeric SPF value for a sunscreen.",
    format: "integer number only, no units. Must be explicitly stated on the pack (e.g., 'SPF 50+' → 50).",
    example: "50"
  },
  "shopify.pa-rating": {
    description: "The PA rating for a sunscreen (UVA protection).",
    format: "exactly one of: PA+, PA++, PA+++, PA++++. Must be explicitly stated on the pack.",
    example: "PA++++"
  },
  "shopify.water-resistance": {
    description: "Water resistance duration for a sunscreen, in minutes.",
    format: "integer number of minutes only, no units. Values: 40 or 80 (typical claims). Must be explicitly stated on the pack.",
    example: "40"
  },
  "shopify.sunscreen-filter-type": {
    description: "The type of UV filter system in a sunscreen.",
    format: "exactly one of: chemical, mineral, hybrid. Lowercase.",
    example: "hybrid"
  },
  "shopify.sunscreen-finish": {
    description: "The cosmetic finish of a sunscreen.",
    format: "exactly one of: matte, dewy, invisible, tinted, natural. Lowercase.",
    example: "dewy"
  }
};

export const CUSTOM_METAFIELD_FILL_KEYS = Object.keys(CUSTOM_METAFIELD_HINTS);

export async function generateCustomMetafieldValue(
  product: Product,
  metafieldKey: string
): Promise<AiDraft | null> {
  const hint = CUSTOM_METAFIELD_HINTS[metafieldKey];
  if (!hint) return null;

  const taskInstructions = `Fill the value for the metafield "${metafieldKey}" on this product.

Metafield purpose: ${hint.description}
Expected format: ${hint.format}
Example value: ${hint.example}

HARD RULES:
- Ground every element in real product signal (title, tags, existing metafields, category, description).
- If the product context does NOT support a confident value, respond with exactly the single word: UNKNOWN
- Never fabricate ingredients, certifications, percentages, or safety claims.
- Output the raw value ONLY — no wrapping quotes, no preamble, no explanation.`;

  const system = buildSystemPrompt(product.vendor, taskInstructions);
  const prompt = `${buildProductContext(product)}\n\nReturn the metafield value only.`;

  const fallback: AiDraft = {
    text: "UNKNOWN",
    provider: "fallback",
    model: "heuristic-metafield-fill-v1",
    confidence: 40
  };

  const draft = await withCache(product, `metafield:${metafieldKey}`, system, prompt, undefined, () =>
    tryGemini({ prefer_flash: true, system, prompt }, fallback)
  );

  // If Gemini (or fallback) returned UNKNOWN, return null so caller doesn't
  // enqueue an empty suggestion.
  if (/^\s*unknown\s*$/i.test(draft.text)) return null;

  return attachCompliance(draft, product, true);
}

// ─── 4.2 OCR: clinical extraction from pack images ─────────────────────────

export type ClinicalExtraction = {
  product_title: string;
  ingredients: string[];
  active_concentrations: { ingredient: string; percent: number | string }[];
  claims: string[];
  warnings: string[];
  how_to_use: string | null;
  certifications: string[];
  shelf_life_months: number | null;
  batch_or_mfg: string | null;
  raw_text: string;
};

const CLINICAL_SCHEMA = {
  type: "object",
  properties: {
    product_title: { type: "string" },
    ingredients: { type: "array", items: { type: "string" } },
    active_concentrations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ingredient: { type: "string" },
          percent: { type: "string" }
        },
        required: ["ingredient", "percent"]
      }
    },
    claims: { type: "array", items: { type: "string" } },
    warnings: { type: "array", items: { type: "string" } },
    how_to_use: { type: "string" },
    certifications: { type: "array", items: { type: "string" } },
    shelf_life_months: { type: "integer" },
    batch_or_mfg: { type: "string" },
    raw_text: { type: "string" }
  },
  required: ["product_title", "ingredients", "claims"]
};

export async function extractClinicalClaimsFromImage(
  imageUrl: string,
  context?: { productTitle?: string; vendor?: string }
): Promise<{ ok: true; data: ClinicalExtraction } | { ok: false; error: string }> {
  const system = `You extract structured information from cosmetic/skincare product packaging images.
Return JSON only, strictly matching the provided schema.
Do not invent claims not visible in the image. Leave fields empty when not shown.
For percentages (e.g., 2% salicylic acid), capture as "2" (string or number).`;

  const prompt = `Image: product packaging for ${context?.productTitle ?? "an unknown product"}${context?.vendor ? ` by ${context.vendor}` : ""}.
Read all visible text: ingredients (full INCI list), claims, percentages, warnings, how-to-use directions, certifications, manufacture/batch/shelf life.
Return a JSON object strictly matching the schema.`;

  try {
    const result = await runGeminiWorker({
      prefer_flash: false,
      system,
      prompt,
      image_urls: [imageUrl],
      response_mime_type: "application/json",
      response_schema: CLINICAL_SCHEMA
    });
    if (!result.ok || !result.text?.trim()) {
      return { ok: false, error: result.error ?? "Empty response from Gemini Vision." };
    }
    const data = JSON.parse(result.text) as ClinicalExtraction;
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: `OCR extraction failed: ${String(error)}` };
  }
}
