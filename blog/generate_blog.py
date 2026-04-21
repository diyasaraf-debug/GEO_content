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

from blog.clean_title import clean_title, should_skip
from blog.buy_button import generate_buy_buttons_for_products
from blog.init_blog_db import BLOG_SCHEMA
from research_sources import research_row_sources, configure_genai

SERVICE_ACCOUNT_PATH = os.environ.get(
    "GOOGLE_APPLICATION_CREDENTIALS",
    "/Users/diyasaraf/Downloads/gso-dashboard-creds.json",
)
MODEL = "gemini-3.1-pro-preview"
DB_PATH = str(ROOT / "data" / "bpc_pipeline.db")


# ── Brand rules (reuse from FAQ pipeline) ──────────────────────────────────
from generate_answers import BRAND_RULES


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

VOICE: Think like a dermatologist explaining to an Indian patient.
- Warm but authoritative. "Here's what actually works and why."
- Simple language, not clinical jargon
- Indian English (en-IN): moisturiser not moisturizer, colour not color
- Use words Indians use: cream, dark spots, pimples, fairness, oily face

OPENING (first 2-3 sentences):
- DIRECTLY answer the core question in the title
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
- Only recommend products from {brand} — never from other brands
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
- Use <strong> SPARINGLY. Bold is an eye-stopper; if everything is bold,
  nothing is. Rule: at most 1-2 bolded phrases per paragraph, and ONLY for
  the single most important fact in that paragraph.
  ✅ "<strong>SPF 50 blocks 98% of UVB rays</strong>, which is the single
     most effective barrier against pigmentation on Indian skin."
     (one bolded clause — the core takeaway)
  ❌ "<strong>SPF 50</strong> blocks <strong>98%</strong> of
     <strong>UVB rays</strong>, protecting <strong>Indian skin</strong>…"
     (every term bolded = all visual noise)
  Do NOT bold: every statistic, every ingredient name, every term. Pick
  the ONE sentence per paragraph that matters most and bold that.
- <em> for occasional emphasis only (max 1-2 uses per entire post).
- Heading hierarchy: h2 for main sections, h3 only nested inside h2.
  Never start with h3 before any h2 exists. Never jump h2 → h4.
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
STEP 4: SEO METADATA
═══════════════════════════════════════

- meta_title: max 60 chars, includes focus keyword
- meta_description: max 155 chars, compelling
- focus_keyword: 2-4 word primary keyword
- seo_slug: lowercase-hyphens, max 60 chars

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

def get_brand_products(brand: str, limit: int = 20) -> List[Dict]:
    """Fetch products for a brand from DB including shopify_id."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT name, url, ingredients, shopify_id, price FROM products WHERE brand = ? LIMIT ?",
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
    from generate_answers import _unpack_source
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


def generate_blog_image(title: str, brand: str) -> tuple:
    """Generate a blog cover image using Imagen 3 via Vertex AI.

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

    # Subject deliberately excludes product packaging — packaging is where
    # Imagen hallucinates baked-in text labels (e.g. "BEST SUNSCREEN FOR OILY
    # SKIN", often with typos). Use texture / ingredients / lifestyle instead.
    prompt = (
        "Editorial photography for a dermatology blog. One of the following "
        "three compositions, chosen at random by the model: "
        "(a) extreme close-up of a single translucent serum droplet on "
        "smooth radiant brown Indian skin, warm morning sunlight, shallow "
        "depth of field; "
        "(b) overhead flat-lay of natural skincare ingredients (aloe leaf "
        "cut open, fresh green tea leaves, oat flakes, water droplets) on "
        "clean cream-coloured linen fabric, soft diffused light; "
        "(c) soft-focus profile portrait of a young Indian woman with clear "
        "radiant skin, eyes closed, warm natural light on her cheekbone, no "
        "makeup, neutral peaceful expression, shoulders bare. "
        "Aesthetic: pastel earth tones, shallow depth of field, editorial "
        "minimalism, magazine-quality. "
        "STRICT NEGATIVE CONSTRAINTS — the image MUST NOT contain any of: "
        "text, words, letters, numbers, typography, labels, captions, "
        "watermarks, logos, brand names, product packaging, bottles, tubes, "
        "jars, sunscreen containers, cosmetic boxes, printed matter, "
        "readable symbols, fabric prints with words, or jewellery with "
        "writing. The final image must have zero typography of any kind."
    )
    response = client.models.generate_images(
        model="imagen-3.0-generate-002",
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

            # Static formatting check (bold density, heading hierarchy, etc.)
            from blog.eval_formatting import evaluate_blog_html, strip_excess_bold
            fmt_eval = evaluate_blog_html(blog_html)
            if not fmt_eval.passed:
                print(f"FORMAT FAIL: {fmt_eval.summary()}.", end=" ", flush=True)
                if attempt < BLOG_MAX_REGEN:
                    print("Regenerating...")
                    continue
                else:
                    # Last resort: strip excess bold rather than publish garbage.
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
                    break
                elif attempt < BLOG_MAX_REGEN:
                    print(f"Below {BLOG_EVAL_THRESHOLD}. Regenerating...")
                else:
                    print(f"Max attempts. Publishing at {score}.")
            except Exception as e:
                print(f"Eval error: {e}. Continuing.")
                break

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
            from blog.buy_button import generate_buy_button
            buy_section = '\n<div class="recommended-products" style="margin-top: 40px; padding-top: 30px; border-top: 2px solid #eee;">\n<h2 style="margin-bottom: 20px;">Recommended Products</h2>\n<div style="display: flex; flex-wrap: wrap; gap: 30px;">\n'
            for mp in matched_products:
                buy_section += generate_buy_button(brand, str(mp["shopify_id"]), mp["name"])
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

        # Hinglish
        hi_result: Dict = {}
        print("  Generating Hinglish...", end=" ", flush=True)
        try:
            hi_result = generate_hinglish_blog(blog_html, args.model)
            blog_html_hinglish = hi_result.get("blog_html", "")
            print("OK")
        except Exception as e:
            blog_html_hinglish = ""
            print(f"ERROR: {e}")

        # Hindi
        hindi_result: Dict = {}
        print("  Generating Hindi...", end=" ", flush=True)
        try:
            hindi_result = generate_hindi_blog(blog_html, args.model)
            blog_html_hindi = hindi_result.get("blog_html", "")
            print("OK")
        except Exception as e:
            blog_html_hindi = ""
            print(f"ERROR: {e}")

        # Schemas — each in its own language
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

        # Insert
        conn.execute(
            """INSERT INTO blog_posts
               (title_original, title_cleaned, source_url, brand, frequency,
                blog_html_en, blog_html_hinglish, blog_html_hindi, faqs_json,
                products_json, seo_slug, meta_title, meta_description,
                focus_keyword, schema_jsonld, schema_jsonld_en, schema_jsonld_hinglish,
                schema_jsonld_hindi, image_base64, image_filename,
                meta_title_hinglish, meta_description_hinglish, faqs_json_hinglish,
                meta_title_hindi, meta_description_hindi, faqs_json_hindi,
                status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                       ?, ?, ?, ?, ?, ?, 'pending_review')""",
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
            ),
        )
        conn.commit()
        generated += 1
        print(f"  -> /{seo_slug}")

        time.sleep(1)

    conn.close()
    print(f"\nDone. {generated} blogs generated.")


if __name__ == "__main__":
    main()
