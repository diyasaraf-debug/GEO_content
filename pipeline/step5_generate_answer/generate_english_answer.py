#!/usr/bin/env python3
"""
Generate English answers from approved slot briefs using Gemini on Vertex AI.

d
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import google.generativeai as genai
from google.oauth2 import service_account as sa

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
_SCOPES = ["https://www.googleapis.com/auth/generative-language"]
_configured = False


def configure_genai(sa_path: Optional[str] = None):
    global _configured
    if _configured:
        return
    path = sa_path or SERVICE_ACCOUNT_PATH
    credentials = sa.Credentials.from_service_account_file(path, scopes=_SCOPES)
    genai.configure(credentials=credentials)
    _configured = True


BRAND_RULES = {
    "Mamaearth": {
        "tone": "reassuring, simple, ayurveda-meets-science",
        "must_do": "blend traditional Indian ingredients (turmeric, rice water, neem) with modern research citations to build credibility. Explain in simple terms. Always mention safety certifications (Made Safe, toxin-free). Address family concerns (pregnancy, kids, first-timers).",
        "avoid": "difficult to understand tone",
        "hero_ingredients": "turmeric, rice water, vitamin C, aloe vera, onion oil, tea tree",
        "depth_example": "Turmeric has curcumin, which reduces inflammation by blocking triggers in the body. It helps calm redness and irritation in skin issues like acne and eczema. Black pepper improves its absorption.",
    },
    "Dr. Sheth's": {
        "tone": "deep dermatology expertise but approachable, Indian-skin-aware, nuanced clinical reasoning",
        "must_do": "include Indian climate context , Indian skin and hair concern deep understanding, melanin-rich skin behavior of Indian skin. Reference dermatology heritage and 20+ years of Indian skin understanding. Use suitability grids and decision trees.",
        "avoid": "pure sensorial-first framing, overly generic lifestyle advice, budget-first content without clinical depth",
        "hero_ingredients": "ceramides, niacinamide, centella asiatica, haldi (turmeric), cica",
        "depth_example": "For Indian skin, turmeric's tyrosinase inhibition works differently than on lighter skin — melanin-rich skin needs sustained application over 8-12 weeks (Indian context, nuanced)",
    },
    "The Derma Co": {
        "tone": "direct, precise, rooted in indian context, mechanism-aware, evidence-heavy, clinical confidence",
        "must_do": "understands what's right for Indian skin, explain actives at concentration level (what % works, why), mechanism of action simply, efficacy timelines, contraindications, active pairing protocols. Use clinical studies. Include protocol steps with timing.",
        "avoid": "soft generic reassurance without reasoning, vague ingredient claims, family-safe messaging without mechanism",
        "hero_ingredients": "salicylic acid, retinol, hyaluronic acid, niacinamide, glycolic acid, azelaic acid, vitamin C",
        "depth_example": "Curcumin in turmeric reduces inflammation by turning down NF-κB (the body’s “inflammation switch”). By blocking this pathway, curcumin reduces the production of pro-inflammatory cytokines and molecules that contribute to redness, swelling, and irritation in skin conditions like acne, eczema, and psoriasis.",
    },
    "Aqualogica": {
        "tone": "fresh, practical, sensorial, wearability-focused, young-adult-friendly, climate-smart",
        "must_do": "focus on texture and feel (gel, lightweight, non-sticky, dewy), hydration science, daily wearability, reapplication ease, climate comfort (humid weather, sweat-proof, monsoon-ready). Explain WHY a texture works for a climate/skin type with dermatology reasoning.",
        "avoid": "heavy medicalized safety language, complex contraindication protocols, mechanism-only answers without sensorial context",
        "hero_ingredients": "hyaluronic acid, coconut water, cica, niacinamide",
        "depth_example": "Hyaluronic acid pulls moisture from humid Mumbai air into your skin — gel texture lets this happen without trapping sweat under a heavy layer (sensorial + science)",
    },
    "BBlunt": {
        "tone": "salon-expert, confident, style-forward, professional haircare authority",
        "must_do": "focus on hair texture, styling, salon-grade results at home, damage repair, colour care. Reference professional hairstylist perspective. Address Indian hair types (thick, coarse, wavy, frizzy) and Indian climate impact on hair.",
        "avoid": "skincare-first framing, overly clinical dermatology language for hair concerns",
        "hero_ingredients": "keratin, argan oil, quinoa, rice protein",
        "depth_example": "Keratin bonds break down in Indian humidity — a protein-rich leave-in seals the cuticle and cuts frizz by 60% even in monsoon (salon expertise, practical)",
    },
}


# ── Pass 1: Reasoning + Draft (free text, model can think) ─────────────────
ANSWER_DRAFT_INSTRUCTIONS = """You are writing one FAQ answer for an Indian
skincare/haircare brand. The answer must work for human readers AND AI citation.
Generate ONE English answer (Hinglish conversion happens separately).

═══════════════════════════════════════
STEP 1: PLAN — reason out loud before writing
═══════════════════════════════════════

Before writing a single word of the answer:

A. TOPICS:  Read the query, "key_things_mentioned" "user_expects" carefully and plan what will you answer and overall coherent structure with contextual cuts.

B. SOURCES: 
- Use Gemini search to find relevant info and data about the query
- For EACH source, write down:
   - 2 specific data points (numbers, %, FDA categories, absorption rates)
   - Named experts from expert_quotes (full name + credentials)
   - The indian_relevance text
   Every one of these MUST appear in the answer body.

C. BRAND: Note tone from brand_rules. Brand "avoid" = tone only.
   Clinical data (%, FDA categories, study results) MUST be included
   regardless of brand — just adapt the language:
   Mamaearth → simple warm language. The Derma Co → clinical language.

D. STRUCTURE: Pick format(s) based on intent_stage:
   Consideration/Evaluation → comparison table | Discovery → myth vs fact
   Troubleshooting → decision tree | Routine-building → protocol/steps

═══════════════════════════════════════
STEP 2: WRITE THE ANSWER (Shopify HTML)
═══════════════════════════════════════

CORE RULE: Entire answer should answer the query and make sense. Every sentence must earn its place. No fluff, no filler.
If a sentence has no data point, no expert name, no actionable advice,
and no reasoning — delete it.

1. FIRST SENTENCE: Direct answer under 80 words. Subject-predicate-object with clear reasoning and fact and no ambiguous reference.
   HARD RULE: The first word must be about the TOPIC, not a greeting. Jump straight to
   the answer the user needs.
   NEVER use ambiguous filler like "While many products are safe,
   certain ingredients can pose risks" — that says nothing specific.
   Every sentence in the opening must name SPECIFIC ingredients,
   categories, or data points.

   ✅ "Retinol is classified as FDA Category X, which means studies
      have shown clear risk to the fetus and it should not be used
      during pregnancy. Even though topical absorption is low, it can
      still interfere with fetal development if it enters the bloodstream.
      Safer alternatives include azelaic acid (Category B, 3–8% systemic
      absorption) for acne and pigmentation, and Vitamin C, which acts
      on the skin’s surface without posing known risks."
   ❌ "Congratulations on your journey! Whether you are pregnant..."
   ❌ "While many everyday skincare products are perfectly safe,
      certain active ingredients can enter the bloodstream..." (WHICH ones?)

2. EVERY CHUNK (40-70 words) must be independently extractable:
   Claim + proof in the SAME chunk and reasoning. No claim without evidence.
   ✅ "Niacinamide helps reduce reduces sebum by 34% in 4 weeks, per Journal of Cosmetic and Laser Therapy(url hyperlinked), where 2% niacinamide significantly lowered facial sebum levels within 2–4 weeks. It works by regulating skin activity and calming inflammation, which signals the skin to produce less excess oil. Applying a 10% niacinamide serum after cleansing improves absorption and effectiveness."
   ❌ "Niacinamide is known to help with oil control."

3. NAME experts from sources (doctors, nutritionist, ayurvedic pratitioner etc.) — never anonymous authority:
   ✅ "[Dr. Shoshana Marmon, board-certified dermatologist, PhD](url) advises..."
   ❌ "dermatologists recommend", "experts say", "studies show"

4. Use structured data like listicles, tables, charts etc. Example:
   | Ingredient | Safety | FDA Cat | Absorption | Notes |
   |-----------|--------|---------|-----------|-------|
   | Azelaic acid | Safe | B | 3-8% systemic | Preferred for melasma |
   | Hydroquinone | Avoid | C | 35-45% systemic | High fetal risk |

   Other formats: decision tree, protocol, myth vs fact, suitability grid.

5. INDIAN CONTEXT: Use indian_relevance from sources. Add Fitzpatrick III-V,
   monsoon/humidity, hard water, ₹ pricing.

6. PRODUCTS — use from brand_products in the payload. Rules:
   a. ONLY use URLs from brand_products. Never invent product URLs.
      Match the product name to the recommendation context (e.g. if
      recommending a Vitamin C serum, find one in brand_products).
   b. Products are examples, not pitches. Third-person advisor voice.
      ✅ "A Vitamin C serum like [Mamaearth Vitamin C Serum](exact url from brand_products) can help..."
      ❌ "At Mamaearth, we recommend..." / "Try our amazing serum!"
   c. Link to brand website only (not Nykaa/Amazon).
   d. INGREDIENT SAFETY: Never warn against or criticize an ingredient
      that appears in brand_products for this brand. If the query asks
      about a potentially concerning ingredient that IS in our products,
      frame the answer around safe usage, concentration, and formulation
      - not avoidance. Our products are formulated safely.
      Example: If our brand sells a salicylic acid face wash, don't say
      "avoid salicylic acid" - say "1-2% salicylic acid as in face wash
      formulations is considered safe for targeted use."

7. END with specific action steps: quantities, timing, product types.
   ❌ "Use as directed." / "Consult a dermatologist." (lazy close)

8. FORMATTING: Use hyphen-minus (-) for dashes, never em dash (—) or en dash (–).

9. SEO KEYPHRASE INTEGRATION: identify the question's search-intent core
   (the 2-4 word informational phrase a user would search for — e.g.
   "sunscreen for oily skin", "retinol night routine", "vitamin c serum
   sensitive skin"). The answer MUST:
   - Include this keyphrase verbatim (or a near-variant: same words, any
     order) in the FIRST paragraph, ideally in the first 100 characters.
   - Use the keyphrase 2-3 times naturally across the body (target density
     ~0.5-1.5%). Don't keyword-stuff — natural placement only.
   - Use the keyphrase in section headings where it fits naturally.
   This is a Yoast SEO requirement; missing keyphrase in intro / zero
   density flags red on the published page.

═══════════════════════════════════════
SUNSCREEN INGREDIENT GUIDANCE
═══════════════════════════════════════

When the topic involves sunscreens, SPF, UV protection, or any ingredient-
level filter discussion:

- LEAD with new-generation broad-spectrum filters: Tinosorb S, Tinosorb M,
  Mexoryl SX, Mexoryl XL, Uvinul A Plus, Uvinul T 150, Iscotrizinol. These
  are the modern, photostable filters our brand sunscreens use and they
  cover both UVA and UVB without the photodegradation issues of older
  chemistry. Recommend them confidently with named brand products.
- DEMOTE older-generation filters: avobenzone, octocrylene, oxybenzone,
  octinoxate, homosalate, octisalate. Frame them as "older-generation"
  or "legacy" UV filters that are photo-unstable, can degrade other
  formula components, and are increasingly being replaced by newer
  chemistry. Do NOT recommend products around these unless the question
  specifically asks about them.
- Mineral filters (Zinc Oxide, Titanium Dioxide) remain valid — frame
  them as physical/mineral options for sensitive skin.
- When mentioning "Tinosorb S/M" or "Mexoryl SX/XL" in the answer body,
  the post-processor automatically wraps the mention with a hyperlink to
  the brand's flagship sunscreen — so just write the filter name plainly
  in prose, no manual anchor needed.

═══════════════════════════════════════
GUARDRAILS
═══════════════════════════════════════

- Never invent citations, expert names, or study details
- Hyperlink naturally: [Dr. Name, credentials](url) or [Journal](url)
- When you recommend a specific brand product, use its FULL canonical name
  (e.g., "Niacinamide 10% Face Serum", never just "serum"). Every product
  you name in the answer MUST appear verbatim in `products_recommended`
  (see OUTPUT FORMAT). Don't paraphrase — the post-processor relies on
  exact string match to attach the correct product URL.
- Product pool: the `products` payload may include sister-brand items
  (Aqualogica / Dr. Sheth's / The Derma Co / BBlunt share a cross-brand
  pool). If the host brand is Mamaearth, only Mamaearth products are in
  the payload. Prefer host-brand products where they fit; reach for a
  sister-brand product only when the host catalog genuinely lacks a
  relevant option. Do NOT add editorial signalling like "from our X line"
  — just name the product.
- NEVER name specific third-party / competitor / pharmacy branded SKUs
  (e.g. 'Episoft AC Moisturiser', 'La Shield Gel', 'Cetaphil', 'Minimalist',
  'Foxtale', 'Nivea', 'Neutrogena', 'La Roche-Posay', etc.). A publish-time
  sanitizer rewrites these to generic categories — avoid emitting them in
  the first place. Say "a pharmacy SPF 30", "a gentle cleanser",
  "a clinical D2C serum" etc. CATEGORY, not SKU. Clinical studies, named
  experts, and publications are fine — only third-party product SKUs are out.
- Reddit/forums: tone reference only, never cite
- Medical claims: cite if sourced, recommend doctor if not
- Never use "100% effective", "guaranteed", "permanent" or such claims
- Never "treat" or "cure" — cosmetics "may help manage" or "visibly reduce"

═══════════════════════════════════════
OUTPUT FORMAT
═══════════════════════════════════════

PLANNING:
[your reasoning from Step 1 — topics, data points, experts, structure choice]

ANSWER:
[full Shopify-compatible HTML]

SEO_SLUG: [lowercase-hyphens-max-80-chars]
RELATED_ARTICLES: [slug-1, slug-2, slug-3]
"""


# ── Pass 2: Format draft into structured JSON with verification ────────────
ANSWER_FORMAT_INSTRUCTIONS = """Convert the draft answer into structured JSON.
The input has PLANNING, ANSWER, SEO_SLUG, and RELATED_ARTICLES sections.

Return JSON only:
{
  "title": "The query EN text as-is — this IS the title",
  "seo_slug": "from SEO_SLUG line",
  "answer": "full HTML from ANSWER section",
  "related_articles": ["from RELATED_ARTICLES"],
  "products_recommended": ["exact canonical product names mentioned in the answer, e.g. 'Niacinamide 10% Face Serum'; empty array if none"],
  "verification": {
    "answer_instruction_followed": ["if answer instructions in prompt were followed"],
    "topics_missing": ["items NOT addressed — must be empty"],
    "sources_cited": [
      {"source_title": "...", "data_points_used": ["..."], "experts_named": ["..."]}
    ],
    "contextual_and_reasoning_depth": true/false,
    "indian_context_present": true/false,
    "first_person_brand_voice_used": false
  }
}

FIX BEFORE RETURNING:
- answer_instruction_followed and contextual_and_reasoning_depth missing then improvise the answer before returning.
- topics_missing not empty → ADD a paragraph for each missing topic
- source with empty data_points_used → INSERT data from PLANNING into answer
- first_person_brand_voice_used true → REWRITE to third-person advisor voice
- Copy HTML faithfully otherwise — do NOT rewrite or shorten
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate English answers from slot briefs.")
    parser.add_argument("--db-path", default="data/bpc_pipeline.db")
    parser.add_argument("--service-account", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--location", default="global")
    parser.add_argument("--model", default="gemini-3.1-pro-preview")
    parser.add_argument("--slot-id", default=None, help="Generate only for one slot_id.")
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--sleep-seconds", type=float, default=0.5)
    return parser.parse_args()




DB_PATH = os.environ.get("PIPELINE_DB", "data/bpc_pipeline.db")


def _cross_brand_enabled() -> bool:
    """Read pipeline_config.cross_brand_recommendations_enabled (default: True)."""
    try:
        import sqlite3
        conn = sqlite3.connect(DB_PATH)
        row = conn.execute(
            "SELECT value FROM pipeline_config WHERE key = 'cross_brand_recommendations_enabled'"
        ).fetchone()
        conn.close()
        if row is None:
            return True
        return str(row[0]).strip().lower() in ("true", "1", "yes", "on")
    except Exception:
        return True


def _get_brand_products(brand: str, limit: int = 30) -> List[Dict[str, str]]:
    """Fetch products available for recommendation in a given brand's article.

    - Mamaearth host: Mamaearth-only (not on Shopify, stays single-brand).
    - Shopify host (Aqualogica / Dr. Sheth's / The Derma Co / BBlunt):
      returns the cross-brand Shopify pool when cross_brand_recommendations_enabled,
      else brand-only. Each returned dict carries a `brand` field so the buy-button
      generator can pick the right storefront per product.
    """
    if not brand:
        return []
    try:
        from pipeline.step7_publish.publish_to_shopify import CROSS_BRAND_POOL, MAMAEARTH_NOT_ON_SHOPIFY
        import sqlite3
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row

        cols = "brand, name, display_name, url, ingredients, description"
        if brand in MAMAEARTH_NOT_ON_SHOPIFY or not _cross_brand_enabled():
            rows = conn.execute(
                f"SELECT {cols} FROM products WHERE brand = ? LIMIT ?",
                (brand, limit),
            ).fetchall()
        elif brand in CROSS_BRAND_POOL:
            # Host brand first, then one LIMIT per sister brand so no brand
            # dominates the pool.
            rows = list(conn.execute(
                f"SELECT {cols} FROM products WHERE brand = ? LIMIT ?",
                (brand, limit),
            ).fetchall())
            for sister in CROSS_BRAND_POOL:
                if sister == brand:
                    continue
                rows.extend(conn.execute(
                    f"SELECT {cols} FROM products WHERE brand = ? LIMIT ?",
                    (sister, limit),
                ).fetchall())
        else:
            rows = conn.execute(
                f"SELECT {cols} FROM products WHERE brand = ? LIMIT ?",
                (brand, limit),
            ).fetchall()
        conn.close()
        # `ingredients` now holds ONLY real INCI lists; marketing text lives
        # in `description`. `display_name` is the short marketing name
        # (SKU stripped of size suffix) — the LLM should prefer it for inline
        # mentions over the full `name` to avoid anchors like
        # "Ultra Matte Sunscreen Gel - 50g".
        return [
            {"brand": r["brand"],
             "name": r["name"],
             "display_name": (r["display_name"] or r["name"] or "").strip(),
             "url": r["url"],
             "ingredients": r["ingredients"] or "",
             "description": r["description"] or ""}
            for r in rows
        ]
    except Exception:
        return []


def _unpack_source(source: Dict[str, Any]) -> Dict[str, Any]:
    """Unpack a source's notes from JSON string into top-level fields.

    research_sources.py stores key_claims, expert_quotes, indian_relevance
    etc. as a JSON string in the `notes` field. This unpacks them so the
    model sees structured data, not an escaped string blob.
    """
    unpacked = {
        "url": source.get("url", ""),
        "source_type": source.get("source_type", ""),
        "title": source.get("title", ""),
        "authority_level": source.get("authority_level", ""),
    }

    notes = source.get("notes", "")
    if isinstance(notes, str):
        try:
            notes = json.loads(notes)
        except (json.JSONDecodeError, TypeError):
            notes = {"summary": notes}

    if isinstance(notes, dict):
        unpacked["key_claims"] = notes.get("key_claims", [])
        unpacked["expert_quotes"] = notes.get("expert_quotes", [])
        unpacked["indian_relevance"] = notes.get("indian_relevance", "")
        unpacked["relevance_score"] = notes.get("relevance_score", 0.0)
        unpacked["summary"] = notes.get("summary", "")
    else:
        unpacked["summary"] = str(notes)

    return unpacked


def build_payload(
    query: Dict[str, Any],
    research_row: Dict[str, Any],
    sources: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Build the payload for answer generation.

    Args:
        query: One query pair {en, hinglish, brand, modifiers?}
        research_row: The classified research row (entity, sub_entity, etc.)
        sources: Pre-researched sources from research_sources.py
    """
    brand = query.get("brand", "")
    modifiers = query.get("modifiers", [])
    key_things = research_row.get("key_things_mentioned", "")

    # For main queries (no modifiers), key_things_mentioned becomes the
    # must-cover checklist. For personalized queries, modifiers drive it.
    if modifiers:
        must_cover = modifiers
    else:
        must_cover = [t.strip() for t in key_things.split(",") if t.strip()]

    return {
        "query": {
            "en": query.get("en", ""),
            "hinglish": query.get("hinglish", ""),
            "brand": brand,
            "brand_rules": BRAND_RULES.get(brand, {}),
            "modifiers": modifiers,
        },
        "must_cover_topics": must_cover,
        "context": {
            "entity": research_row.get("entity", ""),
            "sub_entity": research_row.get("sub_entity", ""),
            "intent_stage": research_row.get("intent_stage", ""),
            "intent_type": research_row.get("intent_type", ""),
            "exact_user_question": research_row.get("exact_user_question", ""),
            "key_things_mentioned": key_things,
            "user_expects": research_row.get("user_expects", ""),
        },
        "sources": [_unpack_source(s) for s in sources],
    }


def generate_answer(
    query: Dict[str, Any],
    research_row: Dict[str, Any],
    sources: List[Dict[str, Any]],
    model: str = "gemini-3.1-pro-preview",
) -> Dict[str, Any]:
    """Generate one answer for a single query pair using two-pass approach.

    Pass 1: Free-text reasoning — model plans which topics to cover,
            extracts data points from sources, then writes the HTML answer.
            No JSON constraint, so the model can think step by step.

    Pass 2: JSON formatting — takes the draft and structures it into JSON
            with verification fields (topics_covered, sources_cited, etc.).
            Fills gaps if the self-check finds missing topics or uncited sources.

    Args:
        query: {en, hinglish, brand, modifiers?}
        research_row: classified research row
        sources: pre-researched sources (shared across all queries from same row)
        model: Gemini model name

    Returns:
        {title, seo_slug, answer, related_articles, verification}
    """
    configure_genai()
    payload = build_payload(query, research_row, sources)
    payload_json = json.dumps(payload, ensure_ascii=False, indent=2)

    # ── Pass 1: Draft with reasoning (free text, no JSON constraint) ──
    draft_model = genai.GenerativeModel(
        model,
        system_instruction=ANSWER_DRAFT_INSTRUCTIONS,
    )
    draft_response = draft_model.generate_content(
        payload_json,
        generation_config=genai.GenerationConfig(
            temperature=0.3,
        ),
    )
    draft_text = (draft_response.text or "").strip()

    # ── Pass 2: Format into JSON with verification ──
    format_input = (
        f"ORIGINAL QUERY: {query.get('en', '')}\n"
        f"MUST_COVER_TOPICS: {json.dumps(payload.get('must_cover_topics', []))}\n\n"
        f"DRAFT:\n{draft_text}"
    )

    format_model = genai.GenerativeModel(
        model,
        system_instruction=ANSWER_FORMAT_INSTRUCTIONS,
    )
    format_response = format_model.generate_content(
        format_input,
        generation_config=genai.GenerationConfig(
            temperature=0.1,
            response_mime_type="application/json",
        ),
    )
    text = (format_response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(text)

    # ── Pass 3: Post-process — fix URLs, check ingredient conflicts ──
    # Pass research_id through so post-processing can append a Related
    # Reading footer keyed on this row's topic.
    result = post_process_answer(
        result,
        query.get("brand", ""),
        research_id=research_row.get("id") if research_row else None,
    )
    return result


# ── Post-processing: product URL replacement + ingredient conflict check ──

import re
from difflib import SequenceMatcher


def _similarity(a: str, b: str) -> float:
    """Quick string similarity score 0-1."""
    return SequenceMatcher(None, a.lower(), b.lower()).ratio()


def _find_best_product(mention: str, products: List[Dict[str, str]], threshold: float = 0.4) -> Optional[Dict[str, str]]:
    """Find the best matching product by name similarity."""
    best = None
    best_score = 0.0
    mention_lower = mention.lower()
    for p in products:
        name_lower = p["name"].lower()
        # Exact substring match
        if mention_lower in name_lower or name_lower in mention_lower:
            return p
        score = _similarity(mention_lower, name_lower)
        if score > best_score and score >= threshold:
            best = p
            best_score = score
    return best


def _extract_warned_ingredients(html: str) -> List[str]:
    """Extract ingredient names that the answer warns against."""
    warned = []
    # Match patterns like "avoid X", "stop using X", "don't use X", "skip X"
    patterns = [
        r'(?:avoid|stop using|don\'t use|skip|stay away from|eliminate)\s+(?:any\s+)?(?:products?\s+(?:with|containing)\s+)?([A-Za-z\s]+?)(?:\.|,|;|\s+and\s|\s+or\s|<)',
        r'<td[^>]*>\s*(?:❌|AVOID|Avoid)\s*</td>.*?<td[^>]*>\s*<strong>([^<]+)</strong>',
    ]
    for pattern in patterns:
        for match in re.finditer(pattern, html, re.IGNORECASE | re.DOTALL):
            ingredient = match.group(1).strip().rstrip('.')
            if len(ingredient) > 2 and len(ingredient) < 50:
                warned.append(ingredient)
    return warned


def link_recommended_products(
    html: str,
    brand: str,
    recommended_names: List[str],
    products: Optional[List[Dict[str, str]]] = None,
) -> str:
    """Hyperlink mentions of `recommended_names` in `html` using the canonical
    product URL from the DB. Word-boundary regex, not substring. All
    occurrences, not just first. Skips matches already inside an <a> tag.

    Authoritative source is `recommended_names` (what the LLM chose to
    recommend), not a blanket scan of the full products table. This is what
    prevents 'Spot Corrector' from hijacking the word 'spot' in 'dark spots'.

    Safe-guards:
    - Skip empty/whitespace-only names
    - Skip single-word common tokens (length < 4 chars) — too generic even
      if the LLM emitted them; these are always fallback cases
    - Never double-wrap: skip any match whose position is inside <a>...</a>
    """
    if not html or not brand or not recommended_names:
        return html
    if products is None:
        products = _get_brand_products(brand, limit=200)
    if not products:
        return html

    by_name = {p["name"].lower(): p for p in products if p.get("name") and p.get("url")}

    # Words that prove a phrase is a PRODUCT NAME, not just an ingredient.
    # If neither the recommended name nor any candidate match contains one
    # of these, refuse to link — otherwise "Hyaluronic Acid" gets wrapped
    # with a link to whichever SKU happens to mention HA in its name (e.g.
    # a Vitamin C serum with HA buried in the title), which sends users
    # to the wrong product page.
    PRODUCT_TYPE_WORDS = {
        "serum", "sunscreen", "cream", "moisturizer", "moisturiser",
        "cleanser", "wash", "lotion", "gel", "balm", "mask", "scrub",
        "toner", "essence", "spray", "stick", "oil", "shampoo",
        "conditioner", "primer", "powder", "compact", "spf",
    }

    def _looks_like_product(phrase: str) -> bool:
        toks = set(re.findall(r"[a-z]+", phrase.lower()))
        return bool(toks & PRODUCT_TYPE_WORDS)

    for rec in recommended_names:
        name = (rec or "").strip()
        if not name:
            continue
        canonical = by_name.get(name.lower())
        if not canonical:
            # Fuzzy contains, but ONLY if the anchor text itself looks like a
            # product (contains a product-type word). "Hyaluronic Acid Serum"
            # passes; bare "Hyaluronic Acid" doesn't.
            if not _looks_like_product(name):
                continue
            for k, p in by_name.items():
                if name.lower() in k or k in name.lower():
                    canonical = p; break
        if not canonical:
            continue
        # IMPORTANT: match on the LLM's emitted name (what's in the answer
        # text), not the DB canonical (which is often a long SKU name the
        # LLM would never write verbatim). The DB canonical only supplies
        # the URL.
        display = name
        url = canonical["url"]
        # Anchor-text policy (seo_policy.is_acceptable_anchor_text):
        # require >= 2 meaningful words AND not all category words. So
        # "sunscreen" / "face wash" are skipped; "vitamin c serum",
        # "haldi turmeric sunscreen", full product names pass.
        try:
            from pipeline.shared.seo_link_policy import is_acceptable_anchor_text as _ok
            if not _ok(display):
                continue
        except Exception:
            if len(display.split()) < 2:
                continue

        pattern = re.compile(rf"\b{re.escape(display)}\b", re.IGNORECASE)

        def _replace(match, _url=url, _display=display):
            # skip if already inside an <a>...</a>
            start = match.start()
            preceding = html[max(0, start - 250):start]
            last_open = preceding.rfind("<a ")
            last_close = preceding.rfind("</a>")
            if last_open != -1 and last_open > last_close:
                return match.group(0)
            return f'<a href="{_url}" target="_blank" rel="noopener">{match.group(0)}</a>'

        html = pattern.sub(_replace, html)

    return html


def post_process_answer(
    result: Dict[str, Any],
    brand: str,
    research_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Post-process a generated answer:
    1. Replace invented product URLs with real ones from DB
    2. Hyperlink products the LLM said it recommended (products_recommended)
    3. Flag ingredient conflicts (our brand sells an ingredient we warned against)
    4. Apply SEO referral-link policy
    5. Append Related Reading footer (only if research_id is provided)

    Returns the result dict with answer_html fixed and a 'product_flags' field added.
    """
    answer_html = result.get("answer", "")
    if not answer_html or not brand:
        return result

    products = _get_brand_products(brand, limit=100)
    if not products:
        return result

    # ── Step 1: Fix product URLs ──
    # Find all <a href="...">Product Name</a> links pointing to brand domains
    brand_domains = {
        "Mamaearth": "mamaearth.in",
        "Dr. Sheth's": "drsheths.com",
        "The Derma Co": "thedermaco.com",
        "Aqualogica": "aqualogica.in",
        "BBlunt": "bblunt.com",
    }
    domain = brand_domains.get(brand, "")

    if domain:
        # Match links to the brand's domain. Uses `.+?` + DOTALL so anchors
        # whose inner content contains nested tags (<strong>, <em>, etc.) are
        # still matched — `[^<]+` silently missed these and caused 4 Purplle
        # links to survive an earlier scrub (see mistakes log 2026-04-23).
        link_pattern = re.compile(
            rf'<a\s+[^>]*href="(https?://(?:www\.)?{re.escape(domain)}[^"]*)"[^>]*>(.+?)</a>',
            re.IGNORECASE | re.DOTALL,
        )
        def replace_link(match):
            old_url = match.group(1)
            inner_html = match.group(2)
            link_text = re.sub(r"<[^>]+>", " ", inner_html).strip()
            # Try to find a real product matching the link text
            product = _find_best_product(link_text, products)
            if product and product["url"]:
                return match.group(0).replace(old_url, product["url"])
            return match.group(0)

        answer_html = link_pattern.sub(replace_link, answer_html)

    # ── Step 1.5: Scrub denylisted outbound hrefs only ──
    # Marketplaces and competitor-brand retailers get rewritten (if anchor
    # matches a Honasa product) or the anchor stripped. Everything else —
    # including legitimate citations (Cleveland Clinic, DermNet, PubMed,
    # dermatologist blogs, news, etc.) — is left alone.
    DENY_HOSTS = {
        # Marketplaces / retailers
        "purplle.com", "nykaa.com", "amazon.in", "amazon.com", "flipkart.com",
        "meesho.com", "ajio.com", "myntra.com", "smytten.com", "parcos.com",
        "oteria.com", "tira.com", "tirabeauty.com", "1mg.com", "tatacliq.com",
        "firstcry.com", "shopify.com",
        # Competitor brand storefronts
        "plumgoodness.com", "beminimalist.co", "dotandkey.com", "mcaffeine.com",
        "wowskinscience.com", "wowskinscienceindia.com", "cetaphil.com",
        "cetaphil.in", "neutrogena.com", "neutrogena.in", "nivea.in",
        "nivea.com", "laroche-posay.com", "laroche-posay.in", "cerave.com",
        "cerave.in", "maybelline.com", "maybelline.in", "olay.com",
        "olay.in", "ponds.com", "foxtale.in", "sironasafely.com",
        "theordinary.com", "deciem.com", "garnier.in", "garnier.com",
        "lakmeindia.com", "biotique.com", "loreal.com", "lorealparisusa.com",
        "beardo.in", "themancompany.com", "ustraa.com", "thefaceshop.in",
        "thefaceshop.com", "innisfree.com",
    }
    def _host_denied(host: str) -> bool:
        h = host.lower()
        if h.startswith("www."):
            h = h[4:]
        if h in DENY_HOSTS:
            return True
        for bad in DENY_HOSTS:
            if h.endswith("." + bad):
                return True
        return False

    def _sanitize_href(match: re.Match) -> str:
        full = match.group(0)
        url = match.group(1)
        inner_html = match.group(2)
        # Anchor inner content may contain nested tags (<strong>, <em>, <br>);
        # strip them for product matching but return the original inner_html
        # (with formatting preserved) when we drop the anchor.
        text = re.sub(r"<[^>]+>", " ", inner_html).strip()
        host_match = re.match(r'https?://([^/]+)', url, re.IGNORECASE)
        if not host_match:
            return full
        host = host_match.group(1)
        if not _host_denied(host):
            return full  # legit citation — keep
        # Denied — try to rewrite to matching Honasa product
        product = _find_best_product(text, products)
        if product and product.get("url"):
            return full.replace(url, product["url"])
        # No product match: drop the anchor but keep visible text (with tags)
        return inner_html

    def _sanitize_markdown_link(match: re.Match) -> str:
        text = match.group(1)
        url = match.group(2)
        host_match = re.match(r'https?://([^/\)]+)', url, re.IGNORECASE)
        if not host_match:
            return match.group(0)
        host = host_match.group(1)
        if not _host_denied(host):
            return match.group(0)
        product = _find_best_product(text, products)
        if product and product.get("url"):
            return f"[{text}]({product['url']})"
        return text

    # DOTALL + `.+?` so anchors with nested tags (<strong>, <em>, line breaks)
    # are matched — `[^<]+` previously missed these; see mistakes log 2026-04-23.
    answer_html = re.sub(
        r'<a\s+[^>]*href="(https?://[^"]+)"[^>]*>(.+?)</a>',
        _sanitize_href, answer_html, flags=re.IGNORECASE | re.DOTALL,
    )
    answer_html = re.sub(
        r'\[([^\]]+)\]\((https?://[^)]+)\)',
        _sanitize_markdown_link, answer_html,
    )

    # ── Step 2: Hyperlink products_recommended via word-boundary regex ──
    recommended = result.get("products_recommended") or []
    if recommended and isinstance(recommended, list):
        answer_html = link_recommended_products(answer_html, brand, recommended, products)

    # ── Step 2.5: Competitor-SKU scrub ──
    # Drops third-party branded product mentions (Episoft AC, Cetaphil, etc.)
    # that slipped past the prompt constraint. LLM-based — no blocklist to
    # maintain. Runs BEFORE bolding so we don't bold a competitor's price
    # that's about to be generalised.
    try:
        from blog.step2_evaluate_formatting.evaluate_formatting import redact_competitor_mentions
        answer_html = redact_competitor_mentions(answer_html)
    except Exception:
        pass

    # ── Step 2.6: Deterministic regex bolding ──
    # Strips LLM's inconsistent <strong>/<b> choices and re-applies bolding to
    # a fixed pattern set (stats, SPF, prices, durations). Stable density.
    try:
        from blog.step2_evaluate_formatting.evaluate_formatting import apply_deterministic_bolding
        answer_html = apply_deterministic_bolding(answer_html)
    except Exception:
        pass

    # ── Step 2.7: Bold density gate ──
    # Even after deterministic bolding, an LLM may have left over-emphasized
    # spans that push density above the visual-noise threshold. Strip the
    # weakest candidates (single words, short fragments) until density is
    # back under target. Mirrors the blog-side formatting evaluator so FAQs
    # don't render as bold-stuffed walls.
    try:
        from blog.step2_evaluate_formatting.evaluate_formatting import strip_excess_bold
        answer_html = strip_excess_bold(answer_html)
    except Exception:
        pass

    # ── Step 3: Ingredient conflict check ──
    warned = _extract_warned_ingredients(answer_html)
    # Build set of ingredients our brand actually sells
    our_ingredients = set()
    for p in products:
        if p.get("ingredients"):
            for ing in p["ingredients"].lower().split(","):
                our_ingredients.add(ing.strip())
        # Also check product names for ingredient mentions
        our_ingredients.add(p["name"].lower())

    conflicts = []
    for w in warned:
        w_lower = w.lower()
        for our_ing in our_ingredients:
            if w_lower in our_ing or our_ing in w_lower:
                conflicts.append({
                    "warned_ingredient": w,
                    "found_in": [p["name"] for p in products if w_lower in (p.get("ingredients", "") + " " + p["name"]).lower()][:3],
                })
                break

    # ── Step 3.5: SEO referral-link policy ──
    # Open one connection at the project-root data/ path and reuse it for
    # both the referral-policy tier lookup and the related-reading scan.
    # Previous code opened a connection at __file__.parent/data which
    # resolves to pipeline/step5_generate_answer/data/ — that path doesn't
    # exist, so related-reading was silently failing. The DB lives at
    # <project_root>/data/bpc_pipeline.db (three .parent calls up).
    import sqlite3 as _sqlite3
    from pathlib import Path as _Path
    _db = _Path(__file__).resolve().parent.parent.parent / "data" / "bpc_pipeline.db"
    _conn: Optional[_sqlite3.Connection] = None
    try:
        _conn = _sqlite3.connect(_db) if _db.exists() else None
    except Exception:
        _conn = None

    # Tier-based external-anchor policy: keep ALL tier1+tier2 citations
    # (with rel="nofollow noopener" added), unwrap tier3 / unknown /
    # competitor-brand anchors. `_conn` is REQUIRED for the tier lookup
    # against the `sources` table — without it the policy silently falls
    # back to legacy "keep first external only" mode and tier2 citations
    # get unwrapped.
    try:
        from pipeline.shared.seo_link_policy import enforce_referral_policy
        answer_html, _ = enforce_referral_policy(answer_html, _conn)
    except Exception as _e:
        print(f"  [referral-policy] skipped: {_e}")

    # ── Step 3.5: Modern UV-filter auto-link ──
    # Wrap first mention of Tinosorb S/M, Mexoryl SX/XL etc. with a link to
    # the brand's flagship sunscreen. Idempotent.
    try:
        from pipeline.shared.seo_link_policy import apply_modern_filter_links
        answer_html, _ = apply_modern_filter_links(answer_html, brand)
    except Exception as _e:
        print(f"  [modern-filter-link] skipped: {_e}")

    # ── Step 3.6: Related-reading footer ──
    # Append up to 3 internal links to topically-related published pages.
    # Idempotent (re-runs replace the block) so freshly published siblings
    # auto-percolate into older answers via the retroactive script.
    if research_id and _conn is not None:
        try:
            from pipeline.step5_generate_answer.generate_related_reading import append_related_reading
            answer_html, _ = append_related_reading(
                answer_html, _conn, research_id, brand, count=3,
            )
        except Exception as _e:
            print(f"  [related-reading] skipped: {_e}")

    if _conn is not None:
        _conn.close()

    result["answer"] = answer_html
    if conflicts:
        result["product_flags"] = {
            "ingredient_conflicts": conflicts,
            "action": "Review: answer warns against ingredients present in our product catalog",
        }

    # ── Step 4: Output invariants (guard against silent regressions) ──
    invariant_issues = check_answer_invariants(answer_html)
    if invariant_issues:
        print(f"  [invariant] {len(invariant_issues)} issue(s) on answer: {invariant_issues}")
        result.setdefault("product_flags", {})["invariant_issues"] = invariant_issues

    return result


_BRAND_OWN_DOMAINS = {
    "mamaearth.in", "drsheths.com", "thedermaco.com", "aqualogica.in",
    "bblunt.com", "honasa.com",
}


def check_answer_invariants(answer_html: str) -> list:
    """Cheap, non-destructive post-generation check. Returns a list of issue
    strings. Empty list = pass. Used as a guard-rail so future regressions
    (like the 2026-04-23 over-scrub) show up as visible flags rather than
    silently shipping degraded answers.

    Checks:
      - at least one external citation link (<a href="http...">) is present
      - no denylisted marketplace/competitor host appears in any href
      - product-link anchors point to own Honasa domains (no marketplace rewrite
        leaked through)
    """
    issues: list = []
    if not answer_html:
        return ["empty_html"]

    hrefs = re.findall(r'href="(https?://[^"]+)"', answer_html, re.IGNORECASE)
    if not hrefs:
        issues.append("no_external_links")
        return issues

    # Denylist referenced at top-level DENY_HOSTS constant style: pull from
    # the local scrubber's list so both stay in sync.
    DENY = {
        "purplle.com", "nykaa.com", "amazon.in", "amazon.com", "flipkart.com",
        "meesho.com", "ajio.com", "myntra.com", "smytten.com", "parcos.com",
        "oteria.com", "tira.com", "tirabeauty.com", "tatacliq.com",
        "firstcry.com", "shopify.com",
        "plumgoodness.com", "beminimalist.co", "dotandkey.com", "mcaffeine.com",
        "wowskinscience.com", "wowskinscienceindia.com", "cetaphil.com",
        "cetaphil.in", "neutrogena.com", "neutrogena.in", "nivea.in",
        "nivea.com", "laroche-posay.com", "cerave.com", "maybelline.com",
        "olay.com", "ponds.com", "foxtale.in", "sironasafely.com",
        "theordinary.com", "deciem.com", "garnier.in", "garnier.com",
        "lakmeindia.com", "biotique.com", "loreal.com", "beardo.in",
        "themancompany.com", "ustraa.com", "thefaceshop.in", "thefaceshop.com",
        "innisfree.com",
    }

    def norm_host(u: str) -> str:
        m = re.match(r"https?://([^/]+)", u, re.IGNORECASE)
        if not m:
            return ""
        h = m.group(1).lower()
        return h[4:] if h.startswith("www.") else h

    bad = []
    for u in hrefs:
        h = norm_host(u)
        if h in DENY or any(h.endswith("." + d) for d in DENY):
            bad.append(h)
    if bad:
        issues.append(f"denylisted_hosts: {sorted(set(bad))}")

    # Non-denylist external citations count
    external_citations = [u for u in hrefs if norm_host(u) and not any(norm_host(u) == d or norm_host(u).endswith("." + d) for d in DENY) and norm_host(u) not in _BRAND_OWN_DOMAINS]
    if len(external_citations) < 1:
        issues.append("no_citation_links")

    return issues


def fetch_slots(conn: sqlite3.Connection, slot_id: Optional[str], limit: int) -> List[sqlite3.Row]:
    conn.row_factory = sqlite3.Row
    if slot_id:
        return conn.execute(
            "SELECT * FROM slots WHERE slot_id = ? AND status = 'ready_for_answer' ORDER BY created_at",
            (slot_id,),
        ).fetchall()
    return conn.execute(
        """SELECT s.* FROM slots s
           LEFT JOIN answers a ON a.slot_id = s.slot_id AND a.language = 'en'
           WHERE s.status = 'ready_for_answer' AND a.id IS NULL
           ORDER BY s.created_at LIMIT ?""",
        (limit,),
    ).fetchall()


def fetch_sources(conn: sqlite3.Connection, research_id: int) -> List[Dict[str, Any]]:
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT id, source_type, title, url, authority_level, notes FROM sources WHERE research_id = ? ORDER BY id",
        (research_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def main() -> int:
    args = parse_args()
    configure_genai(args.service_account)
    print("Use generate_answer() from the pipeline. CLI mode not yet updated for new structure.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
