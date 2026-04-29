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

═══════════════════════════════════════
GUARDRAILS
═══════════════════════════════════════

- Never invent citations, expert names, or study details
- Hyperlink naturally: [Dr. Name, credentials](url) or [Journal](url)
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


def _get_brand_products(brand: str, limit: int = 30) -> List[Dict[str, str]]:
    """Fetch products for a brand from the DB. Returns [{name, url, ingredients}]."""
    if not brand:
        return []
    try:
        import sqlite3
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT name, url, ingredients FROM products WHERE brand = ? LIMIT ?",
            (brand, limit),
        ).fetchall()
        conn.close()
        return [{"name": r["name"], "url": r["url"], "ingredients": r["ingredients"] or ""} for r in rows]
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
    result = post_process_answer(result, query.get("brand", ""))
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


def post_process_answer(result: Dict[str, Any], brand: str) -> Dict[str, Any]:
    """Post-process a generated answer:
    1. Replace invented product URLs with real ones from DB
    2. Flag ingredient conflicts (our brand sells an ingredient we warned against)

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
        # Match links to the brand's domain
        link_pattern = re.compile(
            rf'<a\s+[^>]*href="(https?://(?:www\.)?{re.escape(domain)}[^"]*)"[^>]*>([^<]+)</a>',
            re.IGNORECASE,
        )
        def replace_link(match):
            old_url = match.group(1)
            link_text = match.group(2)
            # Try to find a real product matching the link text
            product = _find_best_product(link_text, products)
            if product and product["url"]:
                return match.group(0).replace(old_url, product["url"])
            return match.group(0)

        answer_html = link_pattern.sub(replace_link, answer_html)

    # ── Step 2: Ingredient conflict check ──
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

    result["answer"] = answer_html
    if conflicts:
        result["product_flags"] = {
            "ingredient_conflicts": conflicts,
            "action": "Review: answer warns against ingredients present in our product catalog",
        }

    return result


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
