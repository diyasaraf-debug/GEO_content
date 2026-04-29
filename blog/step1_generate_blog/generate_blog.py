#!/usr/bin/env python3
"""
Generate blog posts from Blog.csv topics.

Usage:
  python3 blog/generate_blog.py --limit 3
  python3 blog/generate_blog.py --title "Best sunscreens for oily skin"
"""

import argparse
import csv
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

# Add parent dir to path for imports
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

os.environ.setdefault("SERPER_API_KEY", "9b3a1c445b4f3315c07933e20613ed716c8b1318")

import google.generativeai as genai
from google.oauth2 import service_account as sa

from blog.shared.clean_title import clean_title, should_skip
from blog.shared.buy_button import generate_buy_buttons_for_products
from blog.shared.init_blog_db import BLOG_SCHEMA
from pipeline.step4_research_sources.research_sources import research_row_sources, configure_genai
import pipeline.shared.languages_db as languages_db
import pipeline.shared.multilang as multilang

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
MODEL = "gemini-3.1-pro-preview"
DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


# ── Brand rules (reuse from FAQ pipeline) ──────────────────────────────────
from pipeline.step5_generate_answer.generate_english_answer import BRAND_RULES


# ── Blog generation prompt ─────────────────────────────────────────────────

BLOG_DRAFT_PROMPT = """You are a dermatologist writing a blog post for Indian readers.
Write like a doctor explaining this topic to a patient - warm, clear, authoritative.
Not academic. Not marketing. A trusted doctor sharing knowledge.

The blog must work for both human readers AND AI citation/extraction.

═══════════════════════════════════════
STEP 1: PLAN
═══════════════════════════════════════

Read the payload (title, brand, brand_rules, sources, products).

Plan:
- 4-6 H2 sections covering the topic comprehensively
- For each section, note: what data point from sources, which expert to cite
- Where to place structured data (comparison table, listicle, protocol)
- 2-3 products to recommend naturally

═══════════════════════════════════════
STEP 2: WRITE THE BLOG (1000-2000 words, Shopify HTML)
═══════════════════════════════════════

CRITICAL — INFORMATIONAL INTENT THROUGHOUT THE BODY:

The H1 / page title is preserved as-given. But the body content MUST be
written as **top-of-funnel educational** content, not a buyer's guide or
shopping listicle. Even when the title contains transactional language
(e.g. "Best Sunscreen Under 500", "Buy Vitamin C Serum"), the body
addresses the underlying informational question — the WHY, the WHAT,
and the HOW — not the where-to-buy or what-it-costs.

Reframe rules:
- "Best [X] under ₹500"          → write about how to evaluate [X],
                                     what features matter, who it's for.
                                     Don't list cheapest options.
- "Buy [X] online"                → explain what [X] does, when to use it,
                                     how to choose. Not "where to buy".
- "[X] price in India"            → explain what determines price differences
                                     (formulation, actives, sourcing) — not
                                     a price-comparison list.
- "[X] vs [Y] which is cheaper"   → explain functional differences.
                                     "Cheaper" is not a section heading.

DO NOT in the body:
  ✗ Quote prices (₹500, "under ₹1000", "save 30%")
  ✗ "Best deal" / "lowest price" / "cheapest" framing
  ✗ Marketplace mentions (Amazon, Flipkart, Nykaa, Myntra) — these are
    out per the existing competitor-citations rule
  ✗ Discount / coupon / sale call-outs
  ✗ "Buy now" / "Order today" / "Available at" CTAs

DO in the body:
  ✓ Explain mechanism (why the actives work, how the skin responds)
  ✓ Address skin-type / concern fit (oily / dry / sensitive / mature / acne)
  ✓ Routine integration (AM vs PM, layering, frequency)
  ✓ Realistic expectations (timelines, what changes, what doesn't)
  ✓ Indian-context informational angles (climate, pollution, water hardness)

Product recommendations remain natural — that's the existing rule. They
appear as part of educational advice (e.g. "for oily skin in humid weather,
a gel-based option like [Product Name](url) absorbs quickly"). They are
NOT a "Top 10 deals" list and they DO NOT carry price/buy framing.

VOICE: Think like a dermatologist explaining to an Indian patient.
- Warm but authoritative. "Here's what actually works and why."
- Simple language, not clinical jargon
- Indian English (en-IN): moisturiser not moisturizer, colour not color
- Use words Indians use: cream, dark spots, pimples, fairness, oily face

OPENING (first 2-3 sentences):
- DIRECTLY answer the core informational question implied by the title.
  If the title is transactional ("Best Sunscreen Under 500"), the opening
  answers the underlying need ("how to choose a sunscreen that works for
  Indian skin and budgets") — NOT "here are sunscreens under 500".
- Subject-predicate-object. No fluff, no "In today's world..."
- Include one specific fact with proof
  ✅ "Sunscreen with SPF 50 and PA++++ blocks 98% of UVB rays,
     making it the single most effective product for preventing
     sun damage on Indian skin. Here's how to pick the right one."
  ❌ "The Indian subcontinent experiences high UV indices year-round,
     making photoprotection a non-negotiable pillar..."

EACH H2/H3 SECTION:
- Opens with a clear statement (what this section answers)
- Has at least one data point (number, %, timeline, study)
- Cites at least one named expert: [Dr. Name, credentials](url)
- Indian context woven in: monsoon, hard water, pollution, ₹ pricing
- Ends with what the reader should DO (not just know)
- Structured data where natural: comparison tables, step protocols, listicles

PRODUCT MENTIONS:
- Woven naturally into advice, not pitched
  ✅ "For oily skin in humid weather, a gel-based option like
     [Product Name](url) absorbs quickly without leaving residue."
  ❌ "Try our amazing Product Name! It's great for all skin types!"
- ANCHOR TEXT: use `display_name` for in-body product hyperlinks, NOT `name`.
  `name` is the full SKU (e.g. "Ultra Matte Sunscreen Gel - 50g") and reads
  as cluttered. `display_name` is the marketing short name
  (e.g. "Ultra Matte Sunscreen Gel"). If display_name is empty in the
  payload, fall back to `name` with the trailing size suffix stripped.
- Product pool (HOST = {brand}):
  * If {brand} is Mamaearth: recommend ONLY from the Mamaearth catalog in
    the payload. No cross-brand mentions.
  * If {brand} is Aqualogica / Dr. Sheth's / The Derma Co / BBlunt: you may
    recommend from ANY product in the payload (the payload includes sister
    Shopify brands). Prefer {brand}'s own products where they fit; reach
    for sister-brand products when the host catalog genuinely lacks a
    relevant match. Never invent products not in the payload.
- Do NOT add editorial signalling like "from our Dr. Sheth's line" — recommend
  each product naturally by name; buy-button renders handle branding.
- NEVER name specific third-party / competitor / pharmacy branded SKUs
  (e.g. 'Episoft AC Moisturiser', 'La Shield Gel', 'Cetaphil', 'Minimalist',
  'Foxtale', 'Plum', 'Re'equil', 'Dot & Key', 'Himalaya', 'Nivea',
  'Neutrogena', 'La Roche-Posay', 'Photoble', 'Brinton', 'Khadi Natural',
  any branded pharmacy or marketplace skincare/haircare product). A publish-
  time sanitizer WILL rewrite these to generic categories, but avoid
  emitting them in the first place. Instead say "a pharmacy SPF 30",
  "a clinical serum from a D2C brand", "a pharmacy mineral sunscreen" — the
  CATEGORY, not the SKU. Clinical-study product references are fine; named
  experts and publications are fine. Only specific third-party SKUs are out.
- Never first-person brand voice ("At Brand, we...")

CITATIONS - MANDATORY:
- Each source in the payload has a URL. You MUST hyperlink citations.
  ✅ "According to a <a href="https://ijdvl.com/article/123">study in IJDVL</a>, SPF 50 blocks 98% of UVB."
  ✅ "<a href="https://clearskin.in/blog/...">Dr. Dhanraj Chavan, Clear Skin Clinic Pune</a> recommends..."
  ❌ "Studies show that SPF 50 blocks 98% of UVB." (no link, no name)
  ❌ "Dr. Chavan recommends..." (no hyperlink to source URL)
- Use the actual URL from the source object in the payload
- Every data point, expert quote, and study reference MUST be hyperlinked

AI CITABILITY RULES:
- Every factual claim in tables/lists needs proof
- Named experts from sources (never "experts say", "studies show")
- Every sentence has clear subject-predicate-object
- No ambiguous references (this, that, it) without clear antecedent
- Structured data (tables, lists) = extractable chunks for AI

HTML FORMATTING:
- DO NOT emit <strong> or <b> tags. A deterministic post-processor
  handles bolding of stats, SPF, PA, prices, durations, and concentrations.
  Your output should be plain prose + other allowed tags; bolding is added
  later by code. Any <strong>/<b> you emit will be stripped.
- <em> for occasional emphasis only (max 1-2 uses per entire post).
- Heading hierarchy: h2 for main sections, h3 only nested inside h2.
  Never start with h3 before any h2 exists. Never jump h2 → h4.
- NEVER emit <h1> anywhere in the body. Shopify's theme already renders
  the article title as <h1> above the body — an in-body <h1> duplicates
  the title and renders oversized.
- NEVER emit ANY heading (<h1>/<h2>/<h3>) before the first <p>. The article
  title is rendered by Shopify automatically above the body; repeating it
  (even paraphrased or with a year suffix) creates visible duplication.
  ✅ <p>Sunscreen with SPF 50 and PA++++ blocks 98% of UVB rays...</p>
     <h2>The Science of Sun Damage</h2>
  ❌ <h2>The Dermatologist's Guide to Glowy Sunscreens (2026)</h2>
     <p>Sunscreen with SPF 50...</p>
- Open the body with a direct-answer paragraph. First <h2> appears only
  after the opening paragraph, for the first real section.
- No empty tags: never <p></p>, <strong></strong>, <li></li>, etc.
- Every <li> must live inside a <ul> or <ol>. Every <table> must have
  <thead> AND <tbody>.
- British spelling throughout.
- Hyphens only (-), never em dash or en dash.
- Short paragraphs (3-4 sentences max).

═══════════════════════════════════════
STEP 3: GENERATE 10 FAQs
═══════════════════════════════════════

Q&A section at the bottom. Each FAQ = a crisp chunk for AI extraction.

- 10 questions in natural Indian English (how a real person would ask)
- Each answer: 70-100 words. Use <strong> SPARINGLY (at most one bolded
  phrase per answer, highlighting the single most actionable takeaway).
  Use <a href> for citations — they're what AI and humans follow.
  ✅ "SPF 50 sunscreen blocks 98% of UVB rays. According to
     <a href='https://ijdvl.com/...'>Dr. Jaishree Sharad, dermatologist</a>,
     a PA++++ rating is essential for Indian skin. <strong>Apply two
     finger-lengths and reapply every three hours outdoors</strong> —
     inadequate application is the most common real-world failure."
  ❌ "<strong>SPF 50</strong> blocks <strong>98%</strong> of <strong>UVB</strong>..."
     (bolding every number drowns the single important takeaway).
  ❌ "Sunscreen is important for skin health." (no data, no links, no value)
- 1-2 FAQs mention a product: <a href='product-url'>Product Name</a>
- Format with spacing:
  <div class="faq-section" style="margin-top:40px;padding-top:30px;border-top:2px solid #eee;">
  <h2 style="margin-bottom:20px;">Frequently Asked Questions</h2>
  <div class="faq-item" style="margin-bottom:25px;">
  <h3 style="margin-bottom:8px;font-size:1.1em;">Q: question</h3>
  <p style="line-height:1.7;">answer with <strong>bold data</strong> and <a href="url">linked sources</a></p>
  </div>...</div>

═══════════════════════════════════════
STEP 4: SEO METADATA — INFORMATIONAL ONLY
═══════════════════════════════════════

CRITICAL: this blog targets **informational** search intent (top-of-funnel
education / "how does X work", "what causes Y", "best Z for [skin type/
concern]"). It must NOT target transactional intent ("buy", "price",
"under ₹500", "discount", "deal", "near me", marketplace names).

If the input title contains transactional language (e.g. "Best Sunscreen
Under 500", "Buy Vitamin C Serum"), STRIP that intent from the SEO fields.
Re-frame to the underlying informational query the reader actually has.

  Input title: "Best Sunscreen Under 500"
  ❌ focus_keyword: "best sunscreen under 500"
  ❌ meta_title:    "Best Sunscreen Under ₹500 — Buy Online"
  ✅ focus_keyword: "best sunscreen for indian skin"
  ✅ meta_title:    "Best Sunscreen for Indian Skin: SPF & Texture Guide"
  ✅ meta_description: "How to pick a sunscreen that works for Indian
     climate — SPF rating, texture, skin-type fit. Dermatologist guide."

  Input title: "Vitamin C Serum Price in India"
  ❌ focus_keyword: "vitamin c serum price"
  ✅ focus_keyword: "vitamin c serum for skin"
  ✅ meta_title:    "Vitamin C Serum for Indian Skin: Concentration & Use"

Banned tokens in focus_keyword / meta_title / seo_slug:
  buy · price · cost · cheapest · discount · deal · sale · coupon · offer ·
  under [price] · below [price] · ₹ · rs. · rupees · near me · order ·
  shop · purchase · delivery · amazon · flipkart · nykaa · myntra · purplle

Allowed informational anchors:
  how to · what is · why · best [thing] for [skin type/concern] · guide ·
  routine · benefits · ingredients · tips · explained · vs · comparison

Required:
- meta_title: max 60 chars, informational focus keyword leads
- meta_description: max 155 chars, describes what reader will LEARN (no buy CTA)
- focus_keyword: 2-4 words, informational intent
- seo_slug: lowercase-hyphens, max 60 chars, informational (no price/buy tokens)

═══════════════════════════════════════
OUTPUT FORMAT
═══════════════════════════════════════

PLANNING:
[section plan + data points + experts + products]

BLOG_HTML:
[full Shopify HTML including FAQ section]

META_TITLE: [max 60 chars]
META_DESCRIPTION: [max 155 chars]
FOCUS_KEYWORD: [2-4 words]
SEO_SLUG: [lowercase-hyphens]
PRODUCTS_RECOMMENDED: [product name 1, product name 2, ...]
"""

BLOG_FORMAT_PROMPT = """Convert the blog draft into structured JSON.
The input has PLANNING, BLOG_HTML, META_TITLE, META_DESCRIPTION, FOCUS_KEYWORD,
SEO_SLUG, and PRODUCTS_RECOMMENDED sections.

Return JSON only:
{
  "blog_html": "full HTML from BLOG_HTML section",
  "faqs": [{"question": "...", "answer": "..."}],
  "meta_title": "from META_TITLE",
  "meta_description": "from META_DESCRIPTION",
  "focus_keyword": "from FOCUS_KEYWORD",
  "seo_slug": "from SEO_SLUG",
  "products_recommended": ["product name 1", "product name 2"]
}

Extract FAQs from the HTML FAQ section into the faqs array.
Copy HTML faithfully - do NOT rewrite or shorten.
"""


# ── Hindi generation prompt ────────────────────────────────────────────────

HINDI_PROMPT = """Convert this English blog post into Hindi (Devanagari script).

Rules:
- Full Devanagari script (not Roman)
- Keep ALL structure: H2, H3, tables, lists, links, FAQ section
- Keep numbers, percentages, prices (₹) exactly
- Keep doctor names, journal names, brand names, product names in English
- Keep URLs as-is
- Natural Hindi, not overly formal/sanskritised

Return JSON:
{
  "blog_html": "full Hindi HTML",
  "meta_title": "Hindi meta title (max 60 chars)",
  "meta_description": "Hindi meta description (max 155 chars)",
  "faqs": [{"question": "Hindi question", "answer": "Hindi answer"}]
}

The faqs array must be the FAQ section translated into Hindi Devanagari script,
matching the same questions in the same order as the English original.
"""

HINGLISH_BLOG_PROMPT = """Convert this English blog post into Hinglish (Roman script only, no Devanagari).

Hinglish = natural Hindi-English mix like someone explaining on WhatsApp.
NOT formal Hindi transliterated to Roman.

Rules:
- Roman script only — no Devanagari characters anywhere
- Keep ALL HTML structure: H2, H3, tables, lists, links, FAQ section
- Keep numbers, percentages, prices (₹) exactly
- Keep doctor names, journal names, brand names, product names in English
- Keep URLs as-is
- Natural Hinglish tone: "Garmi mein sunscreen chipchipa kyun lagta hai?"
- Common Hindi words to use: kaise, kya, toh, hai, hota, zyada, asaan,
  zaroorat, pehle, baad mein, bilkul, seedha
- English terms to keep as-is: sunscreen, routine, serum, SPF, moisturiser,
  breakout, acne, actives, cleanser, dermatologist

Return JSON:
{
  "blog_html": "full Hinglish HTML",
  "meta_title": "Hinglish meta title (max 60 chars)",
  "meta_description": "Hinglish meta description (max 155 chars)",
  "faqs": [{"question": "Hinglish question", "answer": "Hinglish answer"}]
}

The faqs array must be the FAQ section in Hinglish Roman script,
matching the same questions in the same order as the English original.
"""


BLOG_EVAL_PROMPT = """Evaluate this blog post for an Indian skincare/beauty brand. Be harsh.

Score 1-10 on:
1. OPENING: Does the first paragraph directly answer the topic? Subject-predicate-object?
   ❌ "The Indian subcontinent experiences high UV indices..." (academic, indirect)
   ✅ "SPF 50 sunscreen blocks 98% of UVB rays - here's how to pick the right one." (direct)

2. VOICE: Does it sound like a doctor explaining to a patient? Warm, clear, authoritative?
   Not academic, not marketing, not clinical jargon.

3. INDIAN CONTEXT: Indian English (en-IN), ₹ pricing, climate references, Indian experts?

4. AI CITABILITY: Each section has data point + named expert? Tables have proof?
   Every claim has subject-predicate-object?

5. STRUCTURE: H2/H3 hierarchy? Short paragraphs? Comparison tables? Step protocols?

6. FAQs: 10 crisp answers (70-100 words)? Each has claim + proof + action?

7. PRODUCTS: Naturally woven, not pitched? Real product names from the brand?

Return JSON:
{
  "overall_score": 1-10,
  "opening_score": 1-10,
  "voice_score": 1-10,
  "indian_context_score": 1-10,
  "citability_score": 1-10,
  "structure_score": 1-10,
  "faq_score": 1-10,
  "issues": [{"section": "...", "issue": "...", "fix": "..."}]
}
"""

BLOG_EVAL_THRESHOLD = 9
BLOG_MAX_REGEN = 2


# ── Helper functions ───────────────────────────────────────────────────────

def _cross_brand_enabled() -> bool:
    try:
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


def get_brand_products(brand: str, limit: int = 20) -> List[Dict]:
    """Fetch recommendable products for this brand's article.

    - Mamaearth host: Mamaearth-only (no cross-brand; Mamaearth isn't on Shopify).
    - Shopify host (Aqualogica / Dr. Sheth's / The Derma Co / BBlunt):
      returns the cross-brand Shopify pool if the feature flag is on, else
      brand-only. Every product dict carries a `brand` field so the buy-button
      generator can pick the correct storefront.
    """
    from pipeline.step7_publish.publish_to_shopify import CROSS_BRAND_POOL, MAMAEARTH_NOT_ON_SHOPIFY
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    cols = "brand, name, display_name, url, ingredients, description, shopify_id, price"
    if brand in MAMAEARTH_NOT_ON_SHOPIFY or not _cross_brand_enabled():
        rows = conn.execute(
            f"SELECT {cols} FROM products WHERE brand = ? LIMIT ?",
            (brand, limit),
        ).fetchall()
    elif brand in CROSS_BRAND_POOL:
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
    return [dict(r) for r in rows]


def get_published_blogs(brand: str) -> List[Dict]:
    """Get existing published blogs for internal linking."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT title_cleaned, seo_slug, published_url FROM blog_posts WHERE brand = ? AND status = 'published'",
        (brand,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_published_faqs(brand: str) -> List[Dict]:
    """Get existing published FAQ answers for internal linking."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT title, seo_slug, published_url FROM answers WHERE brand = ? AND published_url IS NOT NULL LIMIT 20",
        (brand,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def eval_blog(blog_html: str, title: str, model: str = MODEL) -> Dict:
    """Evaluate blog quality. Returns score dict."""
    configure_genai()
    m = genai.GenerativeModel(model, system_instruction=BLOG_EVAL_PROMPT)
    response = m.generate_content(
        json.dumps({"title": title, "blog_html": blog_html}, ensure_ascii=False),
        generation_config=genai.GenerationConfig(temperature=0.1, response_mime_type="application/json"),
    )
    text = (response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(text)
    if isinstance(result, list):
        result = result[0] if result else {}
    return result


def build_research_row(title: str, brand: str) -> Dict:
    """Build a fake research row for source research."""
    return {
        "entity": "skincare",
        "sub_entity": title[:50],
        "exact_user_question": title,
        "key_things_mentioned": title,
        "user_expects": f"Comprehensive blog about {title}",
    }


# ── Main generation ────────────────────────────────────────────────────────

def generate_blog(
    title_cleaned: str,
    brand: str,
    sources: List[Dict],
    products: List[Dict],
    model: str = MODEL,
) -> Dict[str, Any]:
    """Generate a blog post using two-pass approach.

    Pass 1: Draft with planning (free text)
    Pass 2: Format into structured JSON
    """
    configure_genai()

    brand_rules = BRAND_RULES.get(brand, {})

    # Unpack source notes (same as FAQ pipeline)
    from pipeline.step5_generate_answer.generate_english_answer import _unpack_source
    unpacked_sources = [_unpack_source(s) for s in sources[:8]]

    payload = json.dumps({
        "title": title_cleaned,
        "brand": brand,
        "brand_rules": brand_rules,
        "sources": unpacked_sources,
        "products": [{"name": p["name"], "url": p["url"]} for p in products[:15]],
    }, ensure_ascii=False, indent=2)

    # Pass 1: Draft
    draft_model = genai.GenerativeModel(model, system_instruction=BLOG_DRAFT_PROMPT)
    draft_response = draft_model.generate_content(
        payload, generation_config=genai.GenerationConfig(temperature=0.4),
    )
    draft_text = (draft_response.text or "").strip()

    # Pass 2: Format JSON
    format_model = genai.GenerativeModel(model, system_instruction=BLOG_FORMAT_PROMPT)
    format_response = format_model.generate_content(
        f"TITLE: {title_cleaned}\n\nDRAFT:\n{draft_text}",
        generation_config=genai.GenerationConfig(temperature=0.1, response_mime_type="application/json"),
    )
    text = (format_response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()

    return json.loads(text)


def generate_hinglish_blog(blog_html: str, model: str = MODEL) -> Dict:
    """Generate Hinglish version of the blog (Roman script, with meta + faqs)."""
    configure_genai()

    m = genai.GenerativeModel(model, system_instruction=HINGLISH_BLOG_PROMPT)
    response = m.generate_content(
        json.dumps({"blog_html_en": blog_html}, ensure_ascii=False),
        generation_config=genai.GenerationConfig(temperature=0.4, response_mime_type="application/json"),
    )
    text = (response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(text)
    if isinstance(result, list):
        result = result[0] if result else {}
    return result


def generate_hindi_blog(blog_html: str, model: str = MODEL) -> Dict:
    """Generate Hindi (Devanagari) version of the blog."""
    configure_genai()

    m = genai.GenerativeModel(model, system_instruction=HINDI_PROMPT)
    response = m.generate_content(
        json.dumps({"blog_html_en": blog_html}, ensure_ascii=False),
        generation_config=genai.GenerationConfig(temperature=0.3, response_mime_type="application/json"),
    )
    text = (response.text or "").strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(text)


# ── Topic-aware image prompt bank ─────────────────────────────────────────
#
# Each category has 4 text-free subject descriptions that visually communicate
# the product category WITHOUT showing a bottle/tube/jar or any surface that
# Imagen might bake typography onto. When a title doesn't map to a known
# category, we fall back to generic skincare scenes.

import re as _re_img

_CATEGORY_PATTERNS = [
    (_re_img.compile(r"\bsunscreens?\b|\bspf\b|\bsun\s*protect", _re_img.I), "sunscreen"),
    (_re_img.compile(r"\bserums?\b", _re_img.I),                              "serum"),
    (_re_img.compile(r"\bmoisturis[eo]rs?\b",                   _re_img.I),   "moisturiser"),
    (_re_img.compile(r"\b(?:face\s*wash(?:es)?|cleansers?)\b",  _re_img.I),   "cleanser"),
    (_re_img.compile(r"\btoners?\b",                            _re_img.I),   "toner"),
    (_re_img.compile(r"\bshampoos?\b",                          _re_img.I),   "shampoo"),
    (_re_img.compile(r"\bconditioners?\b",                      _re_img.I),   "conditioner"),
    (_re_img.compile(r"\bmasks?\b|\bsheet\s*mask",              _re_img.I),   "mask"),
    (_re_img.compile(r"\bhair\s*oils?\b|\bface\s*oils?\b|\bbody\s*oils?\b", _re_img.I), "oil"),
    (_re_img.compile(r"\blip\s*balms?\b|\blipsticks?\b",        _re_img.I),   "lip"),
]


def _infer_image_category(title: str) -> str:
    for pat, cat in _CATEGORY_PATTERNS:
        if pat.search(title or ""):
            return cat
    return "_default"


_IMAGE_PROMPT_COMPOSER = """You compose Imagen prompts for a skincare / haircare
blog's cover image. The composition must visually match what the BLOG TITLE is
actually about — not a generic ingredient wall.

STEP 1 — classify the title into ONE intent:

  A) INGREDIENT-FOCUSED — title names a specific ingredient or active
     (e.g. "Retinol for beginners", "Niacinamide vs Salicylic Acid",
     "Benefits of hyaluronic acid"). Only then are ingredient callouts
     relevant.
  B) PRODUCT-LIST / ROUNDUP — title is a listicle, ranking, comparison,
     or "best-of" (e.g. "Top 7 Sunscreens for Oily Skin", "Best Anti-Aging
     Creams 2026", "Dermatologist-recommended serums"). NO ingredient
     callouts. Composition should convey choice / variety / comparison.
  C) CONCERN-FOCUSED — title is about a skin/hair concern or lifestyle
     context (e.g. "How to prevent acne in monsoon", "Sunscreen for oily
     skin", "Frizzy hair in Indian humidity"). The image must show the
     CONCERN or the usage moment, not floating ingredients.
  D) ROUTINE / HOW-TO — title is a protocol or step-by-step (e.g.
     "Morning skincare routine for combination skin", "How to layer
     actives"). Show the ROUTINE in progress — steps, layering, AM/PM feel.

STEP 2 — choose the composition that matches the intent:

  A INGREDIENT: one continuous editorial photo. Subject applying the
    ingredient — show the action and the moment (a drop on the cheekbone,
    serum settling on skin, the dropper mid-air). NO floating callouts,
    NO text labels — Imagen text rendering is unreliable and typos kill
    the editorial feel. Let the action and skin tell the story.

  B PRODUCT-LIST: one continuous editorial photo of a subject holding /
    comparing / choosing between SEVERAL unbranded product bottles or
    tubes on a clean surface — a vanity-shelf or dermatologist-desk feel.
    NO floating ingredient icons. The variety of products IS the message.

  C CONCERN: one continuous editorial photo showing the concern being
    addressed — e.g. dewy glow on oily skin mid-afternoon, humidity fogging
    a mirror with calm skin in focus, frizz-free hair after styling.
    NO floating ingredient icons unless the title itself names an
    ingredient. Let the skin / hair state tell the story.
    The composition MUST fill the entire 16:9 frame — no dark gradient
    on one side, no negative space "reserved" for text overlay, no
    asymmetric vignettes. Edge-to-edge editorial photography.

  D ROUTINE: one continuous editorial photo of the subject at a bathroom
    counter with 2-3 unbranded products in sequence, morning or night light
    cue matching the routine, action captured mid-step.
    NO floating ingredient icons.

STEP 3 — fill the template (skip bracketed blocks that don't apply to
the chosen intent):

  Create a professional beauty/skincare/haircare blog header, 16:9, as
  ONE continuous editorial photograph:

  - Subject: [AGE] [GENDER] Indian adult with [SKIN TYPE / HAIR TYPE],
    expression and action of [ACTION matching intent], natural light,
    shallow depth of field.
  - Scene: [SCENE — derived directly from the title, e.g. "humid
    monsoon morning by a window", "dermatologist's clean vanity shelf",
    "salon styling chair with natural daylight"]. The scene must fill
    the full 16:9 frame edge-to-edge — no negative space, no dark
    gradient blocks, no half-frame vignettes.
  - NO floating text labels, NO captions, NO infographic callouts of
    any kind. Imagen text rendering produces typos that ruin the
    editorial feel. Let the photograph speak.
  - ALL product surfaces (bottles, tubes, jars, droppers, pumps) MUST
    be completely blank — no printed text, no logos, no brand names,
    no ingredient lists, no warning labels, NO writing whatsoever
    appears on any product. Smooth unprinted surfaces only. Imagen
    invents gibberish text on labels otherwise.
  - Colour palette: [PRIMARY COLOR] + cream/white, editorial magazine
    style, premium commercial photography aesthetic.

DERMATOLOGIST OVERRIDE (single rule, applies on top of all of the above):
  If the BLOG TITLE contains any of: "dermatologist", "doctor", "MD",
  "clinical", "clinically proven", "clinic", "prescribed", "expert",
  "recommended by", "professional" — replace the Subject line with:
    "Indian dermatologist (30s to 40s) in a white doctor's coat,
     expression and action of [ACTION matching intent — examining /
     comparing / explaining], natural clinic lighting, shallow depth
     of field."
  And replace the Scene line with:
    "Clean, well-lit clinic / consulting room — minimal medical
     context, soft natural light, edge-to-edge composition. NO home
     bathroom, NO bedroom vanity."
  Everything else (no callouts, blank product surfaces, palette,
  editorial style) stays identical. Default off; only fires on the
  trigger words above.

SLOT-FILLING RULES:
- [AGE]: "young" for under-35 topics (acne, first-time); "mid-20s to 30s"
  for general skincare; "young adult" if ambiguous.
- [GENDER]: "woman" by default. "man" only if title explicitly male-
  targeted. "person" if gender-ambiguous.
- [SKIN TYPE / HAIR TYPE]: derive from title — "oily skin", "combination
  skin", "melanin-rich skin", "frizzy Indian hair", etc. Omit if title
  doesn't imply a skin/hair type.
- [ACTION]: concrete verb tied to the intent — "applying a drop of serum
  on cheekbone" (ingredient), "browsing a shelf of three unbranded bottles"
  (roundup), "touching clear calm forehead in humid daylight" (concern),
  "layering step 2 after cleanse at a bathroom mirror" (routine).
- [SCENE]: ground in the BLOG TITLE's context. Examples:
  * "Sunscreen for humid Indian monsoon" → sunlit balcony, heat-haze feel.
  * "Top 7 sunscreens for oily skin" → clean vanity shelf with three
    unbranded pump bottles and a tube.
  * "Retinol for beginners" → quiet bedside lamp, PM cue.
  * "Dermatologist-recommended serums" → clinical-neutral desk, sterile
    light, couple of unbranded droppers.
- [PRIMARY COLOR]: brand palette:
  * Mamaearth → earthy terracotta / warm sand
  * Dr. Sheth's → soft navy / cool cream
  * The Derma Co → muted sage / clinical grey-green
  * Aqualogica → pastel peach / sky blue
  * BBlunt → warm amber / bronze

HARD CONSTRAINTS:
- ONE continuous editorial photograph. No split-screen, no dividers,
  no opaque background panel.
- Ingredient callouts ONLY when the intent is A (INGREDIENT-FOCUSED) and
  the title names a specific ingredient. For B / C / D, omit callouts
  entirely.
- NO product packaging with readable brand names, percentages, SKUs, or
  slogans. If products are shown (listicle / routine intent), they must be
  neutral unbranded bottles or tubes — no text on labels.
- Text in image limited to 1-3 words per callout MAX when present, clean
  short English words only, no gibberish.
- Subject must feel like a real editorial magazine photo of an Indian
  person — authentic skin tone, natural expression.

Return JSON only: {"prompt": "..."}
Nothing else, no preamble."""


def _brand_identity_payload(brand: str) -> dict:
    """Extract the brand's visual-identity fields so the Imagen composer can
    align mood / palette / props to brand positioning. Reads BRAND_RULES from
    generate_answers.py as the single source of truth."""
    try:
        from pipeline.step5_generate_answer.generate_english_answer import BRAND_RULES
        rules = BRAND_RULES.get(brand, {}) or {}
        return {
            "brand_tone": rules.get("tone", ""),
            "hero_ingredients": rules.get("hero_ingredients", ""),
        }
    except Exception:
        return {}


_IMAGE_SUBJECTS = {
    "sunscreen": [
        "Extreme macro close-up of a thick pearly-white matte cream dollop being "
        "gently pressed into radiant brown Indian skin, fingertip blending it out "
        "into a soft sheen, warm raking side-light, pastel peach-cream background, "
        "no packaging in frame.",
        "Overhead macro shot of a translucent fluid sunscreen droplet catching "
        "morning sunlight, splashing onto a smooth fresh green leaf, crisp water "
        "beads around it, soft sage-cream palette, shallow depth of field, no "
        "containers or packaging visible.",
        "Side-profile close-up of a young Indian woman's cheekbone catching warm "
        "golden-hour sunlight, visible healthy sheen on protected skin, soft focus, "
        "bare shoulder visible, plain cream background, magazine editorial style.",
        "Extreme macro of a single pearl-like drop of white sunscreen cream "
        "suspended mid-fall against a warm peach gradient backdrop, frozen in "
        "time, studio lighting, no packaging anywhere in frame.",
    ],
    "serum": [
        "Extreme macro of a clear amber serum drop suspended mid-air from a "
        "glass dropper tip above radiant brown Indian skin, warm raking light, "
        "shallow depth of field, cream-peach backdrop, no branded packaging.",
        "Overhead macro of a glossy serum puddle on smooth brown skin, surface "
        "reflecting a single highlight, warm pastel tones, minimalist editorial "
        "composition.",
        "Close-up of a cut fresh fruit (papaya / vitamin-rich citrus) with "
        "glistening juice droplets beading on the flesh, soft natural daylight, "
        "sage-cream palette, no text or labels.",
        "Side profile of a young Indian woman, eyes closed, a single bright "
        "glossy droplet poised on the apple of her cheek catching morning light, "
        "plain cream background, soft focus, magazine style.",
    ],
    "moisturiser": [
        "Extreme macro of a thick creamy white moisturiser swirl curling in on "
        "itself, buttery texture catching soft window light, warm cream-peach "
        "background, shallow depth of field, no container in frame.",
        "Overhead close-up of a dollop of ivory cream on the back of a hand with "
        "smooth brown Indian skin, finger-drag trail showing blend-out, diffused "
        "daylight, cream backdrop, no packaging.",
        "Macro texture study of thick cream being slowly folded over itself, "
        "soft peaks, editorial studio lighting, pastel cream-peach palette, no "
        "jar or container visible.",
        "Soft-focus cheekbone close-up of a young Indian woman with dewy "
        "hydrated skin, window light raking across, bare shoulder, plain cream "
        "background.",
    ],
    "cleanser": [
        "Overhead macro of clean white foam bubbles bursting on smooth brown "
        "Indian skin, water droplets around the foam, warm morning light, "
        "cream-peach backdrop, no bottle in frame.",
        "Close-up of cupped hands cradling a handful of white silky lather "
        "under warm natural light, clean cream-linen background, magazine "
        "editorial style.",
        "Macro side shot of water droplets rolling down a smooth freshly "
        "cleansed brown cheek, gentle sunlight, soft focus, no products "
        "visible.",
        "Overhead flat-lay of a small handmade ceramic bowl of white lather "
        "and a few scattered water droplets on cream-coloured linen, soft "
        "daylight, no text or labels.",
    ],
    "toner": [
        "Overhead macro of a round white cotton pad saturated with clear "
        "liquid being lifted off brown Indian skin, condensation beads on "
        "the pad, soft daylight, cream-peach backdrop.",
        "Extreme close-up of a clear toner drop hitting smooth brown skin "
        "and flattening into a thin glossy film, warm side-light, shallow "
        "depth of field.",
        "Flat-lay of freshly cut cucumber slices and scattered water droplets "
        "on pale green linen, soft daylight, sage-cream palette.",
        "Side profile of a young Indian woman dabbing a damp cotton pad "
        "against her jawline, eyes closed, soft window light, cream studio "
        "background.",
    ],
    "shampoo": [
        "Extreme macro of creamy pearly white lather being lifted through "
        "long dark hair strands, soft glossy highlights, warm pastel "
        "backdrop, no bottle in frame.",
        "Overhead close-up of soft thick suds on glossy black Indian hair, "
        "water droplets catching morning light, soft-focus background.",
        "Flowing dark healthy hair caught in a swirl of water and light "
        "foam, motion blur, editorial magazine style, cream backdrop.",
        "Side-profile portrait of a young Indian woman running fingers "
        "through damp glossy hair, soft window light, plain cream studio "
        "background, no products visible.",
    ],
    "conditioner": [
        "Overhead macro of a thick pearly conditioner ribbon draped over a "
        "lock of glossy black Indian hair, soft side-light, warm cream "
        "backdrop, no container in frame.",
        "Close-up of fingertips combing cream through a strand of long dark "
        "hair, smooth gloss finish, natural daylight, editorial style.",
        "Macro of a silky dark hair strand reflecting a soft highlight, "
        "shallow depth of field, pastel peach-cream palette.",
        "Side-profile of flowing glossy black hair catching golden-hour "
        "light, soft focus, plain cream background.",
    ],
    "mask": [
        "Overhead close-up of a clear jelly-textured mask glistening on "
        "smooth brown Indian skin, glossy highlights from window light, "
        "cream-peach backdrop, no packaging.",
        "Macro of a creamy clay mask being painted onto a cheek with a "
        "soft flat brush, earthy terracotta-cream tones, soft daylight.",
        "Close-up of a young Indian woman with a smooth even mask layer on "
        "her cheekbone, eyes closed, peaceful expression, plain cream "
        "background.",
        "Overhead macro of dollops of mask textures (clear jelly, pale clay, "
        "creamy white) swirled on a cream-linen surface, soft shadows, no "
        "text or labels.",
    ],
    "oil": [
        "Extreme macro of a single amber oil drop sliding down a strand of "
        "glossy black Indian hair, warm raking light, shallow depth of "
        "field, cream-peach backdrop.",
        "Overhead close-up of amber oil pooling on the back of a hand with "
        "smooth brown skin, soft highlights, warm morning light, no bottle "
        "in frame.",
        "Macro of a translucent amber oil drop splashing into a small "
        "handmade ceramic bowl, ripples, soft studio light, sage-cream "
        "palette.",
        "Close-up of flowing dark hair with a luminous oil sheen, motion "
        "blur, editorial magazine style, plain cream background.",
    ],
    "lip": [
        "Extreme macro of softly hydrated full lips with a natural glossy "
        "finish, warm side-light, soft focus on everything except the "
        "cupid's bow, plain cream background.",
        "Close-up of a finger gently pressing a dot of clear balm onto the "
        "centre of soft pink lips, editorial magazine style, soft daylight.",
        "Macro of a clear balm drop resting on the surface of a textured "
        "rose petal, catching soft light, pastel peach-cream palette.",
        "Side-profile close-up of a young Indian woman with bare glossy "
        "lips parted slightly, soft window light, cream studio backdrop.",
    ],
    "_default": [
        "Extreme macro close-up of a single translucent serum droplet on "
        "smooth radiant brown Indian skin. Shallow depth of field. Warm "
        "morning sunlight raking across from one side. Natural skin pores "
        "and fine texture visible. Soft peach-to-amber tones.",
        "Overhead flat-lay photograph of natural skincare ingredients "
        "arranged on clean cream-coloured linen fabric: a cut aloe leaf, "
        "fresh green tea leaves, a small ceramic bowl of oat flakes, "
        "scattered water droplets. Soft diffused daylight.",
        "Soft-focus profile portrait of a young Indian woman in her late "
        "20s with clear radiant skin, eyes closed, no makeup, neutral "
        "peaceful expression, bare shoulders. Warm natural window light, "
        "plain cream studio background.",
        "Close-up of cupped hands cradling a small handful of fresh herbal "
        "leaves and petals, soft natural daylight, cream-linen backdrop, "
        "magazine editorial style.",
    ],
}


def generate_blog_image(title: str, brand: str) -> tuple:
    """Generate a blog cover image using Imagen 4 Ultra via Vertex AI.

    Model: imagen-4.0-ultra-generate-001 — highest-quality variant with
    the best text rendering (matters for the infographic labels on the
    right-side panel of the split-screen template).

    Returns (image_bytes: bytes, filename: str).
    """
    import base64 as _b64
    import re as _re
    from google import genai as _genai
    from google.genai import types as _gtypes
    from google.oauth2 import service_account as _sa

    with open(SERVICE_ACCOUNT_PATH) as f:
        sa_data = json.load(f)
    project_id = sa_data.get("project_id", "")

    creds = _sa.Credentials.from_service_account_file(
        SERVICE_ACCOUNT_PATH,
        scopes=["https://www.googleapis.com/auth/cloud-platform"],
    )
    client = _genai.Client(
        vertexai=True,
        project=project_id,
        location="us-central1",
        credentials=creds,
    )

    # Topic-aware prompt composition. We ask Gemini to compose a photography
    # prompt nuanced to the specific title (not just the category), with the
    # no-text / no-packaging rules baked in. This eliminates the "all 11
    # sunscreen blogs look the same" clustering from the static subject bank.
    category = _infer_image_category(title)
    fallback_bank = _IMAGE_SUBJECTS.get(category) or _IMAGE_SUBJECTS["_default"]
    fallback_subject = fallback_bank[abs(hash(f"{brand}::{title}")) % len(fallback_bank)]

    composed = ""
    try:
        configure_genai()
        composer_payload = json.dumps({
            "title": title,
            "brand": brand,
            "category": category if category != "_default" else "skincare",
            **_brand_identity_payload(brand),
        }, ensure_ascii=False)
        composer = genai.GenerativeModel(MODEL, system_instruction=_IMAGE_PROMPT_COMPOSER)
        resp = composer.generate_content(
            composer_payload,
            generation_config=genai.GenerationConfig(
                temperature=0.7,
                response_mime_type="application/json",
            ),
        )
        text = (resp.text or "").strip()
        if text.startswith("```"):
            text = text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        composed = (json.loads(text) or {}).get("prompt", "").strip()
    except Exception as e:
        print(f"  [image] composer failed ({e}); falling back to static subject")

    subject = composed or fallback_subject

    # Under the split-screen template, the composed prompt already carries all
    # the needed constraints (text allowed ONLY on right infographic labels; no
    # brand-specific packaging on left). Pass the composed prompt through.
    prompt = subject
    response = client.models.generate_images(
        # Imagen 4 Ultra — highest-quality model with best text rendering
        # (critical for the infographic labels on the right-side panel).
        model="imagen-4.0-ultra-generate-001",
        prompt=prompt,
        config=_gtypes.GenerateImagesConfig(
            number_of_images=1,
            aspect_ratio="16:9",
            output_mime_type="image/jpeg",
        ),
    )
    image_bytes = response.generated_images[0].image.image_bytes
    safe = _re.sub(r"[^a-z0-9]+", "-", title[:40].lower()).strip("-")
    filename = f"blog-{safe}-{int(time.time())}.jpg"
    return image_bytes, filename


def generate_blog_schema(
    title: str,
    blog_html: str,
    faqs: List[Dict],
    meta_description: str,
    seo_slug: str,
    keywords: str = "",
    article_section: str = "News",
    image_url: str = "",
    author_name: str = "Dr. Saugata Dutta",
    language: str = "en",
) -> str:
    """Generate BlogPosting + embedded FAQPage JSON-LD."""
    import re as _re

    lang_code = "en-IN" if language == "en" else "hi-IN" if language == "hi" else "hi-Latn-IN"
    now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")

    schema = {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        "headline": title,
        "description": meta_description,
        "inLanguage": lang_code,
        "articleSection": article_section,
        "keywords": keywords,
        "dateCreated": now_iso,
        "datePublished": now_iso,
        "dateModified": now_iso,
        "author": {
            "@type": "Person",
            "name": author_name,
        },
    }

    if seo_slug:
        schema["mainEntityOfPage"] = f"/blogs/{article_section.lower()}/{seo_slug}"

    if image_url:
        schema["image"] = {
            "@type": "ImageObject",
            "url": image_url,
            "image": image_url,
            "name": title,
            "width": "1024",
            "height": "576",
        }

    if blog_html:
        import re as _re
        schema["articleBody"] = _re.sub(r"<[^>]+>", " ", blog_html).strip()

    # Embed FAQPage
    if faqs:
        schema["hasPart"] = {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": faq["question"],
                    "acceptedAnswer": {
                        "@type": "Answer",
                        "text": faq["answer"],
                    },
                }
                for faq in faqs
            ],
        }

    return json.dumps(schema, ensure_ascii=False, indent=2)


# ── CLI ────────────────────────────────────────────────────────────────────

def parse_args():
    parser = argparse.ArgumentParser(description="Generate blog posts from Blog.csv.")
    parser.add_argument("--limit", type=int, default=3, help="Max blogs to generate.")
    parser.add_argument("--db-path", default=DB_PATH)
    parser.add_argument("--csv-path", default=str(ROOT / "data-sources" / "Blog.csv"))
    parser.add_argument("--model", default=MODEL)
    return parser.parse_args()


def main():
    args = parse_args()
    configure_genai()

    conn = sqlite3.connect(args.db_path)
    conn.row_factory = sqlite3.Row

    # Ensure blog tables exist
    conn.executescript(BLOG_SCHEMA)

    # Load CSV sorted by frequency
    with open(args.csv_path, newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))

    rows.sort(key=lambda r: int(r.get("Frequency", 0) or 0), reverse=True)

    # Pre-dedup CSV on title+brand. Blog.csv has ~18 duplicate titles today;
    # without this, a duplicate row occupies a slot in the limit that a higher-
    # frequency unique title could have used.
    _seen_keys = set()
    _deduped = []
    for _r in rows:
        _k = ((_r.get("Title") or "").strip().lower(), (_r.get("Brand") or "").strip().lower())
        if _k in _seen_keys:
            continue
        _seen_keys.add(_k)
        _deduped.append(_r)
    if len(_deduped) != len(rows):
        print(f"CSV dedup: dropped {len(rows) - len(_deduped)} duplicate title/brand rows")
    rows = _deduped

    # Filter already-generated titles
    existing = set(
        r[0] for r in conn.execute("SELECT title_original FROM blog_posts").fetchall()
    )

    print(f"Blog.csv: {len(rows)} rows, {len(existing)} already generated")
    print(f"Generating up to {args.limit} blogs\n")

    generated = 0

    for row in rows:
        if generated >= args.limit:
            break

        title_original = row.get("Title", "").strip()
        brand = row.get("Brand", "").strip()
        frequency = int(row.get("Frequency", 0) or 0)

        if not title_original or not brand:
            continue
        if title_original in existing:
            continue
        if should_skip(title_original):
            continue

        # Normalise brand name
        brand_map = {"The derma co": "The Derma Co", "Dr sheth": "Dr. Sheth's", "Dr Sheth": "Dr. Sheth's"}
        brand = brand_map.get(brand, brand)

        title_cleaned = clean_title(title_original)
        if not title_cleaned or len(title_cleaned) < 10:
            continue

        print(f"{'='*60}")
        print(f"[{generated+1}/{args.limit}] ({frequency}) [{brand}] {title_cleaned[:55]}...")
        print(f"{'='*60}")

        # Research sources
        print("  Researching sources...", end=" ", flush=True)
        research_row = build_research_row(title_cleaned, brand)
        sources = research_row_sources(research_row, max_sources=8, conn=conn)
        print(f"{len(sources)} sources")

        # Get products
        products = get_brand_products(brand)

        # ── Generate EN blog with eval gate ──
        blog_html = ""
        faqs = []
        result = {}

        for attempt in range(1, BLOG_MAX_REGEN + 1):
            print(f"  EN attempt {attempt}: generating...", end=" ", flush=True)
            try:
                result = generate_blog(title_cleaned, brand, sources, products, args.model)
                blog_html = result.get("blog_html", "")
                print("OK.", end=" ", flush=True)
            except Exception as e:
                print(f"ERROR: {e}")
                break

            # Static formatting check (bold density, heading hierarchy, min words, etc.)
            from blog.step2_evaluate_formatting.evaluate_formatting import evaluate_blog_html, strip_excess_bold
            fmt_eval = evaluate_blog_html(blog_html)
            if not fmt_eval.passed:
                print(f"FORMAT FAIL: {fmt_eval.summary()}.", end=" ", flush=True)
                if attempt < BLOG_MAX_REGEN:
                    print("Regenerating...")
                    continue
                else:
                    # Last resort: strip excess bold if that's the only failure.
                    # Word-count failures can't be fixed post-hoc, so we let
                    # the LLM eval still run and then mark eval_failed below.
                    blog_html = strip_excess_bold(blog_html)
                    result["blog_html"] = blog_html
                    print("Applied post-process fallback (excess bold stripped).", end=" ", flush=True)

            # Eval gate (LLM-based quality)
            print("Evaluating...", end=" ", flush=True)
            try:
                ev = eval_blog(blog_html, title_cleaned, args.model)
                score = ev.get("overall_score", 0)
                print(f"Score: {score}/10.", end=" ", flush=True)

                if score >= BLOG_EVAL_THRESHOLD:
                    print("PASSED.")
                    eval_passed = True
                    break
                elif attempt < BLOG_MAX_REGEN:
                    print(f"Below {BLOG_EVAL_THRESHOLD}. Regenerating...")
                else:
                    # Don't publish-anyway: mark the final attempt as failed.
                    # Caller (main) decides whether to insert with status
                    # 'eval_failed' so recovery cron can retry.
                    print(f"Max attempts at score {score}. EVAL_FAILED — will mark for retry.")
                    eval_passed = False
                    break
            except Exception as e:
                print(f"Eval error: {e}. Marking as eval_failed.")
                eval_passed = False
                break
        else:
            eval_passed = True  # loop exited cleanly
        eval_score = ev.get("overall_score", 0) if 'ev' in locals() and ev else 0

        if not blog_html:
            continue

        faqs = result.get("faqs", [])
        seo_slug = result.get("seo_slug", "")
        meta_title = result.get("meta_title", "")
        meta_description = result.get("meta_description", "")
        focus_keyword = result.get("focus_keyword", "")
        products_recommended = result.get("products_recommended", [])

        # ── Embed buy buttons for recommended products ──
        matched_products = []
        for pname in products_recommended:
            for p in products:
                if pname.lower() in p["name"].lower() or p["name"].lower() in pname.lower():
                    if p.get("shopify_id"):
                        matched_products.append(p)
                    break

        if matched_products:
            from blog.shared.buy_button import generate_buy_button
            buy_section = '\n<div class="recommended-products" style="margin-top: 40px; padding-top: 30px; border-top: 2px solid #eee;">\n<h2 style="margin-bottom: 20px;">Recommended Products</h2>\n<div style="display: flex; flex-wrap: wrap; gap: 30px;">\n'
            for mp in matched_products:
                # Each product uses its OWN brand's storefront (cross-brand safe).
                # Fall back to host brand for legacy rows missing the `brand` field.
                buy_section += generate_buy_button(
                    mp.get("brand") or brand,
                    str(mp["shopify_id"]),
                    mp["name"],
                )
                buy_section += "\n"
            buy_section += "</div>\n</div>"
            blog_html += buy_section
            print(f"  Embedded {len(matched_products)} buy button(s)")

        # ── EN passed eval. Now generate image + translations + schemas ──

        # Image (shared across all 3 languages)
        image_b64 = ""
        image_filename = ""
        print("  Generating image...", end=" ", flush=True)
        try:
            import base64 as _b64
            img_bytes, image_filename = generate_blog_image(title_cleaned, brand)
            image_b64 = _b64.b64encode(img_bytes).decode()
            print("OK")
        except Exception as e:
            print(f"ERROR: {e}")

        # Translations — driven by the `languages` table.
        # en/hi/hinglish go into the legacy per-language columns (back-compat
        # with publisher + UI). Everything else lands in extra_translations_json
        # as {code: {blog_html, meta_title, meta_description, faqs_json, schema_jsonld}}.
        hi_result: Dict = {}
        hindi_result: Dict = {}
        blog_html_hinglish = ""
        blog_html_hindi = ""
        extra_translations: Dict[str, Dict[str, str]] = {}

        for lang in languages_db.enabled_for(conn, "blog"):
            lc = lang["code"]
            if lc == "en":
                continue
            print(f"  Generating {lang['name']}...", end=" ", flush=True)
            try:
                if lc == "hinglish":
                    hi_result = generate_hinglish_blog(blog_html, args.model)
                    blog_html_hinglish = hi_result.get("blog_html", "")
                elif lc == "hi":
                    hindi_result = generate_hindi_blog(blog_html, args.model)
                    blog_html_hindi = hindi_result.get("blog_html", "")
                else:
                    tr = multilang.translate_blog(blog_html, lang, model=args.model)
                    tr_html = tr.get("blog_html", "")
                    if tr_html:
                        tr_schema = generate_blog_schema(
                            tr.get("meta_title", title_cleaned),
                            tr_html,
                            tr.get("faqs", faqs),
                            tr.get("meta_description", meta_description),
                            seo_slug, keywords=focus_keyword, language=lc,
                        )
                        extra_translations[lc] = {
                            "blog_html": tr_html,
                            "meta_title": tr.get("meta_title", ""),
                            "meta_description": tr.get("meta_description", ""),
                            "faqs_json": json.dumps(tr.get("faqs", []), ensure_ascii=False),
                            "schema_jsonld": tr_schema,
                        }
                print("OK")
            except Exception as e:
                print(f"ERROR: {e}")

        # ── SEO referral-link policy ──
        # Cap external (non-own-brand) anchors to ONE per language version
        # and add rel="nofollow noopener". Same rule the retroactive scrub
        # uses, applied here so freshly generated blogs are clean.
        try:
            from pipeline.shared.seo_link_policy import enforce_referral_policy
            blog_html, _ = enforce_referral_policy(blog_html, conn)
            if blog_html_hinglish:
                blog_html_hinglish, _ = enforce_referral_policy(blog_html_hinglish, conn)
            if blog_html_hindi:
                blog_html_hindi, _ = enforce_referral_policy(blog_html_hindi, conn)
            for _lc, _payload in extra_translations.items():
                _new_html, _ = enforce_referral_policy(_payload.get("blog_html", ""), conn)
                _payload["blog_html"] = _new_html
        except Exception as _e:
            print(f"  [referral-policy] skipped: {_e}")

        # ── Related-reading footer (applied to every language version) ──
        try:
            from pipeline.step5_generate_answer.generate_related_reading import append_related_reading
            blog_html, _ = append_related_reading(
                blog_html, conn, blog_id=None, brand=brand,
                focus_keyword=focus_keyword, blog_title=title_cleaned,
            )
            if blog_html_hinglish:
                blog_html_hinglish, _ = append_related_reading(
                    blog_html_hinglish, conn, blog_id=None, brand=brand,
                    focus_keyword=focus_keyword, blog_title=title_cleaned,
                )
            if blog_html_hindi:
                blog_html_hindi, _ = append_related_reading(
                    blog_html_hindi, conn, blog_id=None, brand=brand,
                    focus_keyword=focus_keyword, blog_title=title_cleaned,
                )
            for _lc, _payload in extra_translations.items():
                _new_html, _ = append_related_reading(
                    _payload.get("blog_html", ""), conn, blog_id=None, brand=brand,
                    focus_keyword=focus_keyword, blog_title=title_cleaned,
                )
                _payload["blog_html"] = _new_html
        except Exception as _e:
            print(f"  [related-reading] skipped: {_e}")

        # Schemas — en/hi/hinglish stay on dedicated columns
        schema_en = generate_blog_schema(
            title_cleaned, blog_html, faqs, meta_description, seo_slug,
            keywords=focus_keyword, language="en",
        )
        schema_hi = generate_blog_schema(
            hi_result.get("meta_title", title_cleaned),
            blog_html_hinglish,
            hi_result.get("faqs", faqs),
            hi_result.get("meta_description", meta_description),
            seo_slug, keywords=focus_keyword, language="hinglish",
        ) if blog_html_hinglish else ""
        schema_hindi = generate_blog_schema(
            hindi_result.get("meta_title", title_cleaned),
            blog_html_hindi,
            hindi_result.get("faqs", faqs),
            hindi_result.get("meta_description", meta_description),
            seo_slug, keywords=focus_keyword, language="hi",
        ) if blog_html_hindi else ""

        # Insert — if evals never passed, mark 'eval_failed' so recovery cron
        # retries it rather than publishing sub-threshold content.
        _status = 'pending_review' if eval_passed else 'eval_failed'
        conn.execute(
            """INSERT INTO blog_posts
               (title_original, title_cleaned, source_url, brand, frequency,
                blog_html_en, blog_html_hinglish, blog_html_hindi, faqs_json,
                products_json, seo_slug, meta_title, meta_description,
                focus_keyword, schema_jsonld, schema_jsonld_en, schema_jsonld_hinglish,
                schema_jsonld_hindi, image_base64, image_filename,
                meta_title_hinglish, meta_description_hinglish, faqs_json_hinglish,
                meta_title_hindi, meta_description_hindi, faqs_json_hindi,
                extra_translations_json, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                       ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                title_original, title_cleaned, row.get("url", ""), brand, frequency,
                blog_html, blog_html_hinglish, blog_html_hindi,
                json.dumps(faqs, ensure_ascii=False),
                json.dumps(products_recommended, ensure_ascii=False),
                seo_slug, meta_title, meta_description, focus_keyword,
                schema_en, schema_en, schema_hi, schema_hindi,
                image_b64, image_filename,
                hi_result.get("meta_title", ""),
                hi_result.get("meta_description", ""),
                json.dumps(hi_result.get("faqs", []), ensure_ascii=False),
                hindi_result.get("meta_title", ""),
                hindi_result.get("meta_description", ""),
                json.dumps(hindi_result.get("faqs", []), ensure_ascii=False),
                json.dumps(extra_translations, ensure_ascii=False),
                _status,
            ),
        )
        conn.commit()
        generated += 1
        print(f"  -> /{seo_slug} [{_status}]")

        time.sleep(1)

    conn.close()
    print(f"\nDone. {generated} blogs generated.")


if __name__ == "__main__":
    main()
